import type { Catalog, CheckoutRequest, ResolvedLine } from "./types";

export class CheckoutError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const MAX_NOTES = 500;

/**
 * Validate a checkout request against the catalog and compute the unit price.
 * Prices come only from the catalog; anything the browser sends about money is ignored.
 */
export function resolveLine(catalog: Catalog, req: unknown): ResolvedLine {
  if (!req || typeof req !== "object") throw new CheckoutError("Bad request body");
  const body = req as Partial<CheckoutRequest>;

  if (typeof body.sku !== "string") throw new CheckoutError("Missing sku");
  const product = catalog.products.find((p) => p.sku === body.sku);
  if (!product || !product.active) throw new CheckoutError("Unknown product", 404);

  const qty = Number(body.qty);
  const maxQty = product.max_qty ?? 20;
  if (!Number.isInteger(qty) || qty < 1) throw new CheckoutError("Quantity must be a whole number of 1 or more");
  if (qty > maxQty) throw new CheckoutError(`Quantity is limited to ${maxQty} per order`);
  if (product.quantity !== null && product.quantity !== undefined && qty > product.quantity) {
    throw new CheckoutError(product.quantity === 0 ? "Sold out" : `Only ${product.quantity} left in stock`);
  }

  const options = body.options && typeof body.options === "object" ? (body.options as Record<string, unknown>) : {};
  const chosen: ResolvedLine["chosen"] = [];
  let unit = product.price_cents;

  for (const opt of product.options ?? []) {
    const picked = options[opt.key];
    if (typeof picked !== "string") throw new CheckoutError(`Please choose a ${opt.name.toLowerCase()}`);
    const value = opt.values.find((v) => v.label === picked);
    if (!value) throw new CheckoutError(`"${picked}" is not a valid ${opt.name.toLowerCase()}`);
    unit += value.price_delta_cents ?? 0;
    chosen.push({ key: opt.key, name: opt.name, label: value.label });
  }
  for (const key of Object.keys(options)) {
    if (!(product.options ?? []).some((o) => o.key === key)) throw new CheckoutError(`Unknown option "${key}"`);
  }

  if (unit < 50) throw new CheckoutError("Configured price is below the processor minimum", 500);

  let notes = typeof body.notes === "string" ? body.notes.trim() : "";
  if (notes.length > MAX_NOTES) notes = notes.slice(0, MAX_NOTES);

  const summary = chosen.map((c) => `${c.name}: ${c.label}`).join(" · ");
  return { product, qty, unit_cents: unit, subtotal_cents: unit * qty, chosen, summary, notes };
}

export function formatMoney(cents: number, currency = "USD"): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
}
