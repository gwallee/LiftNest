import { describe, it, expect } from "vitest";
import { resolveLine, resolveOrder, unitPrice, maxHeightIndex, shippingCents, CheckoutError } from "../src/riser";
import { automaticDiscount, discountCents, publicRules } from "../src/discounts";
import { toForm, verifyStripeSignature, hmacSha256Hex } from "../src/stripe";
import { pendingRecord } from "../src/checkout";
import cfgJson from "../../site/risers.json";
import type { DiscountRule, RiserConfig } from "../src/types";

const cfg = cfgJson as unknown as RiserConfig;
const good = { type: "standard", base: "b1", height: "h2", width_in: 1.75, depth_in: 1.75, height_in: 2.5, load_lbs: 200, color: "walnut", extras: [], notes: "", qty: 4 };

describe("resolveLine", () => {
  it("prices base + height + type + extras from the config only", () => {
    const l = resolveLine(cfg, good);
    expect(l.unit_cents).toBe(250 + 100);
    expect(l.line_cents).toBe(1400);
    expect(l.title).toBe('Standard riser · 1.75" × 1.75" × 2.50" tall');
    const hd = resolveLine(cfg, { ...good, type: "heavy", extras: ["stability", "woodgrain"] });
    expect(hd.unit_cents).toBe(250 + 100 + 150 + 200 + 300);
    expect(unitPrice(cfg, "heavy", "b1", "h2", ["stability", "woodgrain"])).toBe(hd.unit_cents);
  });

  it("ignores any price the browser sends", () => {
    const l = resolveLine(cfg, { ...good, unit_cents: 1, price_cents: 1 } as any);
    expect(l.unit_cents).toBe(350);
  });

  it("requires exact dimensions to sit inside the chosen ranges", () => {
    expect(() => resolveLine(cfg, { ...good, width_in: 2.5 })).toThrow(/within 1–2"/);
    expect(() => resolveLine(cfg, { ...good, width_in: 1.0, depth_in: 1.0 })).toThrow(/within 1–2"/); // range is (1, 2]
    expect(() => resolveLine(cfg, { ...good, height_in: 3.2 })).toThrow(/Height must be within 2–3"/);
    expect(() => resolveLine(cfg, { ...good, depth_in: 0.25 })).toThrow(/at least 0.5"/);
    // rectangular: longer side sets the range, shorter side can be below it
    expect(resolveLine(cfg, { ...good, width_in: 1.9, depth_in: 0.75 }).base.id).toBe("b1");
    expect(() => resolveLine(cfg, { ...good, width_in: "abc" } as any)).toThrow(/must be a number/);
  });

  it("blocks tall heights on narrow bases", () => {
    expect(maxHeightIndex(cfg, "b0")).toBe(2);
    expect(maxHeightIndex(cfg, "b1")).toBe(4);
    expect(maxHeightIndex(cfg, "b3")).toBe(cfg.height_ranges.length - 1);
    expect(() => resolveLine(cfg, { ...good, base: "b0", width_in: 0.9, depth_in: 0.9, height: "h3", height_in: 3.5 })).toThrow(/wider base/);
    expect(() => resolveLine(cfg, { ...good, height: "h5", height_in: 5.5 })).toThrow(/wider base/);
    expect(resolveLine(cfg, { ...good, base: "b3", width_in: 3.5, depth_in: 3.5, height: "h5", height_in: 5.5 }).unit_cents).toBe(500 + 350);
  });

  it("validates load, color, extras, notes and qty", () => {
    expect(() => resolveLine(cfg, { ...good, load_lbs: 0 })).toThrow(/Total weight/);
    expect(() => resolveLine(cfg, { ...good, load_lbs: 5000 })).toThrow(/Total weight/);
    expect(() => resolveLine(cfg, { ...good, color: "neon" })).toThrow(/Choose a color/);
    expect(() => resolveLine(cfg, { ...good, extras: ["jetpack"] })).toThrow(/Unknown extra/);
    expect(() => resolveLine(cfg, { ...good, qty: 0 })).toThrow(/Quantity/);
    expect(() => resolveLine(cfg, { ...good, qty: 2.5 })).toThrow(/Quantity/);
    expect(() => resolveLine(cfg, { ...good, qty: 99 })).toThrow(/limited to 24/);
    expect(resolveLine(cfg, { ...good, notes: "x".repeat(1000) }).notes.length).toBe(600);
    expect(() => resolveLine(cfg, { ...good, type: "titanium" })).toThrow(CheckoutError);
  });
});

describe("resolveOrder", () => {
  it("sums several sizes and prices shipping per riser", () => {
    const o = resolveOrder(cfg, { items: [good, { ...good, qty: 2, base: "b2", width_in: 2.5, depth_in: 2.5 }] });
    expect(o.riser_count).toBe(6);
    expect(o.subtotal_cents).toBe(4 * 350 + 2 * 450);
    expect(o.shipping_cents).toBe(500 + 6 * 100);
    expect(shippingCents(cfg, 1)).toBe(600);
    const rec = pendingRecord(o);
    expect(rec.lines[1]).toMatchObject({ qty: 2, base_range: '2–3"', color: "Dark walnut" });
  });
  it("rejects empty or oversized orders", () => {
    expect(() => resolveOrder(cfg, { items: [] })).toThrow(/at least one/);
    expect(() => resolveOrder(cfg, {})).toThrow(/at least one/);
    expect(() => resolveOrder(cfg, { items: Array(11).fill(good) })).toThrow(/Up to 10/);
  });
});

describe("discounts", () => {
  const rule: DiscountRule = { id: "launch", label: "20% off", stripe_coupon: "cpn_123", percent_off: 20, min_qty: 2, active: true, banner: true, code_display: "LAUNCH20" };
  const order4 = resolveOrder(cfg, { items: [good] });
  const order1 = resolveOrder(cfg, { items: [{ ...good, qty: 1 }] });

  it("matches on riser count and computes the preview amount", () => {
    expect(automaticDiscount([rule], order4)?.id).toBe("launch");
    expect(automaticDiscount([rule], order1)).toBeNull();
    expect(discountCents(rule, 1400)).toBe(280);
    expect(discountCents({ ...rule, percent_off: undefined, amount_off_cents: 5000 }, 1400)).toBe(1400);
  });
  it("respects active flag, placeholder coupon, and date window", () => {
    expect(automaticDiscount([{ ...rule, active: false }], order4)).toBeNull();
    expect(automaticDiscount([{ ...rule, stripe_coupon: "REPLACE_ME" }], order4)).toBeNull();
    expect(automaticDiscount([{ ...rule, ends: "2020-01-01" }], order4)).toBeNull();
    expect(automaticDiscount([{ ...rule, starts: "2099-01-01" }], order4)).toBeNull();
  });
  it("never exposes the coupon id publicly", () => {
    const pub = publicRules([rule]);
    expect(pub).toHaveLength(1);
    expect(pub[0]).toMatchObject({ id: "launch", percent_off: 20, code_display: "LAUNCH20", banner: true });
    expect(JSON.stringify(pub)).not.toContain("cpn_123");
  });
});

describe("stripe helpers", () => {
  it("encodes nested params the way Stripe expects", () => {
    const f = toForm({ mode: "payment", line_items: [{ quantity: 2, price_data: { unit_amount: 350 } }], metadata: { sku: "x" }, skip: undefined });
    expect(f.get("line_items[0][quantity]")).toBe("2");
    expect(f.get("line_items[0][price_data][unit_amount]")).toBe("350");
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
