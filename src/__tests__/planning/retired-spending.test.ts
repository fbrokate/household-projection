/**
 * One store for spending after work.
 *
 * Calls the production resolver (`retiredSpendingFactor`) and the origin rule
 * (`milestoneLineOrigin`).
 */
import { describe, expect, it } from "vitest";
import {
  isRetirementStageLine,
  retiredSpendingFactor,
  retirementStageRowOf,
  stageAtTheStopIndex,
} from "../../planning/retired-spending.js";
import {
  RETIREMENT_STAGE_ORIGIN_YEAR,
  milestoneBaseYear,
  milestoneLineOrigin,
  type CostLine,
} from "../../planning/cost-lines.js";

const share = (s: number, year: number, runsForMonths: number | null, month = 1): CostLine =>
  ({
    kind: "SPENDING_SHARE",
    label: "Spending",
    amount: null,
    share: s,
    startsAtYear: year,
    startsAtMonth: month,
    runsForMonths,
  }) as unknown as CostLine;

const STOP = 2057;
const retired = { allRetired: true, allRetiredAtStart: false } as const;

describe("retiredSpendingFactor — the slider is the first stage; a stage replaces it", () => {
  // dual-earner after the seed fold: slider 0.85, one stored stage 0.75 from +84 months, for
  // good.
  const demo = { lines: [share(0.75, 2007, null)], anchorYear: STOP };

  it("0.85 for 2057–2063, 0.75 from 2064", () => {
    for (let y = 2057; y <= 2063; y += 1) {
      expect(retiredSpendingFactor({ year: y, sliderPct: 0.85, ...retired, stages: demo })).toEqual({
        factor: 0.85,
        source: "SLIDER",
      });
    }
    for (const y of [2064, 2070, 2084, 2089]) {
      expect(retiredSpendingFactor({ year: y, sliderPct: 0.85, ...retired, stages: demo })).toEqual({
        factor: 0.75,
        source: "STAGE",
      });
    }
  });

  it("net of the rent offset: (6,690 − 2,450) × factor = 3,604.00 / 3,180.00", () => {
    const base = 6690 - 2450;
    const f57 = retiredSpendingFactor({ year: 2057, sliderPct: 0.85, ...retired, stages: demo }).factor;
    const f64 = retiredSpendingFactor({ year: 2064, sliderPct: 0.85, ...retired, stages: demo }).factor;
    expect(Math.round(base * f57 * 100) / 100).toBe(3604.0);
    expect(Math.round(base * f64 * 100) / 100).toBe(3180.0);
  });

  it("a legacy stage AT the stop replaces the slider — never 0.80 × 0.85", () => {
    const legacy = { lines: [share(0.85, 2000, 84), share(0.75, 2007, 252)], anchorYear: STOP };
    expect(retiredSpendingFactor({ year: 2057, sliderPct: 0.8, ...retired, stages: legacy }).factor).toBe(0.85);
    expect(retiredSpendingFactor({ year: 2064, sliderPct: 0.8, ...retired, stages: legacy }).factor).toBe(0.75);
    // After a stage ends the slider returns (252 months from 2064 → 2085 on).
    expect(retiredSpendingFactor({ year: 2085, sliderPct: 0.8, ...retired, stages: legacy }).factor).toBe(0.8);
  });

  it("no stage, slider 0.80 → 0.80 every retired year; 6,690 × 0.80 = 5,352.00 gross, 3,392.00 net", () => {
    for (const y of [2057, 2064, 2080]) {
      expect(retiredSpendingFactor({ year: y, sliderPct: 0.8, ...retired, stages: null })).toEqual({
        factor: 0.8,
        source: "SLIDER",
      });
    }
    expect(Math.round(6690 * 0.8 * 100) / 100).toBe(5352.0);
    expect(Math.round((6690 - 2450) * 0.8 * 100) / 100).toBe(3392.0);
  });

  it("working years are 1, and a household retired at the start lives on today's spending", () => {
    expect(retiredSpendingFactor({ year: 2030, sliderPct: 0.85, allRetired: false, allRetiredAtStart: false, stages: demo })).toEqual({
      factor: 1,
      source: "WORKING",
    });
    expect(retiredSpendingFactor({ year: 2030, sliderPct: 0.85, allRetired: true, allRetiredAtStart: true, stages: null })).toEqual({
      factor: 1,
      source: "LIVING",
    });
  });

  it("(amendment 3): a stage the primary's stop reaches while the partner still works does not apply", () => {
    // Primary stops 2057; stage from 2064; the partner works until 2066.
    for (const y of [2064, 2065]) {
      expect(retiredSpendingFactor({ year: y, sliderPct: 0.85, allRetired: false, allRetiredAtStart: false, stages: demo }).factor).toBe(1);
    }
    expect(retiredSpendingFactor({ year: 2066, sliderPct: 0.85, ...retired, stages: demo }).factor).toBe(0.75);
  });

  it("a stage starting mid-year blends by month (six of the slider, six of the stage)", () => {
    const july = { lines: [share(0.75, 2007, null, 7)], anchorYear: STOP };
    expect(retiredSpendingFactor({ year: 2064, sliderPct: 0.85, ...retired, stages: july })).toEqual({
      factor: (6 * 0.85 + 6 * 0.75) / 12,
      source: "MIXED",
    });
  });
});

describe("the RETIREMENT row's line origin is the stop", () => {
  it("a RETIREMENT row with no year is measured from 2000, whatever its lines say", () => {
    expect(milestoneLineOrigin({ type: "RETIREMENT", triggerYear: null })).toBe(RETIREMENT_STAGE_ORIGIN_YEAR);
    // The one-line seeded row: its stage is still 84 months after the stop.
    expect(milestoneBaseYear(milestoneLineOrigin({ type: "RETIREMENT", triggerYear: null }), [share(0.75, 2007, null)])).toBe(2000);
  });
  it("every other row is unchanged: a stated year wins, else the earliest line", () => {
    expect(milestoneLineOrigin({ type: "HOME_PURCHASE", triggerYear: 2028 })).toBe(2028);
    expect(milestoneLineOrigin({ type: "PART_TIME_WORK", triggerYear: null })).toBeNull();
    expect(milestoneBaseYear(null, [share(0.5, 2031, 12), share(0.5, 2033, 12)])).toBe(2031);
  });
});

describe("one RETIREMENT row, or none", () => {
  const row = (type: string) => ({ type, costLines: [share(0.75, 2007, null)] });
  it("exactly one row carries the stages; none or two → none", () => {
    const one = [row("HOME_PURCHASE"), row("RETIREMENT")];
    expect(retirementStageRowOf(one)).toBe(one[1]);
    expect(retirementStageRowOf([row("HOME_PURCHASE")])).toBeNull();
    expect(retirementStageRowOf([row("RETIREMENT"), row("RETIREMENT")])).toBeNull();
  });
  it("a share on any other row is never a retirement stage", () => {
    const ret = row("RETIREMENT");
    const pt = row("PART_TIME_WORK");
    expect(isRetirementStageLine(ret, ret, ret.costLines[0]!)).toBe(true);
    expect(isRetirementStageLine(ret, pt, pt.costLines[0]!)).toBe(false);
    expect(isRetirementStageLine(null, ret, ret.costLines[0]!)).toBe(false);
  });
});

describe("rule — a stage whose base is the stop", () => {
  it("offset 0 (or before) is refused; a later stage passes", () => {
    expect(stageAtTheStopIndex([{ kind: "SPENDING_SHARE", startsAtYear: 2000, startsAtMonth: 1 }])).toBe(0);
    expect(stageAtTheStopIndex([{ kind: "SPENDING_SHARE", startsAtYear: 2007, startsAtMonth: 1 }])).toBeNull();
    expect(stageAtTheStopIndex([{ kind: "MONTHLY_EXPENSE", startsAtYear: 2000, startsAtMonth: 1 }])).toBeNull();
  });
});
