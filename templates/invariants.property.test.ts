import { describe, expect, it } from "vitest";

/** PRNG determinístico (Mulberry32) para property-based testing reproduzível sem dependências extras. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, min: number, max: number): number {
  return Math.floor(rng() * (max - min + 1)) + min;
}

describe("Invariantes de domínio (property-based)", () => {
  it("exemplo: operação determinística preserva invariante em 200 casos", () => {
    const rng = mulberry32(42);
    for (let i = 0; i < 200; i++) {
      const a = randInt(rng, -100_000, 100_000);
      const b = randInt(rng, -100_000, 100_000);
      expect(a + b).toBe(b + a);
    }
  });
});
