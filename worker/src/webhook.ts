import type { Env } from "./types";
import { stripeRequest, verifyStripeSignature } from "./stripe";
import { sendOrderEmail } from "./email";
import { formatMoney } from "./riser";

export interface StoredLine {
  qty: number;
  unit_cents: number;
  type: string;
  base_range: string;
  height_range: string;
  width_in: number;
  depth_in: number;
  height_in: number;
  load_lbs: number;
  color: string;
  extras: string[];
  notes: string;
}

export interface StoredOrder {
  id: string;
  created: string;
  status: string;
  amount_total: number;
  amount_subtotal: number;
  amount_shipping: number;
  amount_discount: number;
  amount_tax: number;
  currency: string;
  customer: { name?: string; email?: string; phone?: string };
  shipping: { name?: string; address?: Record<string, string | null> };
  lines: StoredLine[];
  stripe_items: { description: string; quantity: number; amount_total: number }[];
  auto_discount?: string;
  fulfilled: boolean;
}

/** POST /api/stripe-webhook */
export async function handleStripeWebhook(env: Env, request: Request, ctx: ExecutionContext): Promise<Response> {
  const raw = await request.text();
  const ok = await verifyStripeSignature(raw, request.headers.get("stripe-signature"), env.STRIPE_WEBHOOK_SECRET);
  if (!ok) return new Response("Invalid signature", { status: 400 });

  let event: any;
  try {
    event = JSON.parse(raw);
  } catch {
    return new Response("Bad JSON", { status: 400 });
  }

  if (event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded") {
    return Response.json({ received: true, ignored: event.type });
  }

  const session = event.data?.object;
  if (!session?.id) return new Response("No session", { status: 400 });
  if (session.payment_status !== "paid") return Response.json({ received: true, pending: session.payment_status });

  const key = `order:${session.id}`;
  if (await env.ORDERS.get(key)) return Response.json({ received: true, duplicate: true });

  const pending = (await env.ORDERS.get(`pending:${session.id}`, "json")) as { lines?: StoredLine[] } | null;

  let stripe_items: StoredOrder["stripe_items"] = [];
  try {
    const list = await stripeRequest<{ data: any[] }>(env, "GET", `/v1/checkout/sessions/${session.id}/line_items?limit=20`);
    stripe_items = list.data.map((li) => ({ description: li.description, quantity: li.quantity, amount_total: li.amount_total }));
  } catch {
    stripe_items = [];
  }

  const details = session.collected_information?.shipping_details ?? session.shipping_details ?? {};
  const order: StoredOrder = {
    id: session.id,
    created: new Date((session.created ?? Math.floor(Date.now() / 1000)) * 1000).toISOString(),
    status: session.payment_status,
    amount_total: session.amount_total ?? 0,
    amount_subtotal: session.amount_subtotal ?? 0,
    amount_shipping: session.total_details?.amount_shipping ?? 0,
    amount_discount: session.total_details?.amount_discount ?? 0,
    amount_tax: session.total_details?.amount_tax ?? 0,
    currency: (session.currency ?? "usd").toUpperCase(),
    customer: { name: session.customer_details?.name ?? undefined, email: session.customer_details?.email ?? undefined, phone: session.customer_details?.phone ?? undefined },
    shipping: { name: details.name ?? undefined, address: details.address ?? undefined },
    lines: pending?.lines ?? [],
    stripe_items,
    auto_discount: session.metadata?.auto_discount ?? undefined,
    fulfilled: false,
  };

  await env.ORDERS.put(key, JSON.stringify(order));
  ctx.waitUntil(env.ORDERS.delete(`pending:${session.id}`));

  ctx.waitUntil(
    sendOrderEmail(env, {
      subject: `New order · ${formatMoney(order.amount_total, order.currency)} · ${order.lines.reduce((a, l) => a + l.qty, 0) || stripe_items.reduce((a, i) => a + i.quantity, 0)} risers`,
      text: renderOrderText(order),
    }).catch((e) => console.error("order email failed", e)),
  );

  return Response.json({ received: true });
}

export function renderOrderText(o: StoredOrder): string {
  const addr = o.shipping.address || {};
  const lineText = o.lines.length
    ? o.lines.flatMap((l, i) => [
        `${i + 1}. ${l.qty} × ${l.type} riser, ${l.width_in.toFixed(2)}" × ${l.depth_in.toFixed(2)}" base × ${l.height_in.toFixed(2)}" tall — ${l.color}${l.extras.length ? ", " + l.extras.join(", ") : ""}`,
        `   ranges ${l.base_range} base / ${l.height_range} height · holds ${l.load_lbs} lbs · ${formatMoney(l.unit_cents, o.currency)} each`,
        l.notes ? `   notes: ${l.notes}` : "",
      ])
    : o.stripe_items.map((i) => `${i.quantity} × ${i.description} — ${formatMoney(i.amount_total, o.currency)}`);
  const lines = [
    `Order ${o.id}`,
    `Placed ${o.created}`,
    "",
    ...lineText,
    "",
    `Subtotal ${formatMoney(o.amount_subtotal, o.currency)}`,
    o.amount_discount ? `Discount -${formatMoney(o.amount_discount, o.currency)}${o.auto_discount ? ` (${o.auto_discount})` : ""}` : "",
    `Shipping ${formatMoney(o.amount_shipping, o.currency)}`,
    o.amount_tax ? `Tax ${formatMoney(o.amount_tax, o.currency)}` : "",
    `Total ${formatMoney(o.amount_total, o.currency)}`,
    "",
    `Ship to: ${o.shipping.name || o.customer.name || ""}`,
    [addr.line1, addr.line2].filter(Boolean).join(", "),
    [addr.city, addr.state, addr.postal_code].filter(Boolean).join(" "),
    addr.country || "",
    "",
    `Buyer email: ${o.customer.email || "(none)"}`,
  ];
  return lines.filter((l, i, arr) => !(l === "" && arr[i - 1] === "")).join("\n");
}
