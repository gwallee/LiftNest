import { describe, it, expect } from "vitest";
import { resolveLine, CheckoutError } from "../src/pricing";
import { automaticDiscount, publicRules } from "../src/discounts";
import { toForm, verifyStripeSignature, hmacSha256Hex } from "../src/stripe";
import catalogJson from "../../site/products.json";
import type { Catalog, DiscountRule } from "../src/types";

const catalog = catalogJson as unknown as Catalog;
const risers = { sku: "risers-custom", qty: 2, options: { lift: "3 in", finish: "Matte black" } };

describe("resolveLine", () => {
  it("prices a valid configuration from the catalog", () => {
    const line = resolveLine(catalog, { ...risers, notes: "  round legs " });
    expect(line.unit_cents).toBe(1199);
    expect(line.subtotal_cents).toBe(2398);
    expect(line.summary).toBe("Lift height: 3 in · Finish: Matte black");
    expect(line.notes).toBe("round legs");
  });

  it("applies option price deltas", () => {
    const c = structuredClone(catalog);
    c.products[0].options[0].values[3].price_delta_cents = 250;
    const line = resolveLine(c, { ...risers, options: { ...risers.options, lift: "4 in" } });
    expect(line.unit_cents).toBe(1449);
  });

  it("rejects unknown sku, bad qty, missing or invalid options", () => {
    expect(() => resolveLine(catalog, { ...risers, sku: "nope" })).toThrow(CheckoutError);
    expect(() => resolveLine(catalog, { ...risers, qty: 0 })).toThrow(/Quantity/);
    expect(() => resolveLine(catalog, { ...risers, qty: 1.5 })).toThrow(/Quantity/);
    expect(() => resolveLine(catalog, { ...risers, qty: 999 })).toThrow(/limited to 20/);
    expect(() => resolveLine(catalog, { ...risers, options: { lift: "3 in" } })).toThrow(/choose a finish/);
    expect(() => resolveLine(catalog, { ...risers, options: { ...risers.options, lift: "9 in" } })).toThrow(/not a valid/);
    expect(() => resolveLine(catalog, { ...risers, options: { ...risers.options, color: "red" } })).toThrow(/Unknown option/);
  });

  it("ignores any price the browser sends", () => {
    const line = resolveLine(catalog, { ...risers, price_cents: 1, unit_cents: 1 } as any);
    expect(line.unit_cents).toBe(1199);
  });

  it("enforces stock for stocked items", () => {
    expect(() => resolveLine(catalog, { sku: "axolotl-fidget", qty: 11, options: { colors: "Blue-green + red-pink" } })).toThrow(/limited to 10/);
    const c = structuredClone(catalog);
    c.products[1].quantity = 0;
    expect(() => resolveLine(c, { sku: "axolotl-fidget", qty: 1, options: { colors: "Blue-green + red-pink" } })).toThrow(/Sold out/);
  });
});

describe("automaticDiscount", () => {
  const rule: DiscountRule = { id: "bulk-2", label: "10% off 2+", stripe_coupon: "cpn_123", skus: ["risers-custom"], min_qty: 2, active: true };
  const line2 = resolveLine(catalog, risers);
  const line1 = resolveLine(catalog, { ...risers, qty: 1 });

  it("matches when qty and sku fit", () => {
    expect(automaticDiscount([rule], line2)?.id).toBe("bulk-2");
    expect(automaticDiscount([rule], line1)).toBeNull();
  });
  it("respects active flag, placeholder coupon, and date window", () => {
    expect(automaticDiscount([{ ...rule, active: false }], line2)).toBeNull();
    expect(automaticDiscount([{ ...rule, stripe_coupon: "REPLACE_ME" }], line2)).toBeNull();
    expect(automaticDiscount([{ ...rule, ends: "2020-01-01" }], line2)).toBeNull();
    expect(automaticDiscount([{ ...rule, starts: "2099-01-01" }], line2)).toBeNull();
    expect(automaticDiscount([{ ...rule, starts: "2020-01-01", ends: "2099-01-01" }], line2)?.id).toBe("bulk-2");
  });
  it("never exposes the coupon id publicly", () => {
    const pub = publicRules([rule]);
    expect(pub).toHaveLength(1);
    expect(JSON.stringify(pub)).not.toContain("cpn_123");
  });
});

describe("stripe helpers", () => {
  it("encodes nested params the way Stripe expects", () => {
    const f = toForm({ mode: "payment", line_items: [{ quantity: 2, price_data: { unit_amount: 1199 } }], metadata: { sku: "x" }, skip: undefined });
    expect(f.get("line_items[0][quantity]")).toBe("2");
    expect(f.get("line_items[0][price_data][unit_amount]")).toBe("1199");
    expect(f.get("metadata[sku]")).toBe("x");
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
    expect(await verifyStripeSignature(body, null, secret)).toBe(false);
  });
});
