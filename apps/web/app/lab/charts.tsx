"use client";
import { useRef, useState } from "react";

export interface Series { name: string; color: string; values: number[]; dashed?: boolean }
const W = 520, H = 190, L = 44, R = 10, T = 8, B = 20;

function nice(max: number) {
  if (max <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(max));
  return ([1, 2, 5, 10].map((m) => m * p).find((v) => v >= max) ?? max);
}

/** Multi-series line chart with gridlines, dashed reference series and a hover crosshair. */
export function LineChart({ series, unit, step = 0.5 }: { series: Series[]; unit: string; step?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const n = Math.max(0, ...series.map((s) => s.values.length));
  const max = nice(Math.max(0, ...series.flatMap((s) => s.values.filter(Number.isFinite))) * 1.05);
  const x = (i: number) => L + (n <= 1 ? 0 : (i / (n - 1)) * (W - L - R));
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const path = (v: number[]) => v.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p).toFixed(1)}`).join("");

  function onMove(e: React.MouseEvent) {
    const r = ref.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(n ? Math.max(0, Math.min(n - 1, Math.round(((px - L) / (W - L - R)) * (n - 1)))) : null);
  }
  const secondsAgo = (i: number) => ((n - 1 - i) * step).toFixed(0);

  return (
    <div ref={ref} style={{ position: "relative" }} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={series.map((s) => s.name).join(", ")}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke={t === 0 ? "#474747" : "#303030"} />
            <text x={L - 6} y={y(t) + 4} textAnchor="end">{Math.round(t)}</text>
          </g>
        ))}
        <text x={L} y={H - 4}>{Math.round((n - 1) * step)}s ago</text>
        <text x={W - R} y={H - 4} textAnchor="end">now</text>
        {series.map((s) => (
          <path key={s.name} d={path(s.values)} fill="none" stroke={s.color} strokeWidth={2}
            strokeDasharray={s.dashed ? "5 4" : undefined} strokeLinejoin="round" />
        ))}
        {hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="#9c9c9c" strokeDasharray="2 3" />
            {series.filter((s) => !s.dashed && s.values[hover] !== undefined).map((s) => (
              <circle key={s.name} cx={x(hover)} cy={y(s.values[hover])} r={4} fill={s.color} stroke="#191919" strokeWidth={2} />
            ))}
          </g>
        )}
      </svg>
      {hover !== null && (
        <div className="tip" style={{ left: `${Math.min(70, (x(hover) / W) * 100)}%`, top: 4 }}>
          <div style={{ color: "#9c9c9c" }}>{secondsAgo(hover)}s ago</div>
          {series.map((s) => (
            <div key={s.name}><i style={{ background: s.color, display: "inline-block", width: 8, height: 8, borderRadius: 2, marginRight: 6 }} />
              {s.name}: <b>{Math.round(s.values[hover] ?? 0)}</b> {unit}</div>
          ))}
        </div>
      )}
    </div>
  );
}

export interface BenchRow { workers: number; rps: number; p99: number; cpu: number }

/** Bars: throughput per worker count, with the ideal linear-scaling mark on each bar. */
export function BenchBars({ rows, cpus }: { rows: BenchRow[]; cpus: number }) {
  const [hover, setHover] = useState<number | null>(null);
  if (!rows.length) return <p className="note">Run the benchmark to compare 1 → {cpus} → {cpus * 2} workers.</p>;
  const base = rows[0].rps || 1;
  const ideal = (w: number) => base * Math.min(w, cpus);
  const max = nice(Math.max(...rows.map((r) => Math.max(r.rps, ideal(r.workers)))) * 1.1);
  const bw = Math.min(70, (W - L - R) / rows.length - 16);
  const slot = (W - L - R) / rows.length;
  const y = (v: number) => T + 14 + (1 - v / max) * (H - T - B - 14);
  return (
    <div style={{ position: "relative", maxWidth: 640 }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Throughput by worker count">
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={L} x2={W - R} y1={y(f * max)} y2={y(f * max)} stroke={f === 0 ? "#474747" : "#303030"} />
            <text x={L - 6} y={y(f * max) + 4} textAnchor="end">{Math.round(f * max)}</text>
          </g>
        ))}
        {rows.map((r, i) => {
          const cx = L + slot * i + slot / 2, top = y(r.rps);
          return (
            <g key={r.workers} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={cx - slot / 2} y={T} width={slot} height={H - T - B} fill="transparent" />
              <rect x={cx - bw / 2} y={top} width={bw} height={Math.max(0, y(0) - top)} rx={4} fill="#338ced" />
              <line x1={cx - bw / 2 - 4} x2={cx + bw / 2 + 4} y1={y(ideal(r.workers))} y2={y(ideal(r.workers))} stroke="#9c9c9c" strokeDasharray="4 3" strokeWidth={2} />
              <text x={cx} y={top - 4} textAnchor="middle" style={{ fill: "#efefef" }}>{Math.round(r.rps)}</text>
              <text x={cx} y={H - 5} textAnchor="middle">{r.workers} worker{r.workers > 1 ? "s" : ""}</text>
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div className="tip" style={{ left: `${Math.min(70, ((L + slot * hover) / W) * 100)}%`, top: 0 }}>
          {rows[hover].workers} workers · {(rows[hover].rps / base).toFixed(1)}× vs 1 · p99 {Math.round(rows[hover].p99)} ms · CPU {Math.round(rows[hover].cpu)}%
        </div>
      )}
      <p className="note">Dashed mark = ideal linear scaling (capped at {cpus} cores). Past {cpus} workers there is nothing left to gain for CPU-bound work.</p>
    </div>
  );
}
