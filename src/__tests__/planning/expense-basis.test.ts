import { describe, it, expect } from "vitest";
import { DEFAULT_EXPENSE_BASIS, EXPENSE_BASES, parseExpenseBasis } from "../../planning/expense-basis.js";
import { resolveStoredAssumptions } from "../../planning/assumption-resolution.js";
import { DEFAULT_PROJECTION_ASSUMPTIONS } from "../../planning/projection-defaults.js";

// ── 1 · The enum ──

describe("expense-basis.ts — the two bases, and no third", () => {
  it("is TRAILING then BUDGET, and the default is today's behaviour", () => {
    expect(EXPENSE_BASES).toEqual(["TRAILING", "BUDGET"]);
    expect(DEFAULT_EXPENSE_BASIS).toBe("TRAILING");
  });

  it("parses case-insensitively and REFUSES anything else — never a default", () => {
    expect(parseExpenseBasis("BUDGET")).toBe("BUDGET");
    expect(parseExpenseBasis(" budget ")).toBe("BUDGET");
    expect(parseExpenseBasis("trailing")).toBe("TRAILING");
    expect(parseExpenseBasis("x")).toBeNull();
    expect(parseExpenseBasis("")).toBeNull();
    expect(parseExpenseBasis(3)).toBeNull();
    expect(parseExpenseBasis(null)).toBeNull();
    expect(parseExpenseBasis(undefined)).toBeNull();
  });
});

function row(over: { expenseBasis?: string | null; currentAnnualSpendingOverride?: number | null } = {}) {
  return {
    ...DEFAULT_PROJECTION_ASSUMPTIONS,
    returnPosture: "EXPECTED",
    allocationStrategy: null,
    allocationMix: null,
    debtExtraMonthly: 0,
    debtOrder: "AVALANCHE",
    expenseBasis: "TRAILING",
    currentAnnualSpendingOverride: null,
    ...over,
  };
}

describe("resolveStoredAssumptions — expenseBasis", () => {
  it("a household that has stated nothing runs on TRAILING", () => {
    expect(resolveStoredAssumptions(null).expenseBasis).toBe("TRAILING");
    expect(resolveStoredAssumptions(undefined).expenseBasis).toBe("TRAILING");
  });

  it("reads the stored column, and an UNREADABLE stored value falls back to TRAILING rather than throwing", () => {
    expect(resolveStoredAssumptions(row({ expenseBasis: "BUDGET" })).expenseBasis).toBe("BUDGET");
    expect(resolveStoredAssumptions(row({ expenseBasis: "NOPE" })).expenseBasis).toBe("TRAILING");
    expect(resolveStoredAssumptions(row({ expenseBasis: null })).expenseBasis).toBe("TRAILING");
  });

  it("the URL wins over the stored row", () => {
    expect(
      resolveStoredAssumptions(row({ expenseBasis: "TRAILING" }), { expenseBasis: "BUDGET" })
        .expenseBasis,
    ).toBe("BUDGET");
    expect(
      resolveStoredAssumptions(row({ expenseBasis: "BUDGET" }), { expenseBasis: "TRAILING" })
        .expenseBasis,
    ).toBe("TRAILING");
    // An absent key is "as stored".
    expect(resolveStoredAssumptions(row({ expenseBasis: "BUDGET" }), {}).expenseBasis).toBe(
      "BUDGET",
    );
    expect(
      resolveStoredAssumptions(row({ expenseBasis: "BUDGET" }), { expenseBasis: null })
        .expenseBasis,
    ).toBe("BUDGET");
  });

  it("a basis explored AWAY from the stored one drops the stored spending override for that run", () => {
    const stored = row({ expenseBasis: "TRAILING", currentAnnualSpendingOverride: 72_000 });
    // No exploration: the typed figure stands.
    expect(resolveStoredAssumptions(stored).currentAnnualSpending).toBe(72_000);
    // The SAME basis explored: still stands — nothing moved.
    expect(
      resolveStoredAssumptions(stored, { expenseBasis: "TRAILING" }).currentAnnualSpending,
    ).toBe(72_000);
    // A DIFFERENT basis: the typed figure belongs to the stored basis; dropped.
    expect(
      resolveStoredAssumptions(stored, { expenseBasis: "BUDGET" }).currentAnnualSpending,
    ).toBeNull();
    // …and the other way round, off a stored BUDGET.
    const storedBudget = row({ expenseBasis: "BUDGET", currentAnnualSpendingOverride: 60_000 });
    expect(
      resolveStoredAssumptions(storedBudget, { expenseBasis: "TRAILING" }).currentAnnualSpending,
    ).toBeNull();
    expect(resolveStoredAssumptions(storedBudget).currentAnnualSpending).toBe(60_000);
  });

  it("a URL `spending` STILL applies under a moved basis: the household is typing", () => {
    const stored = row({ expenseBasis: "TRAILING", currentAnnualSpendingOverride: 72_000 });
    expect(
      resolveStoredAssumptions(stored, { expenseBasis: "BUDGET", currentAnnualSpending: 65_000 })
        .currentAnnualSpending,
    ).toBe(65_000);

    expect(
      resolveStoredAssumptions(stored, { expenseBasis: "TRAILING", currentAnnualSpending: null })
        .currentAnnualSpending,
    ).toBeNull();
  });
});
