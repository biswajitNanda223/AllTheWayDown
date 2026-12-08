import Fastify from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";
import { cached, MemoryCache, type Cache } from "./cache.js";
import { MemoryStore, type ItemStore } from "./store.js";

export interface Deps { store?: ItemStore; cache?: Cache; rateMax?: number; logger?: boolean }

export async function buildApp({ store = new MemoryStore(), cache = new MemoryCache(), rateMax = 300, logger = process.env.NODE_ENV !== "test" }: Deps = {}) {
  const app = Fastify({ logger });

  await app.register(helmet);
  await app.register(cors, { origin: process.env.WEB_ORIGIN ?? true });
  await app.register(rateLimit, { max: rateMax, timeWindow: "1 minute" });

  app.get("/healthz", async () => ({ ok: true }));

  // --- Scaling-lab workloads (exempt from rate limiting) ---
  const Ms = z.object({ ms: z.coerce.number().min(0).max(1000).default(5) });
  // CPU-bound: blocks the event loop for `ms` -> one process tops out near 1000/ms req/s.
  app.get("/work", { config: { rateLimit: false } }, async (req) => {
    const { ms } = Ms.parse(req.query);
    const end = performance.now() + ms;
    while (performance.now() < end) { /* burn CPU */ }
    return { pid: process.pid, kind: "cpu", ms };
  });
  // I/O-bound: waits `ms` without holding the event loop -> one process handles thousands concurrently.
  app.get("/io", { config: { rateLimit: false } }, async (req) => {
    const { ms } = Ms.parse(req.query);
    await new Promise((r) => setTimeout(r, ms));
    return { pid: process.pid, kind: "io", ms };
  });

  const Page = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().optional(),
  });
  app.get("/items", async (req) => {
    const { limit, cursor } = Page.parse(req.query);
    return cached(cache, `items:${limit}:${cursor ?? ""}`, 5_000, () => store.list(limit, cursor));
  });

  app.get<{ Params: { id: string } }>("/items/:id", async (req, reply) => {
    const it = await cached(cache, `item:${req.params.id}`, 30_000, () => store.get(req.params.id).then((x) => x ?? null));
    return it ?? reply.code(404).send({ error: "not found" });
  });

  const Create = z.object({ title: z.string().trim().min(1).max(200) });
  app.post("/items", async (req, reply) => {
    const { title } = Create.parse(req.body);
    const it = await store.create(title);
    // list pages are short-TTL; no explicit purge needed at this stage
    return reply.code(201).send(it);
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof z.ZodError) return reply.code(400).send({ error: "validation", issues: err.issues });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    reply.code(status).send({ error: status === 500 ? "internal" : (err as Error).message });
  });

  return app;
}
