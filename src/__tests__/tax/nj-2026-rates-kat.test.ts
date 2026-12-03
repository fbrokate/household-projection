/** KAT — NEW JERSEY 2026: The unindexed tables, head of household on table b, the exemptions. */
import { describe, expect, it } from "vitest";
import { stateBracketsFor } from "../../tax/tax-engine.js";
import { STATE_TAX_RULES } from "../../tax/tax-data.js";

const NJ = STATE_TAX_RULES.NJ!;

const TABLE_A_FLOORS = [0, 20000, 35000, 40000, 75000, 500000, 1000000];
const TABLE_B_FLOORS = [0, 20000, 50000, 70000, 80000, 150000, 500000, 1000000];

describe("New Jersey never rolls", () => {
  it("2026, 2030 and 2045 walk Table A / Table B's statutory bands at any CPI", () => {
    for (const year of [2026, 2030, 2045]) {
      for (const cpi of [0.025, 0.06]) {
        expect(stateBracketsFor(NJ, "SINGLE", year, cpi)!.map((b) => b.min)).toEqual(TABLE_A_FLOORS);
        expect(stateBracketsFor(NJ, "MFJ", year, cpi)!.map((b) => b.min)).toEqual(TABLE_B_FLOORS);
        expect(stateBracketsFor(NJ, "HOH", year, cpi)!.map((b) => b.min)).toEqual(TABLE_B_FLOORS);
      }
    }
  });
  it("every row that says `indexed: false` holds its schedule from its last enacted year on", () => {
    for (const [code, rules] of Object.entries(STATE_TAX_RULES)) {
      if (rules.indexed !== false || rules.type !== "progressive") continue;
      const last = Math.max(2025, ...(rules.enactedSchedules ?? []).map((e) => e.fromYear));
      for (const group of ["SINGLE", "MFJ", "HOH"] as const) {
        const at = stateBracketsFor(rules, group, last, 0.025);
        expect(stateBracketsFor(rules, group, last + 15, 0.04), `${code} ${group}`).toEqual(at);
      }
    }
  });
});
