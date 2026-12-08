"use client";
import { useEffect, useState } from "react";
import "./lab.css";
import { BenchBars, LineChart, type BenchRow } from "./charts";

const MANAGER = process.env.NEXT_PUBLIC_MANAGER_URL ?? "http://localhost:4001";

interface WorkerStat { id: number; pid: number; retiring: boolean; cpu?: number; elu?: number; rps?: number; lagP99?: number; rss?: number }
interface Pt { rps: number; p50: number; p95: number; p99: number; cpu: number; ceiling: number | null; workers: number }
interface State {
  cpus: number; maxWorkers: number; desired: number; workers: WorkerStat[]; ceiling: number | null;
  load: { kind: "cpu" | "io"; ms: number; concurrency: number; rps: number; p50: number; p95: number; p99: number; errors: number } | null;
  history: Pt[];
  bench: { state: "idle" | "running" | "done" | "cancelled"; step: number; ladder: number[]; results: BenchRow[] };
}

const post = (path: string, body?: unknown) =>
  fetch(`${MANAGER}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });

export default function Lab() {
  const [s, setS] = useState<State | null>(null);
  const [online, setOnline] = useState(true);
  const [kind, setKind] = useState<"cpu" | "io">("cpu");
  const [ms, setMs] = useState(5);
  const [conc, setConc] = useState(64);

  useEffect(() => {
    const es = new EventSource(`${MANAGER}/events`);
    es.onmessage = (e) => { setS(JSON.parse(e.data)); setOnline(true); };
    es.onerror = () => setOnline(false);
    return () => es.close();
  }, []);

  if (!s) return <div className="lab"><h1>Scaling lab</h1><p className="sub">{online ? "Connecting…" : <>Can’t reach the control server at {MANAGER}. Run <code>pnpm lab</code>.</>}</p></div>;

  const active = s.workers.filter((w) => !w.retiring);
  const running = !!s.load;
  const benching = s.bench.state === "running";
  const h = s.history;
  const over = s.desired > s.cpus;
  const totalCpu = active.reduce((a, w) => a + (w.cpu ?? 0), 0);
  const presets = [...new Set([1, 2, s.cpus, s.cpus * 2])].filter((n) => n <= s.maxWorkers).sort((a, b) => a - b);

  return (
    <div className="lab">
      <h1>Fastify scaling lab</h1>
      <p className="sub">
        One Node process = one thread = one core. <code>node:cluster</code> runs one Fastify worker per core, all sharing port 4000.
        This machine has <b>{s.cpus} cores</b>. {!online && <span className="warn"> · Disconnected, retrying…</span>}
      </p>

      <div className="card">
        <div className="controls">
          <div className="ctl">
            <span className="lbl">Fastify workers (processes)</span>
            <div className="row">
              <button disabled={benching || s.desired <= 1} onClick={() => post("/workers", { n: s.desired - 1 })}>−</button>
              <b style={{ minWidth: 28, textAlign: "center" }}>{s.desired}</b>
              <button disabled={benching || s.desired >= s.maxWorkers} onClick={() => post("/workers", { n: s.desired + 1 })}>+</button>
              {presets.map((n) => (
                <button key={n} disabled={benching} className={s.desired === n ? "on" : ""} onClick={() => post("/workers", { n })}>
                  {n === 1 ? "1 core" : n === s.cpus ? `all ${n} cores` : `${n}`}
                </button>
              ))}
            </div>
          </div>
          <div className="ctl">
            <label htmlFor="kind">Workload</label>
            <select id="kind" style={{ width: 170 }} value={kind} onChange={(e) => setKind(e.target.value as "cpu" | "io")}>
              <option value="cpu">CPU-bound (blocks loop)</option>
              <option value="io">I/O-bound (awaits)</option>
            </select>
          </div>
          <div className="ctl"><label htmlFor="ms">ms / request</label>
            <input id="ms" type="number" min={1} max={200} value={ms} onChange={(e) => setMs(+e.target.value)} /></div>
          <div className="ctl"><label htmlFor="c">Concurrent clients</label>
            <input id="c" type="number" min={1} max={512} value={conc} onChange={(e) => setConc(+e.target.value)} /></div>
          <div className="row">
            {running
              ? <button className="stop" disabled={benching} onClick={() => post("/load/stop")}>Stop load</button>
              : <button className="primary" disabled={benching} onClick={() => post("/load/start", { kind, ms, concurrency: conc })}>Start load</button>}
            {benching
              ? <button onClick={() => post("/bench/cancel")}>Cancel benchmark</button>
              : <button disabled={running} onClick={() => post("/bench/start", { kind, ms, concurrency: conc })}>Run benchmark</button>}
          </div>
        </div>
        {over && <p className="note warn">⚠ {s.desired} workers on {s.cpus} cores: extra workers just compete for the same cores (more context switching, no more throughput for CPU-bound work).</p>}
      </div>

      <div className="card">
        <div className="kpis">
          <div className="kpi"><b>{Math.round(s.load?.rps ?? 0)}</b><span>requests / s</span></div>
          <div className="kpi"><b>{Math.round(s.load?.p50 ?? 0)} ms</b><span>p50 latency</span></div>
          <div className="kpi"><b>{Math.round(s.load?.p99 ?? 0)} ms</b><span>p99 latency</span></div>
          <div className="kpi"><b>{Math.round(totalCpu)}%</b><span>CPU used ({(totalCpu / 100).toFixed(1)} of {s.cpus} cores)</span></div>
          {s.ceiling !== null && <div className="kpi"><b>{Math.round(s.ceiling)}</b><span>theoretical ceiling req/s</span></div>}
        </div>
      </div>

      <div className="card">
        <h2>Workers</h2>
        <p className="note" style={{ marginTop: 0 }}>Each card is one Fastify process. CPU is % of a single core; event-loop utilisation near 100% means that process is saturated and requests queue behind it.</p>
        <div className="workers">
          {s.workers.map((w) => (
            <div key={w.id} className={`w ${w.retiring ? "ret" : ""}`}>
              <header><span>worker {w.id} · pid {w.pid}</span><span>{w.retiring ? "draining" : "active"}</span></header>
              <div className="m"><span>CPU (1 core = 100%)</span><b>{Math.round(w.cpu ?? 0)}%</b></div>
              <div className="bar"><i style={{ width: `${Math.min(100, w.cpu ?? 0)}%` }} /></div>
              <div className="m"><span>Event loop busy</span><b>{Math.round(w.elu ?? 0)}%</b></div>
              <div className="bar e"><i style={{ width: `${Math.min(100, w.elu ?? 0)}%` }} /></div>
              <div className="m"><span>served</span><b>{Math.round(w.rps ?? 0)} req/s</b></div>
              <div className="m"><span>loop lag p99</span><b>{Math.round(w.lagP99 ?? 0)} ms</b></div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid2">
        <div className="card">
          <h2>Throughput (req/s)</h2>
          <div className="legend"><span><i style={{ background: "#338ced" }} />measured</span>{h.some((p) => p.ceiling) && <span><i style={{ background: "#9c9c9c" }} />ceiling (cores × 1000/ms)</span>}</div>
          <LineChart unit="req/s" series={[
            { name: "measured", color: "#338ced", values: h.map((p) => p.rps) },
            ...(h.some((p) => p.ceiling) ? [{ name: "ceiling", color: "#9c9c9c", dashed: true, values: h.map((p) => p.ceiling ?? 0) }] : []),
          ]} />
        </div>
        <div className="card">
          <h2>Latency (ms)</h2>
          <div className="legend">
            <span><i style={{ background: "#338ced" }} />p50</span><span><i style={{ background: "#e76624" }} />p95</span><span><i style={{ background: "#00a888" }} />p99</span>
          </div>
          <LineChart unit="ms" series={[
            { name: "p50", color: "#338ced", values: h.map((p) => p.p50) },
            { name: "p95", color: "#e76624", values: h.map((p) => p.p95) },
            { name: "p99", color: "#00a888", values: h.map((p) => p.p99) },
          ]} />
        </div>
      </div>

      <div className="card">
        <h2>Benchmark: throughput vs number of workers {benching && `(running ${s.bench.step + 1}/${s.bench.ladder.length}…)`}</h2>
        <BenchBars rows={s.bench.results} cpus={s.cpus} />
        {s.bench.results.length > 0 && (
          <table>
            <thead><tr><th>workers</th><th>req/s</th><th>speed-up</th><th>p99 ms</th><th>CPU %</th></tr></thead>
            <tbody>{s.bench.results.map((r) => (
              <tr key={r.workers}><td>{r.workers}</td><td>{Math.round(r.rps)}</td><td>{(r.rps / (s.bench.results[0].rps || 1)).toFixed(2)}×</td><td>{Math.round(r.p99)}</td><td>{Math.round(r.cpu)}</td></tr>
            ))}</tbody>
          </table>
        )}
      </div>

      <div className="card">
        <h2>What to try</h2>
        <ol className="note" style={{ paddingLeft: 18 }}>
          <li><b>CPU-bound, 1 worker:</b> one process pins 1 core at ~100%; throughput caps at ≈ 1000 / ms-per-request and latency climbs as clients queue.</li>
          <li><b>Click “all cores” while load is running:</b> throughput scales roughly linearly with workers until you run out of cores.</li>
          <li><b>Go past the core count:</b> no gain; context switching only adds latency.</li>
          <li><b>Switch to I/O-bound:</b> a single worker already handles hundreds of concurrent requests while idle, because <code>await</code> frees the event loop. Cores matter for CPU work, not for waiting.</li>
        </ol>
      </div>
    </div>
  );
}
