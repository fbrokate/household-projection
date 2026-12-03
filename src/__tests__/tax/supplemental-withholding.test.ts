import { describe, expect, it } from "vitest";
import { SUPPLEMENTAL_WITHHOLDING_BY_YEAR, payrollWithholding, sumPayWithholding, withholdingOnPayLines, creditedWithholding, flatRateAnswerOf, payWithholdingGap, supplementalFlatRate, supplementalWithholding, supplementalWithholdingRules, withholdingByPayment } from "../../tax/supplemental-withholding.js";

describe("the dated table", () => {
  it("every row names its authority and the day it was verified", () => {
    for (const row of SUPPLEMENTAL_WITHHOLDING_BY_YEAR) {
      expect(row.authority).toMatch(/31\.3402\(g\)-1/);
      expect(row.verifiedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
  it("22% / 37% above $1,000,000 from 2018, held for every later year; nothing before", () => {
    expect(supplementalWithholdingRules(2026)).toMatchObject({ flatRate: 0.22, mandatoryRate: 0.37, mandatoryThresholdUsd: 1_000_000 });
    expect(supplementalWithholdingRules(2060)?.fromYear).toBe(2018);
    expect(supplementalWithholdingRules(2017)).toBeNull();
    expect(supplementalFlatRate(2026)).toBe(0.22);
  });
});

describe("the mandatory rate above $1,000,000 from one employer", () => {
  it("$1,500,000 with nothing before → 22% × 1,000,000 + 37% × 500,000 = $405,000", () => {
    const w = supplementalWithholding(1_500_000, 2026);
    expect(w.flatPart).toBe(220_000);
    expect(w.mandatoryPart).toBe(185_000);
    expect(w.total).toBe(405_000);
  });
  it("the boundary: $1,000,000 → $220,000; $1,000,001 → $220,000.37", () => {
    expect(supplementalWithholding(1_000_000, 2026).total).toBe(220_000);
    expect(supplementalWithholding(1_000_001, 2026).total).toBeCloseTo(220_000.37, 6);
  });
  it("pay already made by the same employer brings the threshold nearer", () => {
    // 50,000 at 22% (11,000) + 50,000 at 37% (18,500)
    expect(supplementalWithholding(100_000, 2026, 950_000).total).toBeCloseTo(29_500, 6);
  });
  it("$0 and negative pay withhold nothing", () => {
    expect(supplementalWithholding(0, 2026).total).toBe(0);
    expect(supplementalWithholding(-5, 2026).total).toBe(0);
  });
});

describe("per employer per calendar year, not per line", () => {
  it("an RSU vest and an option cash-out of $600,000 each, one issuer → $294,000", () => {
    const m = withholdingByPayment(
      [
        { id: "vest", employerKey: "acme", monthIndex: 2026 * 12 + 5, amount: 600_000 },
        { id: "cashout", employerKey: "acme", monthIndex: 2026 * 12 + 5, amount: 600_000 },
      ],
      2026,
    );
    expect(m.get("vest")!.total).toBe(132_000);
    expect(m.get("cashout")!.total).toBeCloseTo(162_000, 6);
    expect([...m.values()].reduce((s, w) => s + w.total, 0)).toBeCloseTo(294_000, 6);
  });
  it("two employers each have their own $1,000,000", () => {
    const m = withholdingByPayment(
      [
        { id: "a", employerKey: "acme", monthIndex: 0, amount: 600_000 },
        { id: "b", employerKey: "other", monthIndex: 0, amount: 600_000 },
      ],
      2026,
    );
    expect(m.get("a")!.total + m.get("b")!.total).toBeCloseTo(264_000, 6);
  });
  it("month order decides which payment crosses the threshold", () => {
    const m = withholdingByPayment(
      [
        { id: "late", employerKey: "acme", monthIndex: 11, amount: 600_000 },
        { id: "early", employerKey: "acme", monthIndex: 2, amount: 600_000 },
      ],
      2026,
    );
    expect(m.get("early")!.total).toBe(132_000);
    expect(m.get("late")!.mandatoryPart).toBeCloseTo(74_000, 6);
  });
});

describe("the flat-rate default is cautious only above the band", () => {
  const kse3e = supplementalWithholding(20_000, 2026);
  it("unanswered: due from this pay $0, NO excess figure", () => {
    const g = payWithholdingGap(2_400, kse3e, "UNANSWERED");
    expect(g.withheld).toBe(4_400);
    expect(g.dueFromPay).toBe(0);
    expect(g.excessWithheld).toBeNull();
    // An excess on a guessed fact is never counted as paid.
    expect(g.countsAsPaid).toBe(2_400);
    expect(g.basis).toBe("flat_rate_assumed");
  });
  it("not sure reads as unanswered", () => {
    expect(flatRateAnswerOf("NOT_SURE")).toBe("UNANSWERED");
    expect(flatRateAnswerOf(null)).toBe("UNANSWERED");
    expect(payWithholdingGap(2_400, kse3e, flatRateAnswerOf("NOT_SURE")).excessWithheld).toBeNull();
  });
  it("yes: the $2,000 excess is stated, as theirs", () => {
    const g = payWithholdingGap(2_400, kse3e, "YES");
    expect(g.excessWithheld).toBe(2_000);
    expect(g.dueFromPay).toBe(0);
    expect(g.countsAsPaid).toBe(4_400);
  });
  it("no: nothing computed — no withholding, no gap, no excess; the safe harbor cannot be formed", () => {
    const g = payWithholdingGap(2_400, kse3e, "NO");
    expect(g).toMatchObject({ withheld: null, dueFromPay: null, excessWithheld: null, countsAsPaid: null, basis: "w4_method" });
    expect(g.mandatoryWithheld).toBe(0);
  });
  it("no at $1,500,000: the mandatory part is still known — $185,000", () => {
    expect(payWithholdingGap(500_000, supplementalWithholding(1_500_000, 2026), "NO").mandatoryWithheld).toBe(185_000);
  });
  it("above the band, unanswered: due $46,200.25 (Δline 24 $137,620.25 − flat $88,000 − ΔW $3,420)", () => {
    const g = payWithholdingGap(137_620.25, supplementalWithholding(400_000, 2026), "UNANSWERED", 3_420);
    expect(g.withheld).toBe(88_000);
    expect(g.dueFromPay).toBeCloseTo(46_200.25, 6);
    expect(g.excessWithheld).toBeNull();
    expect(g.countsAsPaid).toBeCloseTo(91_420, 6);
    expect(g.additionalMedicareWithheld).toBe(3_420);
  });
  it("(the pay part): Δline 24 $77,260 − flat $61,600 − ΔW $2,520 = $13,140", () => {
    const g = payWithholdingGap(77_260, supplementalWithholding(280_000, 2026), "UNANSWERED", 2_520);
    expect(g.withheld).toBeCloseTo(61_600, 6);
    expect(g.dueFromPay).toBeCloseTo(13_140, 6);
  });
});

describe("payroll withholding on the pay — the ΔW and the employee FICA (§3102(a), (f))", () => {
  it("$400,000 on $180,000 → SS 279, Medicare 5,800, ΔW 0.9% × 380,000 = 3,420", () => {
    const p = payrollWithholding(400_000, 2026, 180_000);
    expect(p.socialSecurity).toBeCloseTo(279, 6);
    expect(p.medicare).toBeCloseTo(5_800, 6);
    expect(p.additionalMedicare).toBeCloseTo(3_420, 6);
  });
  it("B's $100,000 RSUs on $150,000 → ΔW = 0.9% × (250,000 − 200,000) = 450, whatever the filing status", () => {
    expect(payrollWithholding(100_000, 2026, 150_000).additionalMedicare).toBeCloseTo(450, 6);
  });
  it("$280,000 on $250,000 → no Social Security (past the base), ΔW 2,520", () => {
    const p = payrollWithholding(280_000, 2026, 250_000);
    expect(p.socialSecurity).toBe(0);
    expect(p.additionalMedicare).toBeCloseTo(2_520, 6);
  });
  it("per earner in month order: the second line of one earner starts where the first ended", () => {
    const m = withholdingOnPayLines(
      [
        { id: "a", employerKey: "acme", earnerKey: "A", monthIndex: 1, amount: 100_000 },
        { id: "b", employerKey: "acme", earnerKey: "A", monthIndex: 5, amount: 100_000 },
      ],
      2026,
      () => 150_000,
    );
    expect(m.get("a")!.payroll.additionalMedicare).toBeCloseTo(450, 6);
    expect(m.get("b")!.payroll.additionalMedicare).toBeCloseTo(900, 6);
    const t = sumPayWithholding(m.values());
    expect(t.additionalMedicare).toBeCloseTo(1_350, 6);
    expect(t.flatPart).toBeCloseTo(44_000, 6);
  });
});

describe("the credit for shares withheld", () => {
  const w = { incomeTax: supplementalWithholding(1_500_000, 2026), payroll: payrollWithholding(1_500_000, 2026, 0) };
  const payroll = w.payroll.socialSecurity + w.payroll.medicare + w.payroll.additionalMedicare;
  it("yes and unanswered credit the flat-rate method; no credits only the mandatory part — payroll always", () => {
    expect(creditedWithholding(w, "YES")).toBeCloseTo(405_000 + payroll, 6);
    expect(creditedWithholding(w, "UNANSWERED")).toBeCloseTo(405_000 + payroll, 6);
    expect(creditedWithholding(w, "NO")).toBeCloseTo(185_000 + payroll, 6);
  });
});

describe("the gap carries ΔW", () => {
  it("Δline 24 24,900 − flat 22,000 − ΔW 450 = 2,450 (income tax alone would say 2,000)", () => {
    expect(payWithholdingGap(24_900, supplementalWithholding(100_000, 2026), "UNANSWERED", 450).dueFromPay).toBeCloseTo(2_450, 6);
  });
});
