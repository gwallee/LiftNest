import type { Env } from "./types";

type FormValue = string | number | boolean | null | undefined | FormValue[] | { [k: string]: FormValue };

/** Flatten a nested object into Stripe's bracketed form encoding: a[b][0][c]=v */
export function toForm(obj: { [k: string]: FormValue }): URLSearchParams {
  const params = new URLSearchParams();
  const walk = (value: FormValue, prefix: string) => {
    if (value === null || value === undefined) return;
    if (Array.isArray(value)) {
      value.forEach((v, i) => walk(v, `${prefix}[${i}]`));
    } else if (typeof value === "object") {
      for (const [k, v] of Object.entries(value)) walk(v, prefix ? `${prefix}[${k}]` : k);
    } else {
      params.append(prefix, String(value));
    }
  };
  walk(obj, "");
  return params;
}

export class StripeError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function stripeRequest<T = any>(env: Env, method: "GET" | "POST", path: string, body?: { [k: string]: FormValue }): Promise<T> {
  if (!env.STRIPE_SECRET_KEY) throw new StripeError("STRIPE_SECRET_KEY is not configured", 500);
  const base = env.STRIPE_API_BASE || "https://api.stripe.com";
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Stripe-Version": "2025-10-29.clover",
    },
    body: body ? toForm(body) : undefined,
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `Stripe returned ${res.status}`;
    throw new StripeError(msg, res.status >= 500 ? 502 : 400);
  }
  return data as T;
}

/** Verify a Stripe-Signature header against the raw body. Returns true if valid. */
export async function verifyStripeSignature(rawBody: string, header: string | null, secret: string, toleranceSec = 300, now = Math.floor(Date.now() / 1000)): Promise<boolean> {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(
    header.split(",").map((kv) => {
      const i = kv.indexOf("=");
      return [kv.slice(0, i).trim(), kv.slice(i + 1).trim()];
    }),
  );
  const t = Number(parts["t"]);
  const sigs = header
    .split(",")
    .map((kv) => kv.trim())
    .filter((kv) => kv.startsWith("v1="))
    .map((kv) => kv.slice(3));
  if (!Number.isFinite(t) || sigs.length === 0) return false;
  if (Math.abs(now - t) > toleranceSec) return false;

  const expected = await hmacSha256Hex(secret, `${t}.${rawBody}`);
  return sigs.some((s) => timingSafeEqual(s, expected));
}

export async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}
