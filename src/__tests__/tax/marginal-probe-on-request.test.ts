import { describe, it, expect, vi, beforeEach } from "vitest";

const reads = vi.hoisted(() => ({ ny: 0, nyc: 0, taxCalls: 0 }));

vi.mock("../../tax/tax-data.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../tax/tax-data.js")>();
  const counting = <T extends object>(table: T, key: string, bump: () => void): T =>
    new Proxy(table, {
      get(target, prop, receiver) {
        if (prop === key) bump();
        return Reflect.get(target, prop, receiver);
      },
    });
  return {
    ...real,
    STATE_TAX_RULES: counting(real.STATE_TAX_RULES, "NY", () => reads.ny++),
    CITY_TAX_RULES: counting(real.CITY_TAX_RULES, "NYC", () => reads.nyc++),
  };
});

vi.mock("../../tax/tax-engine.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../tax/tax-engine.js")>();
  return {
    ...real,
    computeAnnualTax: (...args: Parameters<typeof real.computeAnnualTax>) => {
      reads.taxCalls++;
      return real.computeAnnualTax(...args);
    },
  };
});
import { computeAnnualTax, emptyTaxableIncome } from "../../tax/tax-engine.js";

beforeEach(() => {
  reads.ny = 0;
  reads.nyc = 0;
  reads.taxCalls = 0;
});

describe("the worked example — the marginal probe runs only on request", () => {
  it("unasked, the rate is null (not measured — never zero) and no probe walk runs", () => {
    const t = computeAnnualTax({ ...emptyTaxableIncome(), w2Wages: 100_000 }, "MARRIED_FILING_JOINTLY", "NY", 2026, undefined, "NYC");
    expect(t.marginalSubnationalRate).toBeNull();
    expect(reads.nyc).toBe(1);
    expect(reads.ny).toBe(2);
  });

  it("asked, the probe runs once more each way and the rest of the result is identical", () => {
    const income = { ...emptyTaxableIncome(), w2Wages: 100_000 };
    const plain = computeAnnualTax(income, "MARRIED_FILING_JOINTLY", "NY", 2026, undefined, "NYC");
    reads.ny = 0;
    reads.nyc = 0;
    const asked = computeAnnualTax(income, "MARRIED_FILING_JOINTLY", "NY", 2026, undefined, "NYC", {
      marginalSubnational: true,
    });
    expect(reads.nyc).toBe(2);
    expect(reads.ny).toBe(4);

    expect(asked.marginalSubnationalRate).toBeCloseTo(0.054 + 0.03819, 10);
    expect({ ...asked, marginalSubnationalRate: null }).toEqual(plain);
  });
});
