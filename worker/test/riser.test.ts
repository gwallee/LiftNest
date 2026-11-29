import { describe, it, expect } from "vitest";
import { resolveLine, resolveOrder, unitPrice, pocketForLeg, shippingCents, CheckoutError } from "../src/riser";
import { automaticDiscount, discountCents, publicRules } from "../src/discounts";
import { toForm, verifyStripeSignature, hmacSha256Hex } from "../src/stripe";
import { pendingRecord } from "../src/checkout";
import cfgJson from "../../site/risers.json";
import type { DiscountRule, RiserConfig } from "../src/types";

const cfg = cfgJson as unknown as RiserConfig;
const good = { pocket: "1.50", lift: 2, finish: "black", notes: "", qty: 1 };

describe("price matrix", () => {
  it("matches the Etsy listing corners", () => {
    expect(unitPrice(cfg, "1.00", 1)).toBe(1199);
    expect(unitPrice(cfg, "1.00", 4)).toBe(1599);
    expect(unitPrice(cfg, "4.00", 1)).toBe(1599);
    expect(unitPrice(cfg, "4.00", 4)).toBe(2479);
    expect(unitPrice(cfg, "2.00", 2)).toBe(1519);
  });
  it("is complete and monotonic", () => {
    for (const p of cfg.pocket_sizes_in) {
      const row = cfg.price_matrix_cents[p];
      expect(row).toHaveLength(cfg.lift_heights_in.length);
      for (let i = 1; i < row.length; i++) expect(row[i]).toBeGreaterThanOrEqual(row[i - 1]);
    }
  });
  it("rejects sizes outside the matrix", () => {
    expect(() => unitPrice(cfg, "9.00", 1)).toThrow(/not available/);
    expect(() => unitPrice(cfg, "1.00", 7)).toThrow(/not available/);
  });
});

describe("pocketForLeg", () => {
  it("adds clearance and rounds up to the next pocket", () => {
    expect(pocketForLeg(cfg, 1.0)).toBe("1.25");
    expect(pocketForLeg(cfg, 1.1)).toBe("1.25");
    expect(pocketForLeg(cfg, 1.125)).toBe("1.25");
    expect(pocketForLeg(cfg, 1.2)).toBe("1.50");
    expect(pocketForLeg(cfg, 3.875)).toBe("4.00");
    expect(pocketForLeg(cfg, 3.95)).toBeNull();
  });
});

describe("resolveLine", () => {
  it("prices from the matrix and builds the Stripe title", () => {
    const l = resolveLine(cfg, good);
    expect(l.unit_cents).toBe(1439);
    expect(l.title).toBe('Custom Furniture Risers · 1.50" pocket · 2" lift');
    expect(l.description).toBe("Matte black · set of 4");
    expect(resolveLine(cfg, { ...good, pocket: 1.5 }).pocket).toBe("1.50");
  });
  it("ignores any price the browser sends", () => {
    expect(resolveLine(cfg, { ...good, unit_cents: 1, price: 1 } as any).unit_cents).toBe(1439);
  });
  it("validates pocket, lift, finish, notes and qty", () => {
    expect(() => resolveLine(cfg, { ...good, pocket: "1.10" })).toThrow(/pocket size/);
    expect(() => resolveLine(cfg, { ...good, lift: 5 })).toThrow(/lift height/);
    expect(() => resolveLine(cfg, { ...good, finish: "neon" })).toThrow(/finish/);
    expect(() => resolveLine(cfg, { ...good, qty: 0 })).toThrow(/Quantity/);
    expect(() => resolveLine(cfg, { ...good, qty: 1.5 })).toThrow(/Quantity/);
    expect(() => resolveLine(cfg, { ...good, qty: 99 })).toThrow(/limited to 12/);
    expect(resolveLine(cfg, { ...good, notes: "x".repeat(900) }).notes.length).toBe(500);
    expect(() => resolveLine(cfg, null)).toThrow(CheckoutError);
  });
});

describe("resolveOrder", () => {
  it("sums several sizes and prices shipping once", () => {
    const o = resolveOrder(cfg, { items: [good, { ...good, pocket: "2.00", lift: 4, qty: 2 }] });
    expect(o.unit_count).toBe(3);
    expect(o.subtotal_cents).toBe(1439 + 2 * 1839);
    expect(o.shipping_cents).toBe(599);
    expect(shippingCents(cfg, 1)).toBe(599);
    expect(pendingRecord(o).lines[1]).toMatchObject({ qty: 2, pocket_in: "2.00", lift_in: 4, finish: "Matte black" });
  });
  it("rejects empty or oversized orders", () => {
    expect(() => resolveOrder(cfg, { items: [] })).toThrow(/at least one/);
    expect(() => resolveOrder(cfg, {})).toThrow(/at least one/);
    expect(() => resolveOrder(cfg, { items: Array(9).fill(good) })).toThrow(/Up to 8/);
  });
});

describe("discounts", () => {
  const rule: DiscountRule = { id: "sale20", label: "20% off", stripe_coupon: "cpn_123", percent_off: 20, min_qty: 2, active: true, banner: true, code_display: "SAVE20" };
  const order2 = resolveOrder(cfg, { items: [{ ...good, qty: 2 }] });
  const order1 = resolveOrder(cfg, { items: [good] });
  it("matches on set count and computes the preview amount", () => {
    expect(automaticDiscount([rule], order2)?.id).toBe("sale20");
    expect(automaticDiscount([rule], order1)).toBeNull();
    expect(discountCents(rule, 2878)).toBe(576);
    expect(discountCents({ ...rule, percent_off: undefined, amount_off_cents: 5000 }, 1400)).toBe(1400);
  });
  it("respects active flag, placeholder coupon, and date window", () => {
    expect(automaticDiscount([{ ...rule, active: false }], order2)).toBeNull();
    expect(automaticDiscount([{ ...rule, stripe_coupon: "REPLACE_ME" }], order2)).toBeNull();
    expect(automaticDiscount([{ ...rule, ends: "2020-01-01" }], order2)).toBeNull();
    expect(automaticDiscount([{ ...rule, starts: "2099-01-01" }], order2)).toBeNull();
  });
  it("never exposes the coupon id publicly", () => {
    const pub = publicRules([rule]);
    expect(pub[0]).toMatchObject({ id: "sale20", percent_off: 20, code_display: "SAVE20", banner: true });
    expect(JSON.stringify(pub)).not.toContain("cpn_123");
  });
});

describe("stripe helpers", () => {
  it("encodes nested params the way Stripe expects", () => {
    const f = toForm({ mode: "payment", line_items: [{ quantity: 2, price_data: { unit_amount: 350 } }], metadata: { sku: "x" }, skip: undefined });
    expect(f.get("line_items[0][quantity]")).toBe("2");
    expect(f.get("line_items[0][price_data][unit_amount]")).toBe("350");
    expect(f.has("skip")).toBe(false);
  });
  it("verifies a correctly signed webhook and rejects a tampered one", async () => {
    const secret = "whsec_test";
    const body = '{"id":"evt_1","type":"checkout.session.completed"}';
    const t = Math.floor(Date.now() / 1000);
    const sig = await hmacSha256Hex(secret, `${t}.${body}`);
    expect(await verifyStripeSignature(body, `t=${t},v1=${sig}`, secret)).toBe(true);
    expect(await verifyStripeSignature(body + " ", `t=${t},v1=${sig}`, secret)).toBe(false);
    expect(await verifyStripeSignature(body, `t=${t},v1=${sig}`, "other")).toBe(false);
    expect(await verifyStripeSignature(body, `t=${t - 1000},v1=${sig}`, secret)).toBe(false);
  });
});
