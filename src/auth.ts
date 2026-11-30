import type { Env } from "./types";
import { loginUser } from "./accounts";

export interface Session { email: string; exp: number }

const SESSION_COOKIE = "liftnest_session";
export const SESSION_DAYS = 30;

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlDecode = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));
const dec = <T>(s: string): T => JSON.parse(new TextDecoder().decode(b64urlDecode(s)));

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data))));
}
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

/** value.signature, verified with SESSION_SECRET. */
export async function sign(secret: string, payload: unknown): Promise<string> {
  const body = enc(payload);
  return `${body}.${await hmac(secret, body)}`;
}
export async function verify<T extends { exp?: number }>(secret: string, token: string | null | undefined, now = Date.now()): Promise<T | null> {
  if (!token || !secret) return null;
  const i = token.lastIndexOf(".");
  if (i <= 0) return null;
  const body = token.slice(0, i), sig = token.slice(i + 1);
  if (!safeEqual(sig, await hmac(secret, body))) return null;
  try {
    const data = dec<T>(body);
    if (data.exp && data.exp < now) return null;
    return data;
  } catch {
    return null;
  }
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}
export function setCookieHeader(token: string, secure: boolean): string {
  return setCookie(SESSION_COOKIE, token, SESSION_DAYS * 86400, secure);
}
function setCookie(name: string, value: string, maxAgeSec: number, secure: boolean): string {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
}

export function adminEmails(env: Env): string[] {
  return (env.ADMIN_EMAILS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}
export function isAdmin(env: Env, email: string | null | undefined): boolean {
  return !!email && adminEmails(env).includes(email.toLowerCase());
}

/** Key used to sign session cookies: SESSION_SECRET if set, otherwise derived from ADMIN_PASSWORD. */
export function sessionKey(env: Env): string {
  return env.SESSION_SECRET || (env.ADMIN_PASSWORD ? `session:${env.ADMIN_PASSWORD}` : "");
}

export async function currentSession(env: Env, request: Request): Promise<Session | null> {
  return verify<Session>(sessionKey(env), readCookie(request, SESSION_COOKIE));
}

/** Email + password check. Only addresses in ADMIN_EMAILS can sign in, with the shared ADMIN_PASSWORD. */
export function checkCredentials(env: Env, email: unknown, password: unknown): string | null {
  if (typeof email !== "string" || typeof password !== "string" || !env.ADMIN_PASSWORD) return null;
  const e = email.trim().toLowerCase();
  if (!isAdmin(env, e)) return null;
  return safeEqual(password, env.ADMIN_PASSWORD) ? e : null;
}

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });

/** Routes under /api/auth/*. Returns null when the path is not an auth route. */
export async function handleAuth(env: Env, request: Request, path: string): Promise<Response | null> {
  const secure = new URL(request.url).protocol === "https:";

  if (path === "/api/auth/me") {
    const s = await currentSession(env, request);
    return json(s ? { email: s.email, admin: isAdmin(env, s.email) } : { email: null, admin: false });
  }

  if (path === "/api/auth/logout") {
    const headers = new Headers({ Location: "/" });
    headers.append("Set-Cookie", setCookie(SESSION_COOKIE, "", 0, secure));
    return new Response(null, { status: 302, headers });
  }

  if (path === "/api/auth/login") {
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
    if (!sessionKey(env)) return json({ error: "Sign-in is not set up yet: add the SESSION_SECRET secret in Cloudflare." }, 503);
    const body: any = await request.json().catch(() => ({}));
    const typed = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    // Admin addresses use the shared ADMIN_PASSWORD; everyone else has their own account.
    const email = checkCredentials(env, typed, password) ?? ((typed && !isAdmin(env, typed) && (await loginUser(env, typed, password))) ? typed : null);
    if (!email) return json({ error: "Wrong email or password." }, 401);
    const token = await sign(sessionKey(env), { email, exp: Date.now() + SESSION_DAYS * 86400 * 1000 } satisfies Session);
    return json({ ok: true, email, admin: isAdmin(env, email) }, 200, { "Set-Cookie": setCookieHeader(token, secure) });
  }

  return null;
}
