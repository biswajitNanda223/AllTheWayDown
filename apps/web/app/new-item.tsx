"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { API } from "./api";

export default function NewItem() {
  const [title, setTitle] = useState("");
  const [err, setErr] = useState("");
  const router = useRouter();
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = await fetch(`${API}/items`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title }),
    });
    if (!r.ok) return setErr("Failed to create");
    setTitle(""); setErr(""); router.refresh();
  }
  return (
    <form onSubmit={submit}>
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New item" />
      <button>Add</button> {err}
    </form>
  );
}
