import type { ResolvedLine, ResolvedOrder, RiserConfig } from "./types";

export class CheckoutError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Price of one unit (a set) for a pocket size and lift height, straight from the matrix. */
export function unitPrice(cfg: RiserConfig, pocket: string, lift: number): number {
  const row = cfg.price_matrix_cents[pocket];
  const col = cfg.lift_heights_in.indexOf(lift);
  if (!row || col === -1 || typeof row[col] !== "number") throw new CheckoutError("That size is not available");
  return row[col];
}

/** Smallest pocket size that fits a measured leg plus clearance, or null if the leg is too big. */
export function pocketForLeg(cfg: RiserConfig, legIn: number): string | null {
  const need = legIn + cfg.fit.clearance_in;
  for (const p of cfg.pocket_sizes_in) if (parseFloat(p) >= need - 1e-9) return p;
  return null;
}

/** Validate one configured size against the config and price it. Prices never come from the browser. */
export function resolveLine(cfg: RiserConfig, raw: unknown): ResolvedLine {
  if (!raw || typeof raw !== "object") throw new CheckoutError("Bad line item");
  const r = raw as Record<string, unknown>;

  const pocket = typeof r.pocket === "string" ? r.pocket : typeof r.pocket === "number" ? r.pocket.toFixed(2) : "";
  if (!cfg.pocket_sizes_in.includes(pocket)) throw new CheckoutError("Choose a pocket size");
  const lift = Number(r.lift);
  if (!cfg.lift_heights_in.includes(lift)) throw new CheckoutError("Choose a lift height");
  const finish = cfg.finishes.find((f) => f.id === r.finish);
  if (!finish) throw new CheckoutError("Choose a finish");

  let notes = typeof r.notes === "string" ? r.notes.trim() : "";
  if (notes.length > cfg.product.notes_max_chars) notes = notes.slice(0, cfg.product.notes_max_chars);

  const qty = Number(r.qty);
  if (!Number.isInteger(qty) || qty < 1) throw new CheckoutError("Quantity must be a whole number of 1 or more");
  if (qty > cfg.product.max_qty_per_line) throw new CheckoutError(`Quantity is limited to ${cfg.product.max_qty_per_line} per size`);

  const unit = unitPrice(cfg, pocket, lift);
  if (unit < 50) throw new CheckoutError("Configured price is below the processor minimum", 500);

  const title = `${cfg.product.name} · ${pocket}" pocket · ${lift}" lift`;
  const description = `${finish.name} · ${cfg.product.sold_as.label}`;
  return { pocket, lift, finish, notes, qty, unit_cents: unit, line_cents: unit * qty, title, description };
}

export function shippingCents(cfg: RiserConfig, unitCount: number): number {
  return cfg.shipping.base_cents + cfg.shipping.per_unit_cents * unitCount;
}

export function resolveOrder(cfg: RiserConfig, raw: unknown): ResolvedOrder {
  const items = raw && typeof raw === "object" && Array.isArray((raw as any).items) ? ((raw as any).items as unknown[]) : null;
  if (!items || items.length === 0) throw new CheckoutError("Add at least one size to your order");
  if (items.length > cfg.product.max_lines) throw new CheckoutError(`Up to ${cfg.product.max_lines} sizes per order`);
  const lines = items.map((i) => resolveLine(cfg, i));
  const unit_count = lines.reduce((a, l) => a + l.qty, 0);
  const subtotal_cents = lines.reduce((a, l) => a + l.line_cents, 0);
  return { lines, unit_count, subtotal_cents, shipping_cents: shippingCents(cfg, unit_count) };
}

export function formatMoney(cents: number, currency = "USD"): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
}
