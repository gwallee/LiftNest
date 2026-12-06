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

  // Reference 3D model (3MF or STL) for the in-browser variant generator. The one in the repo is built in;
  // an upload stored in KV replaces it. Served only to admins.
  if (path === "/api/admin/model") {
    if (request.method === "GET") {
      const uploaded = (await env.ORDERS.get("model:reference:meta", "json")) as { name: string; size: number; uploaded: string } | null;
      const meta = uploaded ? { ...uploaded, source: "uploaded" } : { name: REFERENCE_MODEL_NAME, size: REFERENCE_MODEL_SIZE, uploaded: null, source: "built-in" };
      if (url(request).searchParams.get("meta") === "1") return json({ model: meta });
      let bytes: ArrayBuffer | null = uploaded ? await env.ORDERS.get("model:reference", "arrayBuffer") : null;
      if (!bytes) {
        const bin = atob(REFERENCE_MODEL_B64);
        const u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        bytes = u8.buffer;
      }
      return new Response(bytes, { headers: { "content-type": "application/octet-stream", "content-disposition": `attachment; filename="${meta.name}"`, "cache-control": "private, no-store" } });
    }
    if (request.method === "PUT") {
      const name = (url(request).searchParams.get("name") || "riser.3mf").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80);
      if (!/\.(3mf|stl)$/i.test(name)) return json({ error: "Upload a .3mf or .stl file" }, 400);
      const bytes = await request.arrayBuffer();
      if (bytes.byteLength < 100 || bytes.byteLength > 20 * 1024 * 1024) return json({ error: "File must be between 100 bytes and 20 MB" }, 400);
      const meta = { name, size: bytes.byteLength, uploaded: new Date().toISOString() };
      await env.ORDERS.put("model:reference", bytes);
      await env.ORDERS.put("model:reference:meta", JSON.stringify(meta));
      return json({ ok: true, model: meta });
    }
    return json({ error: "Method not allowed" }, 405);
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
