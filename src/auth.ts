import type { Env } from "./types";

export interface Session { email: string; exp: number }

const SESSION_COOKIE = "liftnest_session";
const STATE_COOKIE = "liftnest_oauth";
const SESSION_DAYS = 30;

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
function setCookie(name: string, value: string, maxAgeSec: number, secure: boolean): string {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
}

export function adminEmails(env: Env): string[] {
  return (env.ADMIN_EMAILS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}
export function isAdmin(env: Env, email: string | null | undefined): boolean {
  return !!email && adminEmails(env).includes(email.toLowerCase());
}

export async function currentSession(env: Env, request: Request): Promise<Session | null> {
  return verify<Session>(env.SESSION_SECRET || "", readCookie(request, SESSION_COOKIE));
}

async function sessionResponse(env: Env, request: Request, email: string, redirectTo: string): Promise<Response> {
  const secure = new URL(request.url).protocol === "https:";
  const token = await sign(env.SESSION_SECRET, { email: email.toLowerCase(), exp: Date.now() + SESSION_DAYS * 86400 * 1000 } satisfies Session);
  const headers = new Headers({ Location: redirectTo });
  headers.append("Set-Cookie", setCookie(SESSION_COOKIE, token, SESSION_DAYS * 86400, secure));
  headers.append("Set-Cookie", setCookie(STATE_COOKIE, "", 0, secure));
  return new Response(null, { status: 302, headers });
}

const safeReturn = (v: string | null) => (v && /^\/[A-Za-z0-9_\-./?=&#]*$/.test(v) && !v.startsWith("//") ? v : "/");

/** Routes under /api/auth/*. Returns null when the path is not an auth route. */
export async function handleAuth(env: Env, request: Request, path: string): Promise<Response | null> {
  const url = new URL(request.url);
  const origin = url.origin;
  const secure = url.protocol === "https:";

  if (path === "/api/auth/me") {
    const s = await currentSession(env, request);
    return Response.json(s ? { email: s.email, admin: isAdmin(env, s.email) } : { email: null, admin: false }, { headers: { "cache-control": "no-store" } });
  }

  if (path === "/api/auth/logout") {
    const headers = new Headers({ Location: "/" });
    headers.append("Set-Cookie", setCookie(SESSION_COOKIE, "", 0, secure));
    return new Response(null, { status: 302, headers });
  }

  if (path === "/api/auth/login") {
    const returnTo = safeReturn(url.searchParams.get("return_to"));
    if (!env.SESSION_SECRET) return new Response("Sign-in is not configured (SESSION_SECRET missing)", { status: 503 });
    // Local development shortcut: sign in as a fixed address without Google.
    if (env.AUTH_DEV_EMAIL) return sessionResponse(env, request, env.AUTH_DEV_EMAIL, returnTo);
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return new Response("Sign-in is not configured (Google OAuth keys missing)", { status: 503 });
    const nonce = b64url(crypto.getRandomValues(new Uint8Array(16)));
    const state = await sign(env.SESSION_SECRET, { nonce, returnTo, exp: Date.now() + 10 * 60 * 1000 });
    const params = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: `${origin}/api/auth/callback`,
      response_type: "code",
      scope: "openid email",
      state: nonce,
      prompt: "select_account",
    });
    return new Response(null, { status: 302, headers: { Location: `https://accounts.google.com/o/oauth2/v2/auth?${params}`, "Set-Cookie": setCookie(STATE_COOKIE, state, 600, secure) } });
  }

  if (path === "/api/auth/callback") {
    const saved = await verify<{ nonce: string; returnTo: string; exp: number }>(env.SESSION_SECRET || "", readCookie(request, STATE_COOKIE));
    const state = url.searchParams.get("state");
    const code = url.searchParams.get("code");
    if (!saved || !state || !code || !safeEqual(saved.nonce, state)) return new Response("Sign-in failed: bad state. Please try again.", { status: 400 });
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, redirect_uri: `${origin}/api/auth/callback`, grant_type: "authorization_code" }),
    });
    const tok: any = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tok.id_token) return new Response("Sign-in failed: Google did not return a token.", { status: 502 });
    // The id_token came straight from Google's token endpoint over TLS, so decoding its payload is sufficient here.
    let claims: any;
    try {
      claims = dec(tok.id_token.split(".")[1]);
    } catch {
      return new Response("Sign-in failed: bad token.", { status: 502 });
    }
    if (claims.aud !== env.GOOGLE_CLIENT_ID || !claims.email || claims.email_verified === false) return new Response("Sign-in failed: unverified account.", { status: 403 });
    return sessionResponse(env, request, String(claims.email), safeReturn(saved.returnTo));
  }

  return null;
}
