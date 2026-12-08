// Separate process that hammers :4000 and reports client-side throughput + latency.
import http from "node:http";
import { performance } from "node:perf_hooks";

const port = Number(process.env.PORT ?? 4000);
let running = false, done = 0, errors = 0, lat: number[] = [];
let agent: http.Agent;

function loop(path: string) {
  if (!running) return;
  const t = performance.now();
  const req = http.get({ host: "127.0.0.1", port, path, agent }, (res) => {
    res.resume();
    res.on("end", () => {
      if (res.statusCode === 200) { lat.push(performance.now() - t); done++; } else errors++;
      loop(path);
    });
  });
  req.on("error", () => { errors++; setTimeout(() => loop(path), 50); });
}

const pct = (a: number[], p: number) => (a.length ? a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))] : 0);
let last = performance.now();

process.on("message", (m: { type: string; concurrency?: number; path?: string }) => {
  if (m.type === "start") {
    running = true;
    agent = new http.Agent({ keepAlive: true, maxSockets: m.concurrency });
    for (let i = 0; i < m.concurrency!; i++) loop(m.path!);
  }
  if (m.type === "stop") { running = false; agent?.destroy(); }
});

setInterval(() => {
  const now = performance.now();
  const dt = now - last; last = now;
  lat.sort((a, b) => a - b);
  process.send?.({ type: "load", rps: (done / dt) * 1000, p50: pct(lat, 50), p95: pct(lat, 95), p99: pct(lat, 99), errors });
  done = 0; errors = 0; lat = [];
}, 500);
