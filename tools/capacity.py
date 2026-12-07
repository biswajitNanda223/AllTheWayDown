#!/usr/bin/env python3
"""Back-of-envelope capacity planner: users -> QPS, storage, servers, stage.

Usage: python3 tools/capacity.py [users ...]
Assumptions are explicit constants below; tune them for your product.
"""
import math, sys

DAU_RATIO = 0.2          # daily active / registered
REQ_PER_DAU = 200        # API requests per active user per day (chatty mobile app)
PEAK_FACTOR = 3          # peak QPS vs average
READ_RATIO = 0.9         # share of reads
APP_QPS_PER_NODE = 500   # one app server (stateless)
DB_WRITE_QPS = 2000      # one primary Postgres, comfortable
DB_READ_QPS = 8000       # one replica
CACHE_HIT = 0.9
KB_PER_USER = 200        # stored data per registered user (KB)

STAGES = [
    (1_000,      "Stage 1: single box (app + DB + static on one VM)"),
    (10_000,     "Stage 2: split app / managed DB, CDN, backups, monitoring"),
    (100_000,    "Stage 3: load balancer + N stateless app nodes, cache, read replicas, queue/workers"),
    (1_000_000,  "Stage 4: multi-AZ, sharding/partitioning plan, async everything, autoscaling, observability/SLOs"),
    (10**12,     "Stage 5: multi-region, cell architecture, data-tier specialisation"),
]

def plan(users):
    dau = users * DAU_RATIO
    avg_qps = dau * REQ_PER_DAU / 86400
    peak = avg_qps * PEAK_FACTOR
    reads, writes = peak * READ_RATIO, peak * (1 - READ_RATIO)
    db_reads = reads * (1 - CACHE_HIT)
    storage_gb = users * KB_PER_USER / 1e6
    return {
        "users": users, "dau": int(dau), "peak_qps": round(peak, 1),
        "app_nodes (N+1)": math.ceil(peak / APP_QPS_PER_NODE) + 1,
        "db_read_replicas": max(0, math.ceil(db_reads / DB_READ_QPS) - 1 + 1) if db_reads > DB_READ_QPS * 0.6 else 0,
        "db_write_shards": math.ceil(writes / DB_WRITE_QPS),
        "storage_GB": round(storage_gb, 1),
        "stage": next(s for lim, s in STAGES if users <= lim),
    }

if __name__ == "__main__":
    args = [int(float(a)) for a in sys.argv[1:]] or [100, 1_000, 10_000, 100_000, 1_000_000, 10_000_000]
    for u in args:
        print()
        for k, v in plan(u).items():
            print(f"  {k:18} {v}")
