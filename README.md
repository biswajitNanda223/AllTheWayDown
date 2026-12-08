# AllTheWayDown — From Zero to a Million Users

An end-to-end playbook for scaling a product from the first user to ~1M, with a
capacity calculator (`tools/capacity.py`). Rule: **scale only when a measured
bottleneck forces you to.** Each stage lists the trigger to move on.

```
python3 tools/capacity.py                 # default ladder 100 → 10M users
python3 tools/capacity.py 250000 2000000  # your own numbers
```

## Stage 0 — Day 0 (0–100 users)
- **Monolith** + **one Postgres** on a single VM/PaaS. Git, CI, one-command deploy.
- Domain, TLS, env-based config, daily DB backups (**test a restore**).
- Basic logging, uptime check, error tracking (Sentry-style).
- **Move on when:** CPU/RAM >60% sustained, or deploys cause downtime.

## Stage 1 — ~1K users
- Separate **app** and **database** (managed DB: automated backups, PITR).
- Static assets → object storage + **CDN**.
- Add DB **indexes** driven by `EXPLAIN` on slow queries; connection pooling (PgBouncer).
- Secrets manager; staging environment; migrations that are backward compatible.
- **Move on when:** single app node can't absorb peak, or deploy = outage.

## Stage 2 — ~10K users
- **Load balancer + 2+ stateless app nodes.** Sessions out of memory → JWT or Redis.
- **Redis cache** (cache-aside, TTL + explicit invalidation). Rate limiting at the edge.
- **Background jobs** (queue + workers) for email, image processing, webhooks.
- Metrics + dashboards (RED: rate, errors, duration), alerting on SLOs, on-call runbook.
- **Move on when:** DB CPU or read latency is the bottleneck (p95 climbs).

## Stage 3 — ~100K users
- **Read replicas**; route reads there (accept replica lag; read-your-writes for the writer).
- Autoscaling groups; zero-downtime deploys (rolling/blue-green); feature flags.
- Pagination everywhere (keyset, not OFFSET); kill N+1 queries; denormalise hot reads.
- Search → dedicated engine (OpenSearch/Elastic) instead of `LIKE`.
- Async via events (Kafka/SQS) for fan-out; **idempotent** consumers, dead-letter queues.
- Load testing (k6/Locust) in CI against staging; capacity headroom ≥2× peak.
- **Move on when:** single write primary is saturated or table sizes make ops painful.

## Stage 4 — ~1M users
- **Multi-AZ** everything; no single point of failure; tested failover & DR (RPO/RTO defined).
- **Write scaling:** partition big tables (time/tenant), then **shard** by a high-cardinality key (user_id)
  with a lookup/routing layer. Vertical scale first, it's cheaper than sharding.
- Split hot paths into **services only where teams/scaling demand it** (modular monolith first).
- Multi-layer caching: CDN → edge → Redis → DB; protect against stampedes (request coalescing, jittered TTL).
- Backpressure + circuit breakers + timeouts + retries with jitter; graceful degradation.
- Data pipeline: OLTP → CDC → warehouse; keep analytics off the primary.
- Security: WAF, DDoS protection, least-privilege IAM, audit logs, dependency scanning.
- Cost control: reserved/spot mix, tagging, per-feature cost visibility.
- **Beyond:** multi-region active-passive → active-active, cell-based architecture.

## Reference architecture at 1M users
```
Clients → CDN/WAF → LB(multi-AZ) → App nodes (stateless, autoscaled)
                                      ├─ Redis cluster (cache, rate limit)
                                      ├─ Postgres primary ⇄ replicas (shards when needed)
                                      ├─ Queue/Stream → Workers (idempotent)
                                      ├─ Search cluster
                                      └─ Object storage (blobs)  → CDC → warehouse
Observability: logs · metrics · traces · SLO alerts · synthetic checks
```

## Numbers to sanity-check (calculator defaults)
20% DAU, 200 req/DAU/day, 3× peak, 90% reads, 90% cache hit, 500 QPS/app node.
At **1M users → ~1.4K peak QPS, ~4 app nodes, 1 primary DB**. A million users is
usually a *modest* load; the hard parts are availability, data growth, and team
process — not raw QPS. Swap in your own assumptions.

## Checklist per stage gate
Measure first (p95/p99, saturation) → find bottleneck → smallest fix → load test → ship behind flag → watch SLOs.

## Reference implementation (TypeScript · pnpm · Fastify · Next.js)

```
apps/api   Fastify 5 + zod: helmet, CORS, rate limit, keyset pagination,
           cache-aside w/ request coalescing + jittered TTL, graceful shutdown
apps/web   Next.js 15 (App Router, standalone output): server-rendered list, ISR (5s)
```
Storage and cache sit behind interfaces (`ItemStore`, `Cache`) with in-memory
defaults; swap in Postgres (+ read replicas) and Redis at Stages 2–3.

```
pnpm install
pnpm dev          # api :4000 and web :3000
pnpm test         # api tests (node:test)
pnpm typecheck && pnpm build
```

## Scaling lab (1 core vs many cores)

```
pnpm lab        # control server :4001 + Fastify cluster on :4000 (starts with 1 worker)
pnpm dev:web    # then open http://localhost:3000/lab
```
The UI shows each Fastify worker process (CPU %, event-loop busy %, req/s, loop lag), live
throughput and p50/p95/p99 latency, and a **benchmark ladder** (1 → 2 → cores → 2×cores workers).
Add/remove workers live, switch between **CPU-bound** (`/work?ms=`, blocks the loop) and
**I/O-bound** (`/io?ms=`, awaits) workloads, and watch the difference.

Measured on a 4-core box, 5 ms CPU/request, 64 clients: 1 worker ≈ 186 req/s, 2 ≈ 377, 4 ≈ 733
(3.9×); more workers than cores adds nothing. Code: `apps/api/src/lab/` (manager = cluster primary
+ SSE, worker = Fastify, loadgen = separate client process) and `apps/web/app/lab/`.
