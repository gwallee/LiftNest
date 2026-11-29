import type { DiscountRule, ResolvedLine } from "./types";

/** Return the first active rule whose conditions the line meets, or null. */
export function automaticDiscount(rules: DiscountRule[], line: ResolvedLine, now: Date = new Date()): DiscountRule | null {
  for (const rule of rules) {
    if (!rule.active) continue;
    if (!rule.stripe_coupon || rule.stripe_coupon.startsWith("REPLACE")) continue;
    if (rule.starts && now < new Date(rule.starts)) continue;
    if (rule.ends && now > new Date(rule.ends)) continue;
    if (rule.skus && rule.skus.length > 0 && !rule.skus.includes(line.product.sku)) continue;
    if (rule.min_qty !== undefined && line.qty < rule.min_qty) continue;
    if (rule.min_subtotal_cents !== undefined && line.subtotal_cents < rule.min_subtotal_cents) continue;
    return rule;
  }
  return null;
}

/** Rules safe to show buyers: everything except the coupon id. */
export function publicRules(rules: DiscountRule[], now: Date = new Date()) {
  return rules
    .filter((r) => r.active && !r.stripe_coupon.startsWith("REPLACE"))
    .filter((r) => !(r.starts && now < new Date(r.starts)) && !(r.ends && now > new Date(r.ends)))
    .map(({ id, label, skus, min_qty, min_subtotal_cents, ends }) => ({ id, label, skus, min_qty, min_subtotal_cents, ends }));
}
