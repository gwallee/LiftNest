import type { Discounts, Env, ResolvedOrder, RiserConfig } from "./types";
import { CheckoutError, resolveOrder } from "./riser";
import { automaticDiscount } from "./discounts";
import { stripeRequest } from "./stripe";

export function siteUrl(env: Env, request: Request): string {
  const configured = (env.SITE_URL || "").trim().replace(/\/$/, "");
  return configured || new URL(request.url).origin;
}

/** POST /api/checkout → { url, id } for a Stripe Checkout Session covering every configured size. */
export async function createCheckoutSession(env: Env, request: Request, cfg: RiserConfig, discounts: Discounts): Promise<{ url: string; id: string }> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new CheckoutError("Body must be JSON");
  }
  const order = resolveOrder(cfg, body);
  const origin = siteUrl(env, request);
  const currency = cfg.currency.toLowerCase();

  const params: Record<string, any> = {
    mode: "payment",
    success_url: `${origin}/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/?cancelled=1#configure`,
    line_items: order.lines.map((l) => ({
      quantity: l.qty,
      price_data: {
        currency,
        unit_amount: l.unit_cents,
        product_data: {
          name: l.title,
          description: l.description,
          metadata: { type: l.type.id, base: l.base.id, height: l.height.id, color: l.color.id },
        },
        ...(env.STRIPE_AUTOMATIC_TAX === "true" ? { tax_behavior: "exclusive" } : {}),
      },
      ...(env.STRIPE_TAX_RATE_ID ? { tax_rates: [env.STRIPE_TAX_RATE_ID] } : {}),
    })),
    shipping_address_collection: { allowed_countries: cfg.shipping.allowed_countries },
    shipping_options: [
      {
        shipping_rate_data: {
          type: "fixed_amount",
          display_name: cfg.shipping.label,
          fixed_amount: { amount: order.shipping_cents, currency },
          delivery_estimate: {
            minimum: { unit: "business_day", value: cfg.shipping.min_days },
            maximum: { unit: "business_day", value: cfg.shipping.max_days },
          },
        },
      },
    ],
    metadata: {
      riser_count: String(order.riser_count),
      lines: String(order.lines.length),
      summary: order.lines.map((l) => `${l.qty}× ${l.title} (${l.color.name})`).join(" | ").slice(0, 500),
    },
    ...(env.STRIPE_AUTOMATIC_TAX === "true" ? { automatic_tax: { enabled: true } } : {}),
  };

  // Stripe rejects a session that has both `discounts` and `allow_promotion_codes`.
  const auto = automaticDiscount(discounts.rules, order);
  if (auto) {
    params.discounts = [{ coupon: auto.stripe_coupon }];
    params.metadata.auto_discount = auto.id;
  } else {
    params.allow_promotion_codes = true;
  }

  const session = await stripeRequest<{ id: string; url: string }>(env, "POST", "/v1/checkout/sessions", params);

  // Full configuration (dimensions, load, notes) is too long for Stripe metadata; the webhook picks it up from here.
  await env.ORDERS.put(`pending:${session.id}`, JSON.stringify(pendingRecord(order)), { expirationTtl: 60 * 60 * 24 * 7 });

  return { url: session.url, id: session.id };
}

export function pendingRecord(order: ResolvedOrder) {
  return {
    riser_count: order.riser_count,
    subtotal_cents: order.subtotal_cents,
    shipping_cents: order.shipping_cents,
    lines: order.lines.map((l) => ({
      qty: l.qty,
      unit_cents: l.unit_cents,
      type: l.type.name,
      base_range: l.base.label,
      height_range: l.height.label,
      width_in: l.width_in,
      depth_in: l.depth_in,
      height_in: l.height_in,
      load_lbs: l.load_lbs,
      color: l.color.name,
      extras: l.extras.map((e) => e.name),
      notes: l.notes,
    })),
  };
}
