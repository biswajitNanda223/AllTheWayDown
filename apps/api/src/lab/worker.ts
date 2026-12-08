// One Fastify process. Many of these share port 4000 via node:cluster.
import { performance, monitorEventLoopDelay } from "node:perf_hooks";
import { buildApp } from "../app.js";

const port = Number(process.env.PORT ?? 4000);
const app = await buildApp({ rateMax: 1e9, logger: false });
let count = 0;
app.addHook("onResponse", async () => { count++; });
await app.listen({ port, host: "0.0.0.0" });

const lag = monitorEventLoopDelay({ resolution: 10 });
lag.enable();
let lastElu = performance.eventLoopUtilization();
let lastCpu = process.cpuUsage();
let lastT = performance.now();
let lastCount = 0;

setInterval(() => {
  const now = performance.now();
  const dt = now - lastT;
  const elu = performance.eventLoopUtilization(lastElu).utilization;
  const cpu = process.cpuUsage(lastCpu);
  process.send?.({
    type: "stats",
    pid: process.pid,
    cpu: ((cpu.user + cpu.system) / 1000 / dt) * 100, // % of ONE core
    elu: elu * 100,
    rps: ((count - lastCount) / dt) * 1000,
    lagP99: lag.percentile(99) / 1e6,
    rss: process.memoryUsage().rss,
  });
  lastElu = performance.eventLoopUtilization();
  lastCpu = process.cpuUsage();
  lastT = now; lastCount = count; lag.reset();
}, 500).unref();

process.on("message", async (m: { type?: string }) => {
  if (m?.type === "shutdown") { await app.close(); process.exit(0); }
});
process.send?.({ type: "ready", pid: process.pid });
