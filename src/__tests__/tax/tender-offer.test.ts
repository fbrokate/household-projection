import { describe, expect, it } from "vitest";
import { payPartStatedForProjection, tender409aUsable, tenderSplit, type TenderSplitInput } from "../../tax/tender-offer.js";

/** June 2026 as a month index. */
const JUNE_2026 = 2026 * 12 + 5;

const kse10b: TenderSplitInput = {
  proceeds: 120_000,
  shares: 10_000,
  basis: 10_000,
  fmv409aPerShare: 8,
  fmv409aOn: "2026-03-01",
  monthIndex: JUNE_2026,
  column: "YES",
};

describe("tenderSplit — the worked example (409A $8, price $12, basis $1, 10,000 shares)", () => {
  it("YES with a current 409A: pay (12 − 8) × 10,000 = 40,000; the shares realise 80,000", () => {
    expect(tenderSplit(kse10b)).toEqual({ payPart: 40_000, amountRealised: 80_000, value409aPerShare: 8 });
  });

  it("NO: no pay; the whole 120,000 is realised by the shares", () => {
    expect(tenderSplit({ ...kse10b, column: "NO" })).toEqual({ payPart: 0, amountRealised: 120_000, value409aPerShare: null });
  });

  it("the pay part and the amount realised always sum to the price (the cash the line pays)", () => {
    for (const column of ["YES", "NO"] as const) {
      for (const fmv409aOn of ["2026-03-01", null]) {
        const s = tenderSplit({ ...kse10b, column, fmv409aOn });
        expect(s.payPart + s.amountRealised).toBe(120_000);
      }
    }
  });

  it("a 409A above the price: no pay part (max 0), the shares realise the price", () => {
    expect(tenderSplit({ ...kse10b, fmv409aPerShare: 15 })).toEqual({ payPart: 0, amountRealised: 120_000, value409aPerShare: 15 });
  });
});

describe("no current 409A: the YES column is the bound, the whole gain above the basis as pay", () => {
  it("missing 409A: pay = 120,000 − 10,000 = 110,000; the shares realise their basis (gain 0)", () => {
    expect(tenderSplit({ ...kse10b, fmv409aPerShare: null })).toEqual({ payPart: 110_000, amountRealised: 10_000, value409aPerShare: null });
  });

  it("a 409A more than 12 months before the tender month is stale — the bound again", () => {
    expect(tender409aUsable({ ...kse10b, fmv409aOn: "2025-05-31" })).toBe(false);
    expect(tender409aUsable({ ...kse10b, fmv409aOn: "2025-06-30" })).toBe(true);
    expect(tenderSplit({ ...kse10b, fmv409aOn: "2025-05-31" }).payPart).toBe(110_000);
  });

  it("no share count to apply the 409A to: the bound", () => {
    expect(tender409aUsable({ ...kse10b, shares: null })).toBe(false);
    expect(tenderSplit({ ...kse10b, shares: null }).payPart).toBe(110_000);
  });

  it("no basis on file: the whole price is the bound's pay", () => {
    expect(tenderSplit({ ...kse10b, fmv409aPerShare: null, basis: 0 })).toEqual({ payPart: 120_000, amountRealised: 0, value409aPerShare: null });
  });

  it("a YES the 409A cannot split is read as unanswered (the HIGHER pick decides); NO and a usable YES stand", () => {
    expect(payPartStatedForProjection("YES", false)).toBeNull();
    expect(payPartStatedForProjection("YES", true)).toBe("YES");
    expect(payPartStatedForProjection("NO", false)).toBe("NO");
    expect(payPartStatedForProjection("NOT_SURE", true)).toBe("NOT_SURE");
    expect(payPartStatedForProjection(null, true)).toBeNull();
  });
});
