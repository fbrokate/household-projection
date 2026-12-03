/** The exit-line rules — the pure module every writer calls. */
import { describe, it, expect } from "vitest";
import {
  LOT_LINE_KINDS,
  LOT_LINE_ROLES,
  ONE_OFF_INCOME_TYPES,
  isOneOffPayLine,
  payLineCashOf,
  lotLineRole,
  lotLineRolesOf,
  type ExitRefusalLine,
  type LotLineRole,
} from "../../planning/exit-line-roles.js";

const LOT = { equityLotId: "lot-1", namesLot: true } as const;



const OPEN_ROLES: readonly LotLineRole[] = ["SALE", "PAY_CASH", "PAY_DELIVERED", "EXERCISE_COST", "INSTALLMENT", "BUYER_STOCK", "TENDER"];

describe("every role row not yet opened by its rule is CLOSED, and its exemplar is that role", () => {
  it("the open rows are exactly the landed readers'", () => {
    expect(LOT_LINE_ROLES.filter((r) => r.open).map((r) => r.role)).toEqual(OPEN_ROLES);
  });
});

describe("the pay line's cash rule", () => {
  const vest: ExitRefusalLine = { kind: "ONE_OFF_INFLOW", incomeType: "W2_SALARY", equityLotId: "lot-1", namesLot: true };
  it("a lotted vest (PAY_DELIVERED) is DELIVERED — no cash", () => {
    expect(payLineCashOf(vest)).toBe("DELIVERED");
  });
  it("the buyer's cash-out (PAY_CASH) is PAID", () => {
    expect(payLineCashOf({ ...vest, exitPayment: "CLOSING_CASH" })).toBe("PAID");
  });
  it("an UNLOTTED W2 one-off (a signing bonus) has PAY_DELIVERED's shape and is PAID", () => {
    const bonus: ExitRefusalLine = { kind: "ONE_OFF_INFLOW", incomeType: "W2_SALARY" };
    expect(lotLineRolesOf(bonus)).toEqual(["PAY_DELIVERED"]);
    expect(payLineCashOf(bonus)).toBe("PAID");
  });
  it("an orphaned pay line (lot gone, marker kept) is still pay, with no cash", () => {
    expect(isOneOffPayLine({ ...vest, equityLotId: null })).toBe(true);
    expect(payLineCashOf({ ...vest, equityLotId: null })).toBe("NONE");
  });
  it("a line that is no one-off pay has no pay cash rule", () => {
    expect(payLineCashOf({ kind: "MONTHLY_INCOME", incomeType: "W2_SALARY" })).toBeNull();
    expect(payLineCashOf({ kind: "ONE_OFF_INFLOW", exitPayment: "CLOSING_CASH", equityLotId: "lot-1", namesLot: true })).toBeNull();
    expect(ONE_OFF_INCOME_TYPES).toEqual(new Set(["W2_SALARY"]));
  });
});

describe("the EXERCISE_COST row reads ISO and NSO lots only", () => {
  it("the row states {ISO, NSO} — written by hand", () => {
    expect(LOT_LINE_ROLES.find((r) => r.role === "EXERCISE_COST")!.lotKinds).toEqual(["ISO", "NSO"]);
  });
});

describe("the role table is unambiguous — every cell of kind × exitPayment × incomeType has at most one role (item 4)", () => {
  const KINDS = [
    "ONE_OFF_COST",
    "ONE_OFF_INFLOW",
    "MONTHLY_EXPENSE",
    "MONTHLY_INCOME",
    "INCOME_SHARE",
    "SPENDING_SHARE",
    "ASSET_CHANGE",
    "LIABILITY_CHANGE",
    "OBSERVED_SPEND_OFFSET",
    "LIABILITY_PAYOFF",
    "ASSET_SPLIT",
  ];
  const PAYS = [null, "CLOSING_CASH", "BUYER_STOCK", "ESCROW", "EARN_OUT", "TENDER"];
  const TYPES = [null, "W2_SALARY", "OTHER"];
  it("no cell matches two rows, and every row is reached by some cell", () => {
    const reached = new Set<string>();
    for (const kind of KINDS)
      for (const exitPayment of PAYS)
        for (const incomeType of TYPES) {
          const roles = lotLineRolesOf({ kind, exitPayment, incomeType, ...LOT });
          expect(roles.length, `${kind}/${exitPayment}/${incomeType}`).toBeLessThanOrEqual(1);
          roles.forEach((r) => reached.add(r));
        }
    expect([...reached].sort()).toEqual([...new Set(LOT_LINE_ROLES.map((r) => r.role))].sort());
  });
  it("a non-pay role with an exit payment never takes an income type (wages never land in a gain role)", () => {
    for (const exitPayment of ["BUYER_STOCK", "ESCROW", "EARN_OUT", "TENDER"]) {
      for (const incomeType of ["W2_SALARY", "OTHER"]) {
        expect(lotLineRole({ kind: "ONE_OFF_INFLOW", exitPayment, incomeType, ...LOT }), `${exitPayment}/${incomeType}`).toBeNull();
      }
    }
  });
});

describe("is DERIVED from the role table, never stated", () => {
  it("`LOT_LINE_KINDS` is exactly the kinds the role rows name", () => {
    expect([...LOT_LINE_KINDS].sort()).toEqual([...new Set(LOT_LINE_ROLES.map((r) => r.kind))].sort());
    expect([...LOT_LINE_KINDS].sort()).toEqual(["ONE_OFF_COST", "ONE_OFF_INFLOW"]);
  });
});
