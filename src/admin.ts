import type { Env } from "./types";
import { currentSession, isAdmin } from "./auth";
import type { StoredOrder } from "./webhook";
import { REFERENCE_MODEL_B64, REFERENCE_MODEL_NAME, REFERENCE_MODEL_SIZE } from "./reference-model";

const url = (r: Request) => new URL(r.url);
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

/** Routes under /api/admin/*. Admin session required. Returns null when the path is not an admin route. */
export async function handleAdmin(env: Env, request: Request, path: string): Promise<Response | null> {
  if (!path.startsWith("/api/admin/")) return null;
  const s = await currentSession(env, request);
  if (!s) return json({ error: "Sign in required" }, 401);
  if (!isAdmin(env, s.email)) return json({ error: "Not an admin account" }, 403);

  if (path === "/api/admin/orders" && request.method === "GET") {
    const list = await env.ORDERS.list({ prefix: "order:", limit: 200 });
    const orders = (await Promise.all(list.keys.map((k) => env.ORDERS.get(k.name, "json")))) as (StoredOrder | null)[];
    const rows = orders.filter((o): o is StoredOrder => !!o).sort((a, b) => (a.created < b.created ? 1 : -1));
    return json({ orders: rows, more: !list.list_complete });
  }

  // Reference 3D model for the in-browser variant generator: the riser.3mf built into the site. Served only to admins.
  if (path === "/api/admin/model") {
    if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
    const meta = { name: REFERENCE_MODEL_NAME, size: REFERENCE_MODEL_SIZE };
    if (url(request).searchParams.get("meta") === "1") return json({ model: meta });
    const bin = atob(REFERENCE_MODEL_B64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new Response(u8.buffer, { headers: { "content-type": "application/octet-stream", "content-disposition": `attachment; filename="${meta.name}"`, "cache-control": "private, no-store" } });
  }

  const m = path.match(/^\/api\/admin\/orders\/(cs_(?:test|live)_[A-Za-z0-9]+)\/fulfilled$/);
  if (m && request.method === "POST") {
    const key = `order:${m[1]}`;
    const order = (await env.ORDERS.get(key, "json")) as StoredOrder | null;
    if (!order) return json({ error: "Order not found" }, 404);
    const body: any = await request.json().catch(() => ({}));
    order.fulfilled = body.fulfilled !== false;
    await env.ORDERS.put(key, JSON.stringify(order));
    return json({ ok: true, fulfilled: order.fulfilled });
  }

  return json({ error: "Not found" }, 404);
}
