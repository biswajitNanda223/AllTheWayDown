import { API, type Item } from "./api";
import NewItem from "./new-item";

// Server Component: rendered on the server, revalidated every 5s (ISR/CDN friendly)
export const revalidate = 5;

export default async function Home() {
  let data: { items: Item[]; next?: string } = { items: [] };
  try {
    // API may be down (or absent at build time): degrade to an empty list, don't fail the page
    const res = await fetch(`${API}/items?limit=20`, { next: { revalidate: 5 } });
    if (res.ok) data = await res.json();
  } catch {}
  return (
    <main style={{ maxWidth: 640, margin: "2rem auto" }}>
      <p><a href="/lab">→ Fastify scaling lab (1 core vs many)</a></p>
      <h1>Items</h1>
      <NewItem />
      <ul>{data.items.map((i) => <li key={i.id}>{i.title}</li>)}</ul>
    </main>
  );
}
