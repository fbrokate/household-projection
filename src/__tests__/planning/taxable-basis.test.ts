import { describe, it, expect } from "vitest";
import {
  resolveTaxableBasis,
  type BasisAccount,
} from "../../planning/taxable-basis.js";

const RIO_BROKERAGE: BasisAccount = {
  label: "Alex Brokerage",
  balance: 64_548.64,
  holdings: [
    { value: 19_348.55, costBasis: 14_200, isCash: false },
    { value: 14_430.0, costBasis: 14_800, isCash: false }, // BND — at a LOSS
    { value: 10_558.8, costBasis: 9_200, isCash: false },
    { value: 16_608.0, costBasis: 12_800, isCash: false },
    { value: 52_490.0, costBasis: 45_200, isCash: false },
    { value: 20_937.0, costBasis: 18_500, isCash: false },
    { value: 7_628.65, costBasis: null, isCash: true },
  ],
};

// Hand-computed OUTSIDE the module, per the recompute-known-answers rule:
//   holdings value  = 19348.55 + 14430 + 10558.80 + 16608 + 52490 + 20937 + 7628.65
//                   = 142,001.00
//   known basis     = 14200 + 14800 + 9200 + 12800 + 45200 + 18500 (reported)
//                   + 7628.65 (cash, basis = value)
//                   = 122,328.65
//   ratio           = 122328.65 / 142001 = 0.861463299554228…
const RIO_RATIO = 122_328.65 / 142_001;

describe("resolveTaxableBasis — case 1: full holdings coverage", () => {
  it("measures Σ basis / Σ value, counting cash at basis = value", () => {
    const basis = resolveTaxableBasis([RIO_BROKERAGE]);
    expect(basis.ratio).toBeCloseTo(RIO_RATIO, 10);
    expect(basis.ratio).toBeCloseTo(0.861463, 6);
    expect(basis.source).toBe("HOLDINGS");
    expect(basis.coverage).toBe(1);
  });

  it("is a RATIO, not dollars — the 2.2× balance/holdings seam", () => {
    const basis = resolveTaxableBasis([RIO_BROKERAGE]);
    // What a dollars-based implementation would have produced: $122,328.65 of basis against a
    // $64,548.64 pool.
    const dollarsAcrossTheSeam = 122_328.65 / 64_548.64;
    expect(dollarsAcrossTheSeam).toBeGreaterThan(1.8); // ← the trap, stated
    expect(basis.ratio).toBeLessThan(1); // ← and not fallen into
    expect(basis.ratio).not.toBeCloseTo(dollarsAcrossTheSeam, 2);
  });

  it("does not assume gains are positive — one position is under water", () => {
    // BND: $14,430 of value against $14,800 paid. A module that clamped each position's basis
    // at its value would report a ratio of 0.858, not 0.861.
    const clampedPerPosition =
      (14_200 + 14_430 + 9_200 + 12_800 + 45_200 + 18_500 + 7_628.65) / 142_001;
    expect(clampedPerPosition).toBeLessThan(RIO_RATIO);
    expect(resolveTaxableBasis([RIO_BROKERAGE]).ratio).toBeCloseTo(RIO_RATIO, 10);
  });
});

describe("resolveTaxableBasis — case 2: partial coverage", () => {
  // `tight-budget`'s Home Brokerage and `retired`'s Okonkwo Brokerage are both this shape: a
  // cash sweep whose basis is a fact, and equity/bond positions the institution never reported
  // a basis for.
  const CHEN: BasisAccount = {
    label: "Home Brokerage",
    balance: 21_800,
    holdings: [
      { value: 6_000, costBasis: null, isCash: false },
      { value: 15_000, costBasis: null, isCash: false },
      { value: 800, costBasis: null, isCash: true },
    ],
  };

  it("enters the uncovered value at 1.0 and flags the pool PARTIAL", () => {
    const basis = resolveTaxableBasis([CHEN]);
    // 800 (cash, known) + 21,000 (uncovered, at 1.0) = 21,800 over 21,800.
    expect(basis.ratio).toBe(1);
    expect(basis.source).toBe("PARTIAL");
    expect(basis.coverage).toBeCloseTo(800 / 21_800, 12);
  });

  it("blends a covered account with an uncovered one BY BALANCE", () => {
    const covered: BasisAccount = {
      label: "Covered",
      balance: 100_000,
      holdings: [{ value: 50_000, costBasis: 25_000, isCash: false }],
    };
    const uncovered: BasisAccount = {
      label: "Uncovered",
      balance: 100_000,
      holdings: [{ value: 900_000, costBasis: null, isCash: false }],
    };
    // Covered account: ratio 0.5 on a $100K balance → $50,000 of basis.
    // Uncovered account: ratio 1.0 on a $100K balance → $100,000 of basis.
    // Total 150,000 / 200,000 = 0.75. Note the $900K of holdings value never
    // enters the arithmetic — only the balance does.
    const basis = resolveTaxableBasis([covered, uncovered]);
    expect(basis.ratio).toBeCloseTo(0.75, 12);
    expect(basis.coverage).toBeCloseTo(0.5, 12);
    expect(basis.source).toBe("PARTIAL");
  });

  it("does not lend one account's ratio to a sibling with no holdings on file", () => {
    const withHoldings: BasisAccount = {
      label: "Brokerage",
      balance: 100_000,
      holdings: [{ value: 100_000, costBasis: 20_000, isCash: false }],
    };
    const noHoldings: BasisAccount = {
      label: "Crypto",
      balance: 100_000,
      holdings: [],
    };
    // 20,000 + 100,000 over 200,000 — NOT 0.2 applied to the whole pool.
    const basis = resolveTaxableBasis([withHoldings, noHoldings]);
    expect(basis.ratio).toBeCloseTo(0.6, 12);
    expect(basis.coverage).toBeCloseTo(0.5, 12);
  });
});

describe("resolveTaxableBasis — case 3: no coverage refuses to guess", () => {
  it("returns 1.0 and ASSUMED for a pool with no positions on file", () => {
    // `thin`'s Nakamura Brokerage: a $46,000 balance and zero Holding rows.
    const basis = resolveTaxableBasis([
      { label: "Nakamura Brokerage", balance: 46_000, holdings: [] },
    ]);
    expect(basis.ratio).toBe(1);
    expect(basis.source).toBe("ASSUMED");
    expect(basis.coverage).toBe(0);
  });

  it("returns 1.0 and ASSUMED for positions with no reported basis and no cash", () => {
    const basis = resolveTaxableBasis([
      {
        label: "Brokerage",
        balance: 31_000,
        holdings: [
          { value: 14_000, costBasis: null, isCash: false },
          { value: 17_000, costBasis: null, isCash: false },
        ],
      },
    ]);
    expect(basis.ratio).toBe(1);
    expect(basis.source).toBe("ASSUMED");
  });

  it("refuses at 1.0, NEVER at zero", () => {
    // Zero basis would charge tax on money the household may already have paid tax on — it
    // bills them for OUR data gap. 1.0 is the only value that is a refusal rather than a
    // guess.
    const basis = resolveTaxableBasis([
      { label: "Brokerage", balance: 500_000, holdings: [] },
    ]);
    expect(basis.ratio).not.toBe(0);
    expect(basis.ratio).toBe(1);
  });

  // Moved by design: an empty pool is NO_POOL,
  // never ASSUMED — there is no basis to know, so Projections never says *we don't know what
  // you paid for what you hold*.
  it("returns 1.0 / NO_POOL for a household with no taxable pool at all", () => {
    // `underwater` — no investable account of any kind.
    expect(resolveTaxableBasis([])).toEqual({
      ratio: 1,
      source: "NO_POOL",
      coverage: 0,
    });
  });
});

describe("resolveTaxableBasis — degenerate rows", () => {
  it("ignores an account with a zero or negative balance", () => {
    const basis = resolveTaxableBasis([
      { label: "Closed", balance: 0, holdings: [{ value: 10, costBasis: 1, isCash: false }] },
      { label: "Live", balance: 1_000, holdings: [{ value: 1_000, costBasis: 400, isCash: false }] },
    ]);
    expect(basis.ratio).toBeCloseTo(0.4, 12);
  });

  it("ignores a position priced at zero rather than counting it as free basis", () => {
    const basis = resolveTaxableBasis([
      {
        label: "Brokerage",
        balance: 1_000,
        holdings: [
          { value: 1_000, costBasis: 400, isCash: false },
          { value: 0, costBasis: 900, isCash: false },
        ],
      },
    ]);
    expect(basis.ratio).toBeCloseTo(0.4, 12);
  });

  it("clamps a negative reported basis at zero", () => {
    const basis = resolveTaxableBasis([
      {
        label: "Brokerage",
        balance: 1_000,
        holdings: [{ value: 1_000, costBasis: -5_000, isCash: false }],
      },
    ]);
    expect(basis.ratio).toBe(0);
    expect(basis.source).toBe("HOLDINGS");
  });

  it("lets the ratio exceed 1 when the whole account is under water", () => {
    // An honest embedded LOSS. Clamping it here would silently manufacture a gain the moment
    // the pool recovered.
    const basis = resolveTaxableBasis([
      {
        label: "Brokerage",
        balance: 10_000,
        holdings: [{ value: 10_000, costBasis: 15_000, isCash: false }],
      },
    ]);
    expect(basis.ratio).toBeCloseTo(1.5, 12);
  });
});
