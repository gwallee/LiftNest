import catalogJson from "../../site/products.json";
import discountsJson from "../../site/discounts.json";
import type { Catalog, Discounts, Env } from "./types";
import { CheckoutError } from "./pricing";
import { StripeError, stripeRequest } from "./stripe";
import { createCheckoutSession } from "./checkout";
import { handleStripeWebhook } from "./webhook";
import { publicRules } from "./discounts";

const catalog = catalogJson as unknown as Catalog;
const discounts = discountsJson as unknown as Discounts;

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    try {
      if (path === "/api/health") return Response.json({ ok: true, updated: catalog.updated });

      if (path === "/api/products" && request.method === "GET") {
        return new Response(JSON.stringify(catalog), { headers: { ...JSON_HEADERS, "cache-control": "public, max-age=60" } });
      }

      if (path === "/api/discounts" && request.method === "GET") {
        return new Response(JSON.stringify({ rules: publicRules(discounts.rules) }), { headers: JSON_HEADERS });
      }

      if (path === "/api/checkout") {
        if (request.method !== "POST") return methodNotAllowed();
        const { url: redirect, id } = await createCheckoutSession(env, request, catalog, discounts);
        return new Response(JSON.stringify({ url: redirect, id }), { headers: JSON_HEADERS });
      }

      if (path === "/api/stripe-webhook") {
        if (request.method !== "POST") return methodNotAllowed();
        return handleStripeWebhook(env, request, ctx);
      }

      // Lets success.html show a short receipt. Only exposes what the buyer already saw on Stripe.
      if (path === "/api/order-status" && request.method === "GET") {
        const id = url.searchParams.get("session_id") || "";
        if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(id)) return new Response(JSON.stringify({ error: "Bad session id" }), { status: 400, headers: JSON_HEADERS });
        const s = await stripeRequest<any>(env, "GET", `/v1/checkout/sessions/${id}`);
        return new Response(
          JSON.stringify({
            status: s.payment_status,
            email: s.customer_details?.email ?? null,
            amount_total: s.amount_total,
            currency: s.currency,
            summary: s.metadata?.summary ?? null,
            qty: s.metadata?.qty ?? null,
          }),
          { headers: JSON_HEADERS },
        );
      }

      if (path.startsWith("/api/")) return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: JSON_HEADERS });

      return env.ASSETS.fetch(request);
    } catch (e: any) {
      if (e instanceof CheckoutError || e instanceof StripeError) {
        return new Response(JSON.stringify({ error: e.message }), { status: e.status, headers: JSON_HEADERS });
      }
      console.error(e);
      return new Response(JSON.stringify({ error: "Something went wrong" }), { status: 500, headers: JSON_HEADERS });
    }
  },
} satisfies ExportedHandler<Env>;

function methodNotAllowed() {
  return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: JSON_HEADERS });
}
