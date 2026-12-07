import test from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "./app.js";

test("create, get, list with pagination", async () => {
  const app = await buildApp();
  for (const t of ["a", "b", "c"]) {
    const r = await app.inject({ method: "POST", url: "/items", payload: { title: t } });
    assert.equal(r.statusCode, 201);
  }
  const page1 = (await app.inject({ url: "/items?limit=2" })).json();
  assert.equal(page1.items.length, 2);
  assert.ok(page1.next);
  const page2 = (await app.inject({ url: `/items?limit=2&cursor=${page1.next}` })).json();
  assert.equal(page2.items.length, 1);
  const one = await app.inject({ url: `/items/${page1.items[0].id}` });
  assert.equal(one.statusCode, 200);
  assert.equal((await app.inject({ url: "/items/nope" })).statusCode, 404);
});

test("validation and rate limit", async () => {
  const app = await buildApp({ rateMax: 3 });
  const bad = await app.inject({ method: "POST", url: "/items", payload: { title: "" } });
  assert.equal(bad.statusCode, 400);
  await app.inject({ url: "/healthz" });
  await app.inject({ url: "/healthz" });
  assert.equal((await app.inject({ url: "/healthz" })).statusCode, 429);
});
