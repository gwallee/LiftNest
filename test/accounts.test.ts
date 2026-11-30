import { describe, it, expect } from "vitest";
import { hashPassword, verifyPassword, sanitizeCart, validEmail, normEmail } from "../src/accounts";
import cfgJson from "../site/risers.json";
import type { RiserConfig } from "../src/types";

const cfg = cfgJson as unknown as RiserConfig;

describe("passwords", () => {
  it("hashes with a random salt and verifies", async () => {
    const a = await hashPassword("correct horse");
    const b = await hashPassword("correct horse");
    expect(a.hash).not.toBe(b.hash);
    expect(await verifyPassword("correct horse", a)).toBe(true);
    expect(await verifyPassword("correct horsE", a)).toBe(false);
    expect(await verifyPassword("", a)).toBe(false);
  });
});

describe("emails", () => {
  it("normalizes and validates", () => {
    expect(normEmail("  Pat@Example.COM ")).toBe("pat@example.com");
    expect(validEmail("pat@example.com")).toBe(true);
    expect(validEmail("pat@")).toBe(false);
    expect(validEmail("nope")).toBe(false);
  });
});

describe("sanitizeCart", () => {
  it("keeps only lines that exist in the config", () => {
    const cart = sanitizeCart(cfg, [
      { pocket: "2.00", lift: 3, finish: "black", notes: "x", qty: 2 },
      { pocket: "9.00", lift: 3, finish: "black", qty: 1 },
      { pocket: "2.00", lift: 7, finish: "black", qty: 1 },
      { pocket: "2.00", lift: 1, finish: "neon", qty: 1 },
      { pocket: "2.00", lift: 1, finish: "black", qty: 0 },
      { pocket: "2.00", lift: 1, finish: "black", qty: 999 },
      { pocket: "1.25", lift: 1, finish: "oak", qty: 1, unit_cents: 1 },
      "garbage",
    ]);
    expect(cart).toEqual([
      { pocket: "2.00", lift: 3, finish: "black", notes: "x", qty: 2 },
      { pocket: "1.25", lift: 1, finish: "oak", notes: "", qty: 1 },
    ]);
    expect(sanitizeCart(cfg, null)).toEqual([]);
    expect(sanitizeCart(cfg, Array(50).fill({ pocket: "2.00", lift: 1, finish: "black", qty: 1 })).length).toBe(cfg.product.max_lines);
  });
});
