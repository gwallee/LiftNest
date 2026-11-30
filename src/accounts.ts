import type { Env, RiserConfig } from "./types";
import { currentSession, isAdmin, sessionKey, sign, setCookieHeader, SESSION_DAYS } from "./auth";
import type { StoredOrder } from "./webhook";

export interface UserRecord {
  email: string;
  salt: string;       // base64
  hash: string;       // base64 PBKDF2-SHA256
  created: string;
  cart: CartLine[];
  cart_updated?: string;
}
export interface CartLine { pocket: string; lift: number; finish: string; notes: string; qty: number }

const ITER = 100_000;
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function hashPassword(password: string, salt?: Uint8Array): Promise<{ salt: string; hash: string }> {
  const s = salt ?? crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: s as BufferSource, iterations: ITER }, key, 256);
  return { salt: b64(s), hash: b64(new Uint8Array(bits)) };
}
export async function verifyPassword(password: string, rec: { salt: string; hash: string }): Promise<boolean> {
  const { hash } = await hashPassword(password, unb64(rec.salt));
  if (hash.length !== rec.hash.length) return false;
  let out = 0;
  for (let i = 0; i < hash.length; i++) out |= hash.charCodeAt(i) ^ rec.hash.charCodeAt(i);
  return out === 0;
}

export const normEmail = (e: unknown) => (typeof e === "string" ? e.trim().toLowerCase() : "");
export const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254;
export const userKey = (email: string) => `user:${email}`;

export async function getUser(env: Env, email: string): Promise<UserRecord | null> {
  return (await env.ORDERS.get(userKey(email), "json")) as UserRecord | null;
}

/** Keep only well-formed lines that exist in the config; cap the size. */
export function sanitizeCart(cfg: RiserConfig, raw: unknown): CartLine[] {
  if (!Array.isArray(raw)) return [];
  const out: CartLine[] = [];
  for (const l of raw.slice(0, cfg.product.max_lines)) {
    if (!l || typeof l !== "object") continue;
    const pocket = typeof (l as any).pocket === "string" ? (l as any).pocket : "";
    const lift = Number((l as any).lift);
    const finish = typeof (l as any).finish === "string" ? (l as any).finish : "";
    const qty = Number((l as any).qty);
    if (!cfg.price_matrix_cents[pocket] || !cfg.lift_heights_in.includes(lift) || !cfg.finishes.some((f) => f.id === finish)) continue;
    if (!Number.isInteger(qty) || qty < 1 || qty > cfg.product.max_qty_per_line) continue;
    const notes = typeof (l as any).notes === "string" ? (l as any).notes.slice(0, cfg.product.notes_max_chars) : "";
    out.push({ pocket, lift, finish, notes, qty });
  }
  return out;
}

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });

/** Customer account routes: /api/auth/signup, /api/cart, /api/account/orders. Returns null for other paths. */
export async function handleAccounts(env: Env, request: Request, path: string, cfg: RiserConfig): Promise<Response | null> {
  const secure = new URL(request.url).protocol === "https:";

  if (path === "/api/auth/signup") {
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
    if (!sessionKey(env)) return json({ error: "Accounts are not set up yet: add the SESSION_SECRET secret in Cloudflare." }, 503);
    const body: any = await request.json().catch(() => ({}));
    const email = normEmail(body.email);
    const password = typeof body.password === "string" ? body.password : "";
    if (!validEmail(email)) return json({ error: "Enter a valid email address." }, 400);
    if (password.length < 8) return json({ error: "Use a password of at least 8 characters." }, 400);
    if (password.length > 200) return json({ error: "That password is too long." }, 400);
    if (isAdmin(env, email)) return json({ error: "That address is reserved. Sign in instead." }, 400);
    if (await getUser(env, email)) return json({ error: "An account with that email already exists. Sign in instead." }, 409);
    const { salt, hash } = await hashPassword(password);
    const rec: UserRecord = { email, salt, hash, created: new Date().toISOString(), cart: sanitizeCart(cfg, body.cart) };
    await env.ORDERS.put(userKey(email), JSON.stringify(rec));
    const token = await sign(sessionKey(env), { email, exp: Date.now() + SESSION_DAYS * 86400 * 1000 });
    return json({ ok: true, email, admin: false, cart: rec.cart }, 200, { "Set-Cookie": setCookieHeader(token, secure) });
  }

  if (path === "/api/cart") {
    const s = await currentSession(env, request);
    if (!s) return json({ error: "Sign in to sync your cart" }, 401);
    const user = await getUser(env, s.email);
    if (request.method === "GET") return json({ cart: user?.cart ?? [], updated: user?.cart_updated ?? null });
    if (request.method === "PUT") {
      const body: any = await request.json().catch(() => ({}));
      const cart = sanitizeCart(cfg, body.cart);
      const rec: UserRecord = user ?? { email: s.email, salt: "", hash: "", created: new Date().toISOString(), cart: [] };
      rec.cart = cart;
      rec.cart_updated = new Date().toISOString();
      await env.ORDERS.put(userKey(s.email), JSON.stringify(rec));
      return json({ ok: true, cart, updated: rec.cart_updated });
    }
    return json({ error: "Method not allowed" }, 405);
  }

  if (path === "/api/account/orders" && request.method === "GET") {
    const s = await currentSession(env, request);
    if (!s) return json({ error: "Sign in required" }, 401);
    const list = await env.ORDERS.list({ prefix: "order:", limit: 500 });
    const all = (await Promise.all(list.keys.map((k) => env.ORDERS.get(k.name, "json")))) as (StoredOrder | null)[];
    const mine = all
      .filter((o): o is StoredOrder => !!o && (o.customer.email || "").toLowerCase() === s.email)
      .sort((a, b) => (a.created < b.created ? 1 : -1))
      .map((o) => ({ id: o.id, created: o.created, amount_total: o.amount_total, currency: o.currency, fulfilled: o.fulfilled, lines: o.lines, stripe_items: o.stripe_items }));
    return json({ orders: mine });
  }

  return null;
}

/** Login for customer accounts; used by handleAuth after the admin check fails. */
export async function loginUser(env: Env, email: string, password: string): Promise<boolean> {
  const user = await getUser(env, email);
  if (!user || !user.hash) return false;
  return verifyPassword(password, user);
}
