// Control plane for the scaling lab. Runs the cluster primary, spawns the load generator,
// aggregates per-worker stats and streams them to the UI over SSE.
import cluster, { type Worker } from "node:cluster";
import { fork, type ChildProcess } from "node:child_process";
import os from "node:os";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import cors from "@fastify/cors";
import { z } from "zod";

const ext = import.meta.url.endsWith(".ts") ? ".ts" : ".js";
const here = (f: string) => fileURLToPath(new URL(`./${f}${ext}`, import.meta.url));
const CPUS = os.availableParallelism();
const MAX_WORKERS = Math.min(32, CPUS * 2);
const PORT = Number(process.env.MANAGER_PORT ?? 4001);

cluster.schedulingPolicy = cluster.SCHED_RR;
cluster.setupPrimary({ exec: here("worker") });

interface WStat { pid: number; cpu: number; elu: number; rps: number; lagP99: number; rss: number }
interface W { worker: Worker; ready: boolean; retiring: boolean; stat?: WStat; startedAt: number }
const workers = new Map<number, W>();
let desired = 1;

function spawn() {
  const worker = cluster.fork({ PORT: String(process.env.PORT ?? 4000) });
  const w: W = { worker, ready: false, retiring: false, startedAt: Date.now() };
  workers.set(worker.id, w);
  worker.on("message", (m: { type: string } & Partial<WStat>) => {
    if (m.type === "ready") {
      w.ready = true;
      // keep-alive connections stay pinned to the worker they first hit, so reconnect
      // the load generator to spread connections across the new worker too
      if (loadCfg && bench.state !== "running") startLoad(loadCfg);
    }
    if (m.type === "stats") w.stat = m as WStat;
  });
  worker.on("exit", () => { workers.delete(worker.id); reconcile(); });
}
function active() { return [...workers.values()].filter((w) => !w.retiring); }
function reconcile() {
  while (active().length < desired) spawn();
  const extra = active().length - desired;
  if (extra > 0) {
    // retire newest first; the worker finishes in-flight requests then exits
    for (const w of active().sort((a, b) => b.startedAt - a.startedAt).slice(0, extra)) {
      w.retiring = true; w.worker.send({ type: "shutdown" });
    }
  }
}
function setWorkers(n: number) { desired = Math.max(1, Math.min(MAX_WORKERS, Math.round(n))); reconcile(); }

// ---- load generator ----
interface LoadCfg { kind: "cpu" | "io"; ms: number; concurrency: number }
interface LoadStat { rps: number; p50: number; p95: number; p99: number; errors: number }
let lg: ChildProcess | undefined;
let loadCfg: LoadCfg | undefined;
let load: LoadStat = { rps: 0, p50: 0, p95: 0, p99: 0, errors: 0 };

function startLoad(cfg: LoadCfg) {
  stopLoad();
  loadCfg = cfg;
  const child = fork(here("loadgen"), { env: { ...process.env, PORT: String(process.env.PORT ?? 4000) } });
  lg = child;
  // ignore messages/exit from a generator that has since been replaced
  child.on("message", (m: { type: string } & LoadStat) => { if (m.type === "load" && lg === child) load = m; });
  child.on("exit", () => { if (lg === child) lg = undefined; });
  child.send({ type: "start", concurrency: cfg.concurrency, path: `/${cfg.kind === "cpu" ? "work" : "io"}?ms=${cfg.ms}` });
}
function stopLoad() {
  if (lg) { lg.kill(); lg = undefined; }
  loadCfg = undefined; load = { rps: 0, p50: 0, p95: 0, p99: 0, errors: 0 };
}

// ---- history ----
interface Pt { t: number; rps: number; p50: number; p95: number; p99: number; workers: number; cpu: number; ceiling: number | null }
const history: Pt[] = [];
function snapshot() {
  const ws = [...workers.values()].filter((w) => w.ready).map((w) => ({
    id: w.worker.id, pid: w.worker.process.pid, retiring: w.retiring, ...w.stat,
  }));
  const act = ws.filter((w) => !w.retiring);
  // theoretical ceiling: CPU-bound work is capped by min(workers, cores) * (1000 / ms)
  const ceiling = loadCfg?.kind === "cpu" ? Math.min(act.length, CPUS) * (1000 / loadCfg.ms) : null;
  return { act, ws, ceiling };
}
setInterval(() => {
  const { act, ceiling } = snapshot();
  history.push({
    t: Date.now(), rps: load.rps, p50: load.p50, p95: load.p95, p99: load.p99,
    workers: act.length, cpu: act.reduce((s, w) => s + (w.cpu ?? 0), 0), ceiling,
  });
  if (history.length > 120) history.shift();
}, 500);

// ---- benchmark ladder ----
interface BenchRow { workers: number; rps: number; p99: number; cpu: number }
const bench: { state: "idle" | "running" | "done" | "cancelled"; step: number; ladder: number[]; results: BenchRow[]; cfg?: LoadCfg } =
  { state: "idle", step: 0, ladder: [], results: [] };
let cancelBench = false;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function runBench(cfg: LoadCfg, ladder: number[]) {
  Object.assign(bench, { state: "running", step: 0, ladder, results: [], cfg });
  cancelBench = false;
  for (const n of ladder) {
    if (cancelBench) break;
    stopLoad(); setWorkers(n);
    for (let i = 0; i < 100 && !(workers.size === n && active().every((w) => w.ready)); i++) await sleep(100);
    await sleep(300);
    startLoad(cfg);
    await sleep(1500); // warm-up
    const rows: Pt[] = [];
    for (let i = 0; i < 8 && !cancelBench; i++) { await sleep(500); rows.push(history[history.length - 1]); }
    const avg = (f: (p: Pt) => number) => rows.reduce((s, p) => s + f(p), 0) / Math.max(1, rows.length);
    bench.results.push({ workers: n, rps: avg((p) => p.rps), p99: avg((p) => p.p99), cpu: avg((p) => p.cpu) });
    bench.step++;
  }
  stopLoad();
  bench.state = cancelBench ? "cancelled" : "done";
}

// ---- HTTP ----
const app = Fastify({ logger: false });
await app.register(cors, { origin: true });

const CORS_SSE = { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive", "access-control-allow-origin": "*" };
app.get("/events", (_req, reply) => {
  reply.hijack();
  reply.raw.writeHead(200, CORS_SSE);
  const send = () => {
    const { ws, ceiling } = snapshot();
    reply.raw.write(`data: ${JSON.stringify({ cpus: CPUS, maxWorkers: MAX_WORKERS, desired, workers: ws, ceiling, load: loadCfg ? { ...loadCfg, ...load } : null, history, bench })}\n\n`);
  };
  send();
  const t = setInterval(send, 500);
  reply.raw.on("close", () => clearInterval(t));
});

const LoadBody = z.object({
  kind: z.enum(["cpu", "io"]).default("cpu"),
  ms: z.number().min(1).max(200).default(5),
  concurrency: z.number().int().min(1).max(512).default(64),
});
app.post("/workers", async (req) => { setWorkers(z.object({ n: z.number() }).parse(req.body).n); return { desired }; });
app.post("/load/start", async (req) => { startLoad(LoadBody.parse(req.body)); return { ok: true }; });
app.post("/load/stop", async () => { stopLoad(); return { ok: true }; });
app.post("/bench/start", async (req, reply) => {
  if (bench.state === "running") return reply.code(409).send({ error: "already running" });
  const body = LoadBody.extend({ ladder: z.array(z.number().int().min(1)).optional() }).parse(req.body);
  const ladder = body.ladder ?? [...new Set([1, 2, CPUS, CPUS * 2].filter((n) => n <= MAX_WORKERS))].sort((a, b) => a - b);
  void runBench({ kind: body.kind, ms: body.ms, concurrency: body.concurrency }, ladder);
  return { ladder };
});
app.post("/bench/cancel", async () => { cancelBench = true; return { ok: true }; });

setWorkers(1);
await app.listen({ port: PORT, host: "0.0.0.0" });
console.log(`scaling lab: control :${PORT}  app :${process.env.PORT ?? 4000}  cpus=${CPUS}`);

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => { stopLoad(); for (const w of workers.values()) w.worker.kill(); process.exit(0); });
}
