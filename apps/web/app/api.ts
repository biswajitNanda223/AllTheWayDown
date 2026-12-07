export const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
export interface Item { id: string; title: string; createdAt: string }
