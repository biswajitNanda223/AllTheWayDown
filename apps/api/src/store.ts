import { randomUUID } from "node:crypto";

export interface Item { id: string; title: string; createdAt: string }

/** Repository interface: replace with Postgres (+ replicas for reads) later. */
export interface ItemStore {
  list(limit: number, cursor?: string): Promise<{ items: Item[]; next?: string }>;
  get(id: string): Promise<Item | undefined>;
  create(title: string): Promise<Item>;
}

export class MemoryStore implements ItemStore {
  private items: Item[] = [];
  async list(limit: number, cursor?: string) {
    // keyset pagination on insertion order (newest first)
    let start = 0;
    if (cursor) {
      const i = this.items.findIndex((x) => x.id === cursor);
      start = i === -1 ? 0 : i + 1;
    }
    const slice = this.items.slice(start, start + limit);
    const next = start + limit < this.items.length ? slice[slice.length - 1]?.id : undefined;
    return { items: slice, next };
  }
  async get(id: string) { return this.items.find((x) => x.id === id); }
  async create(title: string) {
    const it = { id: randomUUID(), title, createdAt: new Date().toISOString() };
    this.items.unshift(it);
    return it;
  }
}
