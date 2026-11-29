import type { Catalog, Discounts, Env } from "./types";
import { CheckoutError, resolveLine } from "./pricing";
import { automaticDiscount } from "./discounts";
import { stripeRequest } from "./stripe";

export function siteUrl(env: Env, request: Request): string {
  const configured = (env.SITE_URL || "").trim().replace(/\/$/, "");
  return configured || new URL(request.url).origin;
}

/** POST /api/checkout → { url } for a Stripe Checkout Session. */
export async function createCheckoutSession(env: Env, request: Request, catalog: Catalog, discounts: Discounts): Promise<{ url: string; id: string }> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new CheckoutError("Body must be JSON");
  }
  const line = resolveLine(catalog, body);
  const profile = catalog.shipping_profiles[line.product.shipping_profile];
  if (!profile) throw new CheckoutError("Product has no shipping profile", 500);

  const origin = siteUrl(env, request);
  const images = line.product.images.filter((u) => /^https?:\/\//.test(u) || !u.endsWith(".svg")).map((u) => (/^https?:\/\//.test(u) ? u : `${origin}/${u}`));

  const params: Record<string, any> = {
    mode: "payment",
    success_url: `${origin}/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/product?p=${encodeURIComponent(line.product.slug)}&cancelled=1`,
    line_items: [
      {
        quantity: line.qty,
        price_data: {
          currency: line.product.currency.toLowerCase(),
          unit_amount: line.unit_cents,
          product_data: {
            name: line.product.title,
            description: line.summary || undefined,
            images: images.length ? images.slice(0, 1) : undefined,
            metadata: { sku: line.product.sku },
          },
          ...(env.STRIPE_AUTOMATIC_TAX === "true" ? { tax_behavior: "exclusive" } : {}),
        },
        ...(env.STRIPE_TAX_RATE_ID ? { tax_rates: [env.STRIPE_TAX_RATE_ID] } : {}),
      },
    ],
    shipping_address_collection: { allowed_countries: profile.allowed_countries },
    shipping_options: profile.rates.map((r) => ({
      shipping_rate_data: {
        type: "fixed_amount",
        display_name: r.label,
        fixed_amount: { amount: r.amount_cents, currency: line.product.currency.toLowerCase() },
        delivery_estimate: {
          minimum: { unit: "business_day", value: r.min_days },
          maximum: { unit: "business_day", value: r.max_days },
        },
      },
    })),
    phone_number_collection: { enabled: false },
    metadata: {
      sku: line.product.sku,
      qty: String(line.qty),
      options: JSON.stringify(Object.fromEntries(line.chosen.map((c) => [c.key, c.label]))),
      summary: line.summary,
      notes: line.notes,
      made_to_order: String(line.product.made_to_order),
    },
    ...(env.STRIPE_AUTOMATIC_TAX === "true" ? { automatic_tax: { enabled: true } } : {}),
  };

  // Stripe rejects a session that has both `discounts` and `allow_promotion_codes`.
  const auto = automaticDiscount(discounts.rules, line);
  if (auto) {
    params.discounts = [{ coupon: auto.stripe_coupon }];
    params.metadata.auto_discount = auto.id;
  } else {
    params.allow_promotion_codes = true;
  }

  const session = await stripeRequest<{ id: string; url: string }>(env, "POST", "/v1/checkout/sessions", params);
  return { url: session.url, id: session.id };
}
