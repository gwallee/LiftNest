import configJson from "../site/risers.json";
import discountsJson from "../site/discounts.json";
import type { Ctx, Discounts, Env, RiserConfig } from "./types";
import { CheckoutError, resolveOrder } from "./riser";
import { StripeError, stripeRequest } from "./stripe";
import { createCheckoutSession } from "./checkout";
import { handleStripeWebhook } from "./webhook";
import { automaticDiscount, discountCents, publicRules } from "./discounts";
import { handleAuth } from "./auth";
import { handleAdmin } from "./admin";
import { handleAccounts } from "./accounts";

const cfg = configJson as unknown as RiserConfig;
const discounts = discountsJson as unknown as Discounts;

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const json = (data: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...headers } });

export default {
  async fetch(request: Request, env: Env, ctx: Ctx): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    try {
      // Which settings the live deployment can see (true/false only, never values). Open /api/health to check a setup step.
      if (path === "/api/health") {
        return json({
          ok: true,
          updated: cfg.updated,
          configured: {
            kv_orders: !!env.ORDERS,
            stripe_secret_key: !!env.STRIPE_SECRET_KEY,
            stripe_webhook_secret: !!env.STRIPE_WEBHOOK_SECRET,
            session_secret: !!env.SESSION_SECRET,
            admin_password: !!env.ADMIN_PASSWORD,
            admin_emails: !!env.ADMIN_EMAILS,
            resend_api_key: !!env.RESEND_API_KEY,
          },
        });
      }

      const auth = await handleAuth(env, request, path);
      if (auth) return auth;
      const admin = await handleAdmin(env, request, path);
      if (admin) return admin;
      const acct = await handleAccounts(env, request, path, cfg);
      if (acct) return acct;

      // Everything the configurator needs: pricing tables, colors, extras, shipping, and the visible discount rules.
      if (path === "/api/config" && request.method === "GET") {
        return json({ ...cfg, discounts: publicRules(discounts.rules) }, 200, { "cache-control": "public, max-age=60" });
      }

      // Server-side quote so the on-page summary always matches what Stripe will charge.
      if (path === "/api/quote" && request.method === "POST") {
        const order = resolveOrder(cfg, await request.json().catch(() => null));
        const auto = automaticDiscount(discounts.rules, order);
        const discount_cents = auto ? discountCents(auto, order.subtotal_cents) : 0;
        return json({
          lines: order.lines.map((l) => ({ title: l.title, description: l.description, qty: l.qty, unit_cents: l.unit_cents, line_cents: l.line_cents })),
          unit_count: order.unit_count,
          subtotal_cents: order.subtotal_cents,
          discount: auto ? { id: auto.id, label: auto.label, code_display: auto.code_display ?? null, cents: discount_cents } : null,
          shipping_cents: order.shipping_cents,
          total_cents: order.subtotal_cents - discount_cents + order.shipping_cents,
          promo_codes_at_checkout: !auto,
        });
      }

      if (path === "/api/checkout") {
        if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
        return json(await createCheckoutSession(env, request, cfg, discounts));
      }

      if (path === "/api/stripe-webhook") {
        if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
        return handleStripeWebhook(env, request, ctx);
      }

      // Lets the thank-you page show a short receipt. Only exposes what the buyer already saw on Stripe.
      if (path === "/api/order-status" && request.method === "GET") {
        const id = url.searchParams.get("session_id") || "";
        if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(id)) return json({ error: "Bad session id" }, 400);
        const s = await stripeRequest<any>(env, "GET", `/v1/checkout/sessions/${id}`);
        return json({ status: s.payment_status, email: s.customer_details?.email ?? null, amount_total: s.amount_total, currency: s.currency, summary: s.metadata?.summary ?? null, unit_count: s.metadata?.unit_count ?? null });
      }

      if (path.startsWith("/api/")) return json({ error: "Not found" }, 404);

      return env.ASSETS.fetch(request); // not reached on Pages: the Function only receives /api/* requests
    } catch (e: any) {
      if (e instanceof CheckoutError || e instanceof StripeError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: "Something went wrong" }, 500);
    }
  },
};
