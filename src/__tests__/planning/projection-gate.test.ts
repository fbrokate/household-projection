import { describe, it, expect } from "vitest";
import {
  licenceBasisOf,
  projectionPrerequisites,
  PREREQUISITE_FACT_IDS,
  resolveProjectionCompleteness,
  resolveProjectionGate,
  type ProjectionPrerequisites,
} from "../../planning/projection-completeness.js";
import type { ProjectionInput } from "../../planning/projection-engine.js";

const HELD: ProjectionPrerequisites = {
  earnersWithoutIncome: [],
  adultsWithoutBirthDate: [],
  earnersWithoutRetirementAge: [],
  spending: "OBSERVED",
  savings: "OBSERVED",
  earnersOnEstimatedPay: [],
  statementAccountOnFile: true,
};

describe("resolveProjectionGate — WITHHELD / STATED / OBSERVED", () => {
  it("OBSERVED when all hold and P4, P5 are observed", () => {
    expect(resolveProjectionGate(HELD)).toEqual({ licence: "OBSERVED", missing: [], statedOn: [], assumed: [], waitsOn: null });
  });
  it("STATED when any earner's counted pay includes an estimate", () => {
    expect(resolveProjectionGate({ ...HELD, earnersOnEstimatedPay: ["b"] })).toEqual({
      licence: "STATED",
      missing: [],
      statedOn: ["earner_income"],
      assumed: [],
      waitsOn: null,
    });
  });
  it("STATED when all hold and P4 or P5 holds only on an estimate", () => {
    expect(resolveProjectionGate({ ...HELD, spending: "STATED" })).toEqual({
      licence: "STATED",
      missing: [],
      statedOn: ["stated_spending"],
      assumed: [],
      waitsOn: null,
    });
    expect(resolveProjectionGate({ ...HELD, savings: "STATED" }).licence).toBe("STATED");
  });
  it("WITHHELD when any prerequisite the draw needs is missing — names every one, P1 P2 P4 P5; P3 is ASSUMED", () => {
    const g = resolveProjectionGate({
      earnersWithoutIncome: ["a"],
      adultsWithoutBirthDate: ["a"],
      earnersWithoutRetirementAge: ["a"],
      spending: "ABSENT",
      savings: "ABSENT",
      earnersOnEstimatedPay: [],
      statementAccountOnFile: false,
    });
    expect(g.licence).toBe("WITHHELD");
    const { P3, ...drawn } = PREREQUISITE_FACT_IDS;
    expect(g.missing).toEqual(Object.values(drawn));
    expect(g.assumed).toEqual([P3]);

    expect(g.waitsOn).toBe(PREREQUISITE_FACT_IDS.P2);
  });
});

describe("licenceBasisOf — the one basis predicate for P4 and P5", () => {
  it("P5 keys on the rung: an estimate is STATED; a MANUAL, legacy or linked balance is not", () => {
    expect(licenceBasisOf("savings", "STATED", "STATED_ESTIMATE")).toBe("STATED");
    // The presence source labels a counted MANUAL balance basis "STATED" — the gate must not read that field.
    expect(licenceBasisOf("savings", "STATED", "MANUAL")).toBe("OBSERVED");
    expect(licenceBasisOf("savings", "OBSERVED", "PLAID")).toBe("OBSERVED");
    expect(licenceBasisOf("savings", "YIELDED", "PLAID")).toBe("OBSERVED");
    expect(licenceBasisOf("savings", "ABSENT", null)).toBe("ABSENT");
  });
  it("P4 is STATED whenever nothing is observed — an estimate, a budget or the dial", () => {
    expect(licenceBasisOf("spending", "STATED", "STATED_ESTIMATE")).toBe("STATED");
    expect(licenceBasisOf("spending", "STATED", "MANUAL")).toBe("STATED");
    expect(licenceBasisOf("spending", "STATED", "USER_OVERRIDE")).toBe("STATED");
    expect(licenceBasisOf("spending", "OBSERVED", "CSV_IMPORT")).toBe("OBSERVED");
    expect(licenceBasisOf("spending", "YIELDED", "PLAID")).toBe("OBSERVED");
  });
});

describe("projectionPrerequisites — who is an earner", () => {
  const source = {
    pay: { a: { basis: "ABSENT" }, b: { basis: "ABSENT" } },
    dateOfBirth: { a: { basis: "STATED" }, b: { basis: "STATED" } },
    retirementAge: { a: { basis: "ABSENT" }, b: { basis: "ABSENT" } },
    spending: { basis: "OBSERVED" as const, carriedBy: "CSV_IMPORT" },
    savings: { basis: "STATED" as const, carriedBy: "MANUAL" },
  };
  it("a RETIRED or NOT_EMPLOYED adult needs no pay and no retirement age", () => {
    const p = projectionPrerequisites(source, [
      { id: "a", employmentStatus: "RETIRED", statedIncome: null, payByEstimate: false },
      { id: "b", employmentStatus: "NOT_EMPLOYED", statedIncome: null, payByEstimate: false },
    ], true);
    expect(p.earnersWithoutIncome).toEqual([]);
    expect(p.earnersWithoutRetirementAge).toEqual([]);
    expect(resolveProjectionGate(p).licence).toBe("OBSERVED");
  });
  it("an adult with no stated work status IS an earner — nothing says they are not working", () => {
    const p = projectionPrerequisites(source, [{ id: "a", employmentStatus: null, statedIncome: null, payByEstimate: false }], true);
    expect(p.earnersWithoutIncome).toEqual(["a"]);
    expect(p.earnersWithoutRetirementAge).toEqual(["a"]);
  });
  it("a stated income on the plan (what the engine projects on) carries P1", () => {
    const p = projectionPrerequisites(source, [{ id: "a", employmentStatus: "EMPLOYED", statedIncome: 90_000, payByEstimate: false }], true);
    expect(p.earnersWithoutIncome).toEqual([]);
  });
});

describe("resolveProjectionCompleteness reads the gate", () => {
  const input = (prerequisites?: ProjectionPrerequisites) =>
    ({
      members: [{ currentAge: 40, ssBenefitMonthly: 0, incomeSources: [] }],
      snapshot: { totalAssets: 0, totalLiabilities: 0, currentAnnualSpending: 60_000, currentAnnualIncome: 0 },
      ...(prerequisites ? { prerequisites } : {}),
    }) as unknown as ProjectionInput;

  it("a missing prerequisite is CANNOT_PROJECT and WITHHELD together", () => {
    const c = resolveProjectionCompleteness(input({ ...HELD, adultsWithoutBirthDate: ["a"] }));
    expect(c.basis).toBe("CANNOT_PROJECT");
    expect(c.licence).toBe("WITHHELD");
    expect(c.missingRequired).toEqual(["member_date_of_birth"]);
  });
  it("one typed spending figure no longer satisfies `connected_accounts`", () => {
    const c = resolveProjectionCompleteness(
      input({ ...HELD, spending: "STATED", savings: "STATED", statementAccountOnFile: false }),
    );
    expect(c.licence).toBe("STATED");
    expect(c.missingImproving).toEqual(expect.arrayContaining(["connected_accounts", "transaction_history"]));
  });
  it("a hand-assembled input (no prerequisites) keeps the earlier reading — undecidable facts unreported", () => {
    const c = resolveProjectionCompleteness(input());
    expect(c.missingRequired).toEqual([]);
    expect(c.licence).toBe("OBSERVED");
  });
});

describe("two adults: P1 and P2 are per person, never 'any'", () => {
  const source = {
    pay: { a: { basis: "STATED" }, b: { basis: "ABSENT" } },
    dateOfBirth: { a: { basis: "STATED" }, b: { basis: "ABSENT" } },
    retirementAge: { a: { basis: "STATED" }, b: { basis: "STATED" } },
    spending: { basis: "OBSERVED" as const, carriedBy: "PLAID" },
    savings: { basis: "OBSERVED" as const, carriedBy: "PLAID" },
  };
  const adults = [
    { id: "a", employmentStatus: "EMPLOYED", statedIncome: null, payByEstimate: false },
    { id: "b", employmentStatus: "EMPLOYED", statedIncome: null, payByEstimate: false },
  ];
  it("names the one adult with no date of birth and the one earner with no pay", () => {
    const p = projectionPrerequisites(source, adults, true);
    expect(p.adultsWithoutBirthDate).toEqual(["b"]);
    expect(p.earnersWithoutIncome).toEqual(["b"]);
  });
  it("and the gate withholds on both", () => {
    const gate = resolveProjectionGate(projectionPrerequisites(source, adults, true));
    expect(gate.licence).toBe("WITHHELD");
    expect(gate.missing).toEqual([PREREQUISITE_FACT_IDS.P1, PREREQUISITE_FACT_IDS.P2]);
  });
});
