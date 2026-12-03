import { describe, it, expect } from "vitest";
import { answerQuestionsOfLines, inputWithAnswer } from "../../planning/answer-variants.js";
import { linePricingFor, summarizeCostLines, type CostLine } from "../../planning/cost-lines.js";
import {
  exchangeGainsOfRow,
  exchangeTaxedGains,
  lotEventIndexOf,
  lotStandingIndexOf,
  runProjection,
  type ProjectionInput,
  type ProjectionMember,
  type ProjectionMilestone,
  type ProjectionYear,
} from "../../planning/projection-engine.js";
import type { EngineEquityLot } from "../../planning/engine-equity-lot.js";
import { exchangeFactsOfMilestone } from "../../planning/exchange-facts.js";
import { statedTaxBasis } from "../tax/fixtures/stated-tax-basis.js";
import { REORG_SAID } from "../../tax/reorganization.js";

const YEAR = 2026;
const MFJ = "MARRIED_FILING_JOINTLY" as const;

const member: ProjectionMember = {
  memberId: "A",
  name: "A",
  currentAge: 45,
  retirementAge: 65,
  currentAnnualSalary: 0,
  salaryGrowthRate: 0,
  annualBonusEstimate: 0,
  ssBenefitMonthly: 0,
  ssClaimingAge: 70,
  salaryByYear: {},
  incomeSources: [
    {
      id: "a-pay",
      label: "Salary",
      type: "W2_SALARY",
      annualAmount: 200_000,
      growthRate: 0,
      annualBonus: 0,
      startYear: null,
      endYear: null,
      amountByYear: {},
      stopsAtRetirement: true,
    },
  ],
};

function lotOf(over: Partial<EngineEquityLot> = {}): EngineEquityLot {
  return {
    id: "lot-1",
    memberId: "A",
    issuerName: "Acme",
    kind: "BOUGHT",
    shares: 10_000,
    grantedOn: null,
    grantedMonthOnly: false,
    acquiredOn: "2019-03-01",
    acquiredMonthOnly: false,
    pricePaidPerShare: null,
    valueAtAcquisitionPerShare: null,
    costBasisTotal: 100_000,
    fmv409aPerShare: null,
    fmv409aOn: null,
    election83b: null,
    qsbsAnswer: "NO",
    section1244Answer: null,
    vestingStartsOn: null,
    vestingStartsMonthOnly: false,
    vestingMonths: null,
    cliffMonths: null,
    vestingEveryMonths: null,
    exerciseWindowDays: null,
    sourceType: "STATED_ESTIMATE",
    workStates: [],
    ...over,
  };
}

const line = (amount: number, exitPayment: "CLOSING_CASH" | "BUYER_STOCK", over: Partial<CostLine> = {}): CostLine => ({
  kind: "ONE_OFF_INFLOW",
  label: exitPayment === "CLOSING_CASH" ? "Cash at the closing" : "Stock from the buyer",
  amount,
  share: null,
  startsAtYear: YEAR,
  startsAtMonth: 6,
  runsForMonths: null,
  priceYear: YEAR,
  equityLotId: "lot-1",
  namesLot: true,
  exitPayment,
  ...over,
});

/** The deal: 300,000 cash + 700,000 stock, the stock line carrying the person's answer. */
const deal = (answer: "YES" | "NO" | "NOT_SURE" | null): CostLine[] => [
  line(300_000, "CLOSING_CASH"),
  line(700_000, "BUYER_STOCK", answer == null ? {} : { reorgAnswer: answer }),
];

const row = (lines: CostLine[], id = "ms-exit"): ProjectionMilestone => ({
  name: "The exit",
  milestoneId: id,
  type: "WINDFALL",
  triggerYear: YEAR,
  triggerAge: null,
  anchor: "YEAR",
  memberId: "A",
  costLines: lines,
});

function input(milestones: ProjectionMilestone[], lots: EngineEquityLot[] = [lotOf()]): ProjectionInput {
  return {
    assumptions: {
      inflationRate: 0.025,
      ssBenefitReduction: 0,
      returnUsLargeCap: 0,
      returnUsSmallCap: 0,
      returnIntlDeveloped: 0,
      returnEmergingMarkets: 0,
      returnUsAggregateBonds: 0,
      returnRealEstate: 0,
      returnCash: 0,
      returnListedReits: 0,
      retirementSpendingPct: 0.8,
      spendingGrowthRate: 0,
      savingsToInvestmentsPct: 0,
    },
    members: [member],
    milestones,
    snapshot: {
      totalAssets: 0,
      totalLiabilities: 0,
      investmentAssets: 0,
      cashAssets: 0,
      currentAnnualIncome: 0,
      currentAnnualSpending: 60_000,
      assetAllocation: { equities: 0, fixedIncome: 0, realEstate: 0, cash: 1, other: 0 },
    },
    projectionYears: 4,
    taxConfig: statedTaxBasis(MFJ, "TX"),
    equityLots: Object.fromEntries(lots.map((l) => [l.id, l])),
  } as ProjectionInput;
}

const yearOf = (ys: readonly ProjectionYear[], year = YEAR): ProjectionYear => ys.find((y) => y.year === year)!;
const run = (i: ProjectionInput) => runProjection(i, { currentYear: YEAR }).years;

/**
 * The exchange year's runs with and without the row (no draw in either — the delta is the
 * event's tax).
 */
function both(lines: CostLine[], lots?: EngineEquityLot[]) {
  const without = yearOf(run(input([], lots)));
  const withIt = yearOf(run(input([row(lines)], lots)));
  expect(without.withdrawalByPool.total).toBe(0);
  expect(withIt.withdrawalByPool.total).toBe(0);
  return { without, withIt, tax: Math.round((withIt.totalTax - without.totalTax) * 100) / 100 };
}

describe("the exchange's tax through the projection, the lot's basis used ONCE", () => {
  it("tax-free (YES) — the boot up to the gain: $54,500 (not 35,700: the cash is never a sale of the whole lot)", () => {
    expect(both(deal("YES")).tax).toBe(54_500);
  });
  it("taxable (NO) — the whole gain: $192,213, the basis taken once", () => {
    expect(both(deal("NO")).tax).toBe(192_213);
  });
  it("(basis 900,000) — $16,900 in both columns", () => {
    const lots = [lotOf({ costBasisTotal: 900_000 })];
    expect(both(deal("YES"), lots).tax).toBe(16_900);
    expect(both(deal("NO"), lots).tax).toBe(16_900);
  });

  it("(basis 1,200,000) — YES $0 (§356(c) no loss); NO −$660, 197,000 carried", () => {
    const lots = [lotOf({ costBasisTotal: 1_200_000 })];
    expect(both(deal("YES"), lots).tax).toBe(0);
    const no = both(deal("NO"), lots);
    expect(no.tax).toBe(-660);
    expect(no.withIt.capitalLoss?.carriedOut).toEqual({ shortTerm: 0, longTerm: 197_000 });
  });
});

describe("the tax-free column only on the person's own YES", () => {
  it.each([["NO"], ["NOT_SURE"], [null]] as const)("%s projects the taxable column (192,213)", (answer) => {
    expect(both(deal(answer)).tax).toBe(192_213);
  });
});

describe("the buyer's stock adds $0 cash and lands 100% in the TAXABLE pool", () => {
  it("the windfall is the cash alone; the taxable pool rises by the stock's 700,000; the other pools do not move", () => {
    const { without, withIt } = both(deal("YES"));

    const windfall = withIt.incomeBySource.filter((e) => e.kind === "windfall" || e.kind === "sale").reduce((s, e) => s + e.amount, 0);
    expect(windfall).toBe(300_000);
    expect(withIt.taxableAccountBalance - without.taxableAccountBalance).toBe(700_000);
    expect(withIt.taxDeferredAccountBalance).toBe(without.taxDeferredAccountBalance);
    expect(withIt.taxExemptAccountBalance).toBe(without.taxExemptAccountBalance);
  });
  it("CONTROL — a plan with the lot and no exchange publishes no `buyerStock` in any year", () => {
    expect(run(input([])).some((y) => "buyerStock" in y)).toBe(false);
  });

  it("the row's \"Money in\" (`summarizeCostLines`) is the cash alone — the stock is not money in", () => {
    expect(summarizeCostLines(deal("YES")).oneTimeWindfall).toBe(300_000);
  });

  it("single-pool branch: the stock lands in the one pool — buyerStock {700,000, 100,000}; investments and the taxable balance rise by 700,000", () => {
    const singlePool = (ms: ProjectionMilestone[]): ProjectionInput => {
      const { taxConfig: _taxConfig, ...rest } = input(ms);
      return rest as ProjectionInput;
    };
    const without = yearOf(run(singlePool([])));
    const withIt = yearOf(run(singlePool([row(deal("YES"))])));
    expect(withIt.buyerStock).toEqual({ value: 700_000, basis: 100_000 });
    expect(withIt.investmentAssets - without.investmentAssets).toBe(700_000);
    expect(withIt.taxableAccountBalance - without.taxableAccountBalance).toBe(700_000);
  });
});

describe("the ISOLATED landing carries the column's basis, both columns", () => {
  it("tax-free: {value 700,000, basis 100,000} (§358) — the pool's basis moves by exactly 100,000 and stays there", () => {
    const { without, withIt } = both(deal("YES"));
    expect(withIt.buyerStock).toEqual({ value: 700_000, basis: 100_000 });
    expect(withIt.taxableCostBasis - without.taxableCostBasis).toBe(100_000);
    const next = yearOf(run(input([row(deal("YES"))])), YEAR + 1);
    expect(next.taxableCostBasis - yearOf(run(input([])), YEAR + 1).taxableCostBasis).toBe(100_000);
    expect(next.buyerStock).toBeUndefined();
  });
  it("taxable: {value 700,000, basis 700,000} (§1012) — the pool's basis moves by 700,000", () => {
    const { without, withIt } = both(deal("NO"));
    expect(withIt.buyerStock).toEqual({ value: 700_000, basis: 700_000 });
    expect(withIt.taxableCostBasis - without.taxableCostBasis).toBe(700_000);
  });
  it("the worked example land the §358 basis: 700,000 and 900,000", () => {
    expect(both(deal("YES"), [lotOf({ costBasisTotal: 900_000 })]).withIt.buyerStock).toEqual({ value: 700_000, basis: 700_000 });
    expect(both(deal("YES"), [lotOf({ costBasisTotal: 1_200_000 })]).withIt.buyerStock).toEqual({ value: 700_000, basis: 900_000 });
  });
});

describe("I-1 holds in the exchange year — the asset flow carries `buyerStock.value`", () => {
  it.each([["YES"], ["NO"]] as const)("%s: totalAssets − opening = saved + growths + assetChange + the stock", (answer) => {
    const y = yearOf(run(input([row(deal(answer))])));
    const rhs =

      y.saved + y.fromSale + y.unfundedShortfall + y.investmentGrowth + y.nonInvestableGrowth + y.cashGrowth + y.assetChange + (y.buyerStock?.value ?? 0);
    expect(y.totalAssets - 0).toBeCloseTo(rhs, 2);
  });
});

describe("the stock line's `sharesSold` names the exchanged shares (null = the whole lot)", () => {
  it("3,000 of 10,000 shares: the basis is 30,000 — tax-free recognises min(970,000, 300,000); §358 basis 30,000", () => {
    const lines = [line(300_000, "CLOSING_CASH", { sharesSold: 3_000 }), line(700_000, "BUYER_STOCK", { reorgAnswer: "YES", sharesSold: 3_000 })];
    const [e] = exchangeGainsOfRow(row(lines), YEAR, YEAR, linePricingFor("WINDFALL", 0.025, YEAR), undefined, { "lot-1": lotOf() }, MFJ);
    expect(e!.gain.basis).toBe(30_000);
    expect(e!.outcome.recognised).toBe(300_000);
    expect(e!.outcome.newBasis).toBe(30_000);
  });
});

describe("the facts said beside an exchange", () => {
  it("tax-free: deferred not forgiven, escrow / earn-out not computed; both columns are shown, so the other column is not said", () => {
    const [f] = exchangeFactsOfMilestone(row(deal("YES")), input([]), YEAR);
    expect(f!.year).toBe(YEAR);
    expect(f!.said).toEqual(expect.arrayContaining([REORG_SAID.deferredNotForgiven, REORG_SAID.escrowEarnOutNotComputed]));
    expect(f!.said).not.toContain(REORG_SAID.freshHoldingPeriod);

    expect(f!.said).not.toContain(REORG_SAID.otherColumnNotShown);
    const [n] = exchangeFactsOfMilestone(row(deal("NO")), input([]), YEAR);
    expect(n!.said).toContain(REORG_SAID.otherColumnNotShown);
  });
  it("taxable: the fresh holding period", () => {
    const [f] = exchangeFactsOfMilestone(row(deal("NOT_SURE")), input([]), YEAR);
    expect(f!.said).toContain(REORG_SAID.freshHoldingPeriod);
    expect(f!.outcome.column).toBe("TAXABLE");
    expect(f!.stated).toBe("NOT_SURE");
  });
});

const ISO: EngineEquityLot = lotOf({
  id: "lot-iso",
  kind: "ISO",
  shares: 20_000,
  grantedOn: "2023-03-01",
  acquiredOn: null,
  pricePaidPerShare: 1,
  costBasisTotal: null,
  fmv409aPerShare: 16,
  fmv409aOn: "2026-01-15",
  qsbsAnswer: null,
});
const exercise: CostLine = {
  kind: "ONE_OFF_COST",
  label: "Exercise the options",
  amount: 20_000,
  share: null,
  startsAtYear: YEAR,
  startsAtMonth: 6,
  runsForMonths: null,
  priceYear: YEAR,
  equityLotId: ISO.id,
  namesLot: true,
};
const isoDeal = (answer: "YES" | "NO"): CostLine[] => [
  exercise,
  line(100_000, "CLOSING_CASH", { equityLotId: ISO.id, startsAtMonth: 11 }),
  line(220_000, "BUYER_STOCK", { equityLotId: ISO.id, startsAtMonth: 11, reorgAnswer: answer }),
];

describe("the worked example — an ISO exercised and exchanged tax-free the same year keeps its preference", () => {
  it("tax-free (YES): the exchange is no disposition — the bargain element stays 300,000", () => {
    const y = yearOf(run(input([row(isoDeal("YES"))], [ISO])));
    expect(y.isoAmt!.bargainElement).toBe(300_000);
  });
  it("CONTROL — taxable (NO): the exchange is a disposition — the carve-out removes the preference", () => {
    const y = yearOf(run(input([row(isoDeal("NO"))], [ISO])));
    expect(y.isoAmt?.bargainElement ?? 0).toBe(0);
  });
});

const sumOf = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);

describe("the exchange's lines are events of the ONE index", () => {
  const exch = (answer: "YES" | "NO") => row([
    line(30_000, "CLOSING_CASH", { sharesSold: 3_000 }),
    line(70_000, "BUYER_STOCK", { reorgAnswer: answer, sharesSold: 3_000 }),
  ], "ms-exch");
  const later = row([line(50_000, "CLOSING_CASH", { startsAtYear: YEAR + 1, sharesSold: 2_000 })], "ms-later");
  const index = (answer: "YES" | "NO") => lotEventIndexOf([exch(answer), later], [member], YEAR);

  it("the first stock line sells the exchange's 3,000 shares once; the cash line is a part (0 shares); FIFO carries it to the later sale", () => {
    const ix = index("YES");
    const ev = ix.get("lot-1")!;
    expect(ev.selling.map((s) => [s.role, s.sharesSold])).toEqual([
      ["EXCHANGE_PART", null],
      ["BUYER_STOCK", 3_000],
      ["SALE", 2_000],
    ]);
    const standing = lotStandingIndexOf(ix, { "lot-1": lotOf() });
    expect(standing.soldBefore.get(later.costLines[0]!)).toBe(3_000);
  });
  it("a TAX-FREE exchange is no disposition (§424(c)(1)(B)): only the later SALE is in `sales`; a TAXABLE one is, with its 3,000 shares", () => {
    expect(index("YES").get("lot-1")!.sales.map((s) => s.sharesSold)).toEqual([2_000]);
    expect(index("NO").get("lot-1")!.sales.map((s) => s.sharesSold)).toEqual([3_000, 2_000]);
  });
});

describe("a TAXABLE exchange of an ISO lot inside §422 is the disqualifying-disposition disqualifying disposition", () => {
  it("the spread (value at exercise − strike) × shares is PAY, the gain 0, both §422 dates shown", () => {
    const ms = row(isoDeal("NO"));
    const [f] = exchangeFactsOfMilestone(ms, input([ms], [ISO]), YEAR);
    expect(f!.outcome.column).toBe("TAXABLE");
    const [d] = f!.isoDispositions;
    expect(d!.qualifying).toBe(false);
    // Relational: pay = min((16 − 1) × 20,000, cash + stock − strike × shares); gain =
    // realised − pay.
    expect(d!.pay).toBe(Math.min((16 - 1) * 20_000, 100_000 + 220_000 - 1 * 20_000));
    expect(d!.gain).toBe(100_000 + 220_000 - 1 * 20_000 - d!.pay);
    expect(d!.exerciseTestFrom).not.toBeNull();
    expect(d!.grantTestFrom).not.toBeNull();
  });
  it("through the projection: the pay is non-FICA and not investment income — the exchange adds no FICA or NIIT", () => {
    const without = yearOf(run(input([], [ISO])));
    const withIt = yearOf(run(input([row(isoDeal("NO"))], [ISO])));
    expect(withIt.ficaTax).toBe(without.ficaTax);
    expect(withIt.isoAmt?.bargainElement ?? 0).toBe(0);
  });

  it("the exchange's tax = the SALE of the same shares for cash + stock: $76,268", () => {
    const sale: CostLine[] = [exercise, line(320_000, "CLOSING_CASH", { equityLotId: ISO.id, startsAtMonth: 11 })];
    const exchanged = both(isoDeal("NO"), [ISO]).tax;
    expect(exchanged).toBe(both(sale, [ISO]).tax);
    expect(exchanged).toBe(76_268);
  });
});

describe("a TAX-FREE boot on an ISO lot reads the AMT basis", () => {
  // A: 100,000 cash + 220,000 stock; B: the same exchange with no boot (320,000 stock). The
  // ISO's AMT basis is (1 + 15) × 20,000 = 320,000 — at the deal's value — so the boot
  // recognises 100,000 for the regular tax and 0 for the AMT.
  const noBoot = (): CostLine[] => [exercise, line(320_000, "BUYER_STOCK", { equityLotId: ISO.id, startsAtMonth: 11, reorgAnswer: "YES" })];
  it("the adjustment = max(0, min(cash, cash + stock − amtBasis)) − the regular gain = −100,000", () => {
    const pricing = linePricingFor("WINDFALL", 0.025, YEAR);
    const ms = row(isoDeal("YES"));
    const ix = lotEventIndexOf([ms], [member], YEAR);
    const exchanges = exchangeGainsOfRow(ms, YEAR, YEAR, pricing, undefined, { [ISO.id]: ISO }, MFJ, lotStandingIndexOf(ix, { [ISO.id]: ISO }));
    const [t] = exchangeTaxedGains(exchanges, ix, { [ISO.id]: ISO });
    expect(exchanges[0]!.outcome.recognised).toBe(100_000);
    expect(t!.amtDispositionAdjustment).toBe(Math.max(0, Math.min(100_000, 320_000 - 16 * 20_000)) - 100_000);
    expect(t!.dispositions.every((d) => d == null)).toBe(true);
  });
  it("through the projection: the boot adds no tentative minimum tax — income tax + AMT unchanged, only NIIT moves", () => {
    const a = yearOf(run(input([row(isoDeal("YES"))], [ISO])));
    const b = yearOf(run(input([row(noBoot())], [ISO])));
    expect(a.isoAmt!.bargainElement).toBe(300_000);
    expect(b.isoAmt!.bargainElement).toBe(300_000);
    expect(a.federalReturn.totalTax - b.federalReturn.totalTax).toBeCloseTo(a.ficaTax - b.ficaTax, 6);
    expect(a.federalReturn.totalTax).toBeGreaterThan(a.federalTax);
  });
});

describe("an exchange of a tranched lot: the boot is recognised PER SLICE", () => {
  /**
   * Founder stock bought 1 Mar 2026, 25% a year from 1 Mar 2027 (cliff 12, every 12), no
   * election.
   */
  const FOUNDER = lotOf({
    kind: "FOUNDER_STOCK",
    shares: 1_000_000,
    acquiredOn: "2026-03-01",
    pricePaidPerShare: 0.001,
    valueAtAcquisitionPerShare: 0.001,
    costBasisTotal: null,
    election83b: "NO",
    vestingStartsOn: "2026-03-01",
    vestingMonths: 48,
    cliffMonths: 12,
    vestingEveryMonths: 12,
  });
  const vestPay = row(
    [
      line(124_750, "CLOSING_CASH", { startsAtYear: 2027, startsAtMonth: 3, exitPayment: null, incomeType: "W2_SALARY", label: "vest" } as Partial<CostLine>),
      line(499_750, "CLOSING_CASH", { startsAtYear: 2028, startsAtMonth: 3, exitPayment: null, incomeType: "W2_SALARY", label: "vest" } as Partial<CostLine>),
    ],
    "ms-vests",
  );
  /**
   * After the last vest (Mar 2030): 300,000 shares for 150,000 cash + 300,000 of the buyer's
   * stock (the stock line's answer).
   */
  const founderDealOf = (answer: "YES" | "NO") =>
    row(
      [
        line(150_000, "CLOSING_CASH", { startsAtYear: 2030, sharesSold: 300_000 }),
        line(300_000, "BUYER_STOCK", { startsAtYear: 2030, sharesSold: 300_000, reorgAnswer: answer }),
      ],
      "ms-deal",
    );
  const founderDeal = founderDealOf("YES");
  const plan = (): ProjectionInput => ({ ...input([vestPay, founderDeal], [FOUNDER]), projectionYears: 6 });
  const [f] = exchangeFactsOfMilestone(founderDeal, plan(), YEAR);

  it("FIFO by vest: 250,000 of the 2027 tranche and 50,000 of the 2028 one — basis 125,000 and 100,000", () => {
    expect(f!.slices.map((s) => [s.gain.sharesSold, s.gain.acquiredOn])).toEqual([
      [250_000, "2027-03-01"],
      [50_000, "2028-03-01"],
    ]);
    expect(f!.slices.map((s) => s.gain.basis)).toEqual([125_000, 100_000]);
  });
  it("recognised 125,000 + 0 = 125,000 (§356(c) on slice 2) — not the one-block 150,000", () => {
    expect(f!.slices.map((s) => s.outcome.recognised)).toEqual([125_000, 0]);
    expect(f!.outcome.recognised).toBe(125_000);
    const oneBlock = Math.max(0, Math.min(150_000, 450_000 - sumOf(f!.slices.map((s) => s.gain.basis))));
    expect(oneBlock).toBe(150_000);
  });
  it("§358 per slice: 125,000 + 75,000 = new-share basis 200,000; new basis + the net = the stock", () => {
    expect(f!.slices.map((s) => s.outcome.newBasis)).toEqual([125_000, 75_000]);
    expect(f!.outcome.newBasis).toBe(200_000);
    expect(f!.outcome.newBasis + f!.outcome.deferred).toBeCloseTo(300_000, 6);
  });

  const tax2030 = (answer: "YES" | "NO") => {
    const base = (ms: ProjectionMilestone[]): ProjectionInput => ({ ...input(ms, [FOUNDER]), projectionYears: 6 });
    const without = yearOf(run(base([vestPay])), 2030);
    const withIt = yearOf(run(base([vestPay, founderDealOf(answer)])), 2030);
    expect(without.withdrawalByPool.total).toBe(0);
    expect(withIt.withdrawalByPool.total).toBe(0);
    return Math.round((withIt.totalTax - without.totalTax) * 100) / 100;
  };
  it("2030 through the engine: YES +$21,600 · NO +$40,400, to the cent", () => {
    expect(tax2030("YES")).toBe(21_600);
    expect(tax2030("NO")).toBe(40_400);
  });

  it("a slice's loss is carried in the shares: `loss_carried_in_shares` is said though the summed gain is positive", () => {
    expect(f!.slices.some((s) => s.outcome.realised < 0)).toBe(true);
    expect(f!.outcome.realised).toBeGreaterThan(0);
    expect(f!.said).toContain(REORG_SAID.lossCarriedInShares);
  });

  it("`{deferred}` is GROSS: 125,000 (the gain block's), never the net 100,000 — and `deferred_not_forgiven` speaks", () => {
    expect(f!.slots.deferred).toBe(125_000);
    expect(f!.said).toContain(REORG_SAID.deferredNotForgiven);
    expect(f!.said).toContain(REORG_SAID.lossCarriedInShares);
  });
});

describe("`{year}` and `{value}` come from the SAME exchange", () => {
  const LOT2 = lotOf({ id: "lot-2", costBasisTotal: 50_000 });
  const ms = row([
    ...deal("YES"),
    line(40_000, "CLOSING_CASH", { equityLotId: "lot-2", startsAtYear: YEAR + 1, startsAtMonth: 9 }),
    line(160_000, "BUYER_STOCK", { equityLotId: "lot-2", startsAtYear: YEAR + 1, startsAtMonth: 9, reorgAnswer: "NO" }),
  ]);
  const facts = exchangeFactsOfMilestone(ms, input([ms], [lotOf(), LOT2]), YEAR);

  it("two exchanges, two years, two values: each one's slots are its own, never the other's", () => {
    expect(facts.map((f) => [f.year, f.stockValue, f.outcome.column])).toEqual([
      [2026, 700_000, "TAX_FREE"],
      [2027, 160_000, "TAXABLE"],
    ]);
    expect(facts.map((f) => [f.slots.year, f.slots.value])).toEqual([
      [2026, 700_000],
      [2027, 160_000],
    ]);
    for (const f of facts) expect(f.said).toContain(REORG_SAID.buyerStockConcentration);
  });
});

describe("an escrowed reorganization: the closing cash is read ONCE; its later payment is HELD", () => {
  it("lines forced past the HOLD: the closing year's tax is the exchange own, the worked example's $54,500 — never the installment contract as well", () => {
    const escrowed = [...deal("YES"), line(100_000, "CLOSING_CASH", { exitPayment: "ESCROW", startsAtYear: YEAR + 1 } as Partial<CostLine>)];
    expect(both(escrowed).tax).toBe(54_500);
  });
});

describe("the two REORG columns differ", () => {
  it("the REORG both-ways runs differ: YES 54,500 / NO 192,213 — whatever the stated answer", () => {
    for (const stated of ["YES", "NO", "NOT_SURE", null] as const) {
      const ms = row(deal(stated));
      const q = answerQuestionsOfLines(ms.costLines, {}).find((r) => r.question === "REORG")!;
      expect(q.lines).toEqual([ms.costLines[1]]);
      const base = input([ms]);
      const column = (a: "YES" | "NO") => {
        const without = yearOf(run(input([])));
        const w = yearOf(run(inputWithAnswer(base, "REORG", q.lotIds, a, q.lines)));
        return Math.round((w.totalTax - without.totalTax) * 100) / 100;
      };
      expect(column("YES")).toBe(54_500);
      expect(column("NO")).toBe(192_213);
    }
  });
});
