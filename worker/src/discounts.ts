import type { DiscountRule, ResolvedOrder } from "./types";

const usable = (r: DiscountRule, now: Date) =>
  r.active && !!r.stripe_coupon && !r.stripe_coupon.startsWith("REPLACE") && !(r.starts && now < new Date(r.starts)) && !(r.ends && now > new Date(r.ends));

/** Return the first active rule whose conditions the order meets, or null. */
export function automaticDiscount(rules: DiscountRule[], order: ResolvedOrder, now: Date = new Date()): DiscountRule | null {
  for (const rule of rules) {
    if (!usable(rule, now)) continue;
    if (rule.min_qty !== undefined && order.riser_count < rule.min_qty) continue;
    if (rule.min_subtotal_cents !== undefined && order.subtotal_cents < rule.min_subtotal_cents) continue;
    return rule;
  }
  return null;
}

/** What the rule takes off a subtotal, for the on-site summary. Stripe computes the real figure. */
export function discountCents(rule: DiscountRule, subtotal: number): number {
  if (rule.percent_off) return Math.round((subtotal * rule.percent_off) / 100);
  if (rule.amount_off_cents) return Math.min(subtotal, rule.amount_off_cents);
  return 0;
}

/** Rules safe to show buyers: everything except the coupon id. */
export function publicRules(rules: DiscountRule[], now: Date = new Date()) {
  return rules.filter((r) => usable(r, now)).map(({ stripe_coupon, active, starts, ...pub }) => pub);
}
