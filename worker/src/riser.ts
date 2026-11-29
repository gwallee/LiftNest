import type { LineRequest, ResolvedLine, ResolvedOrder, RiserConfig } from "./types";

export class CheckoutError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The tallest height range allowed for a base range (narrow bases get tip-prone when tall). */
export function maxHeightIndex(cfg: RiserConfig, baseId: string): number {
  const capId = cfg.max_height_by_base[baseId];
  if (!capId) return cfg.height_ranges.length - 1;
  const i = cfg.height_ranges.findIndex((h) => h.id === capId);
  return i === -1 ? cfg.height_ranges.length - 1 : i;
}

export function unitPrice(cfg: RiserConfig, typeId: string, baseId: string, heightId: string, extraIds: string[] = []): number {
  const t = cfg.types.find((x) => x.id === typeId);
  const b = cfg.base_ranges.find((x) => x.id === baseId);
  const h = cfg.height_ranges.find((x) => x.id === heightId);
  if (!t || !b || !h) throw new CheckoutError("Unknown riser option");
  const extras = extraIds.map((id) => cfg.extras.find((e) => e.id === id)?.price_cents ?? 0).reduce((a, c) => a + c, 0);
  return b.price_cents + h.price_cents + t.price_delta_cents + extras;
}

function num(v: unknown, what: string): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? parseFloat(v) : NaN;
  if (!Number.isFinite(n)) throw new CheckoutError(`${what} must be a number`);
  return n;
}

/** Validate one configured size against the config and price it. Prices never come from the browser. */
export function resolveLine(cfg: RiserConfig, raw: unknown): ResolvedLine {
  if (!raw || typeof raw !== "object") throw new CheckoutError("Bad line item");
  const r = raw as Partial<LineRequest>;

  const type = cfg.types.find((t) => t.id === r.type);
  if (!type) throw new CheckoutError("Choose a riser type");
  const base = cfg.base_ranges.find((b) => b.id === r.base);
  if (!base) throw new CheckoutError("Choose a base size");
  const hIndex = cfg.height_ranges.findIndex((h) => h.id === r.height);
  if (hIndex === -1) throw new CheckoutError("Choose a height");
  if (hIndex > maxHeightIndex(cfg, base.id)) throw new CheckoutError(`Heights above ${cfg.height_ranges[maxHeightIndex(cfg, base.id)].max_in}" need a wider base than ${base.label}`);
  const height = cfg.height_ranges[hIndex];

  const width = round2(num(r.width_in, "Base width"));
  const depth = round2(num(r.depth_in, "Base depth"));
  const tall = round2(num(r.height_in, "Height"));
  const longSide = Math.max(width, depth);
  const shortSide = Math.min(width, depth);
  if (longSide <= base.min_in || longSide > base.max_in) throw new CheckoutError(`Base width or depth must be within ${base.label} (longer side)`);
  if (shortSide < cfg.min_short_side_in) throw new CheckoutError(`Base sides must be at least ${cfg.min_short_side_in}"`);
  if (tall <= height.min_in || tall > height.max_in) throw new CheckoutError(`Height must be within ${height.label}`);

  const load = Math.round(num(r.load_lbs, "Total weight"));
  if (load < 1 || load > cfg.max_load_lbs) throw new CheckoutError(`Total weight must be between 1 and ${cfg.max_load_lbs} lbs`);

  const color = cfg.color_groups.flatMap((g) => g.colors).find((c) => c.id === r.color);
  if (!color) throw new CheckoutError("Choose a color");

  const extraIds = Array.isArray(r.extras) ? r.extras : [];
  const extras = extraIds.map((id) => {
    const e = cfg.extras.find((x) => x.id === id);
    if (!e) throw new CheckoutError(`Unknown extra "${id}"`);
    return e;
  });

  let notes = typeof r.notes === "string" ? r.notes.trim() : "";
  if (notes.length > cfg.notes_max_chars) notes = notes.slice(0, cfg.notes_max_chars);

  const qty = Number(r.qty);
  if (!Number.isInteger(qty) || qty < 1) throw new CheckoutError("Quantity must be a whole number of 1 or more");
  if (qty > cfg.max_qty_per_line) throw new CheckoutError(`Quantity is limited to ${cfg.max_qty_per_line} per size`);

  const unit = unitPrice(cfg, type.id, base.id, height.id, extras.map((e) => e.id));
  if (unit < 50) throw new CheckoutError("Configured price is below the processor minimum", 500);

  const title = `${type.name} riser · ${width.toFixed(2)}" × ${depth.toFixed(2)}" × ${tall.toFixed(2)}" tall`;
  const description = [`${color.name}`, `holds ${load} lbs total`, ...extras.map((e) => e.name)].join(" · ");

  return { type, base, height, width_in: width, depth_in: depth, height_in: tall, load_lbs: load, color, extras, notes, qty, unit_cents: unit, line_cents: unit * qty, title, description };
}

export function shippingCents(cfg: RiserConfig, riserCount: number): number {
  return cfg.shipping.base_cents + cfg.shipping.per_riser_cents * riserCount;
}

export function resolveOrder(cfg: RiserConfig, raw: unknown): ResolvedOrder {
  const items = raw && typeof raw === "object" && Array.isArray((raw as any).items) ? ((raw as any).items as unknown[]) : null;
  if (!items || items.length === 0) throw new CheckoutError("Add at least one riser");
  if (items.length > cfg.max_lines) throw new CheckoutError(`Up to ${cfg.max_lines} sizes per order`);
  const lines = items.map((i) => resolveLine(cfg, i));
  const riser_count = lines.reduce((a, l) => a + l.qty, 0);
  const subtotal_cents = lines.reduce((a, l) => a + l.line_cents, 0);
  return { lines, riser_count, subtotal_cents, shipping_cents: shippingCents(cfg, riser_count) };
}

export function formatMoney(cents: number, currency = "USD"): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
}
