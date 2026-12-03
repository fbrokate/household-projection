/**
 * What a lotted line is — The roles the engine reads. The line-role table and its classifiers,
 * split out of `exit-line-refusals.ts` so the Monte Carlo engine's source closure reaches them
 * WITHOUT reaching the refusals' words: the engine, the cost lines and the tax readers import
 * from HERE; the writers' and the preview's refusals stay in `exit-line-refusals.ts`, which
 * imports this module and never the reverse.
 */

export interface ExitRefusalLine {
  readonly id?: string | null;
  readonly kind?: string;
  readonly exitPayment?: string | null;
  readonly namesLot?: boolean | null;
  readonly equityLotId?: string | null;

  readonly incomeType?: string | null;
}

export type LotLineRole =
  | "SALE"
  | "PAY_CASH"
  | "PAY_DELIVERED"
  | "EXERCISE_COST"
  | "INSTALLMENT"
  | "BUYER_STOCK"
  | "TENDER";

export type LotKindName = "BOUGHT" | "FOUNDER_STOCK" | "ISO" | "NSO" | "RSU" | "UNKNOWN";

export type ExitPaymentKind = "CLOSING_CASH" | "BUYER_STOCK" | "ESCROW" | "EARN_OUT" | "TENDER";

export interface LotLineRoleRow {
  readonly role: LotLineRole;
  readonly kind: "ONE_OFF_INFLOW" | "ONE_OFF_COST";
  /** The exit payments the role reads; `null` = the line states none. */
  readonly exitPayment: readonly ExitPaymentKind[] | null;
  /** The income type the line states; `null` = none (a gain, never wages). */
  readonly incomeType: "W2_SALARY" | null;

  readonly open: boolean;

  readonly lotKinds?: readonly LotKindName[];
}

export const LOT_LINE_ROLES: readonly LotLineRoleRow[] = [
  // OPEN: read by `saleGainsOfRow` (projection-engine.ts). An orphan's $0 is the cautious side
  // for proceeds; its edit is refused 422. Every lot kind can be sold: the basis by kind is
  // `lotBasisForShares`'s.
  { role: "SALE", kind: "ONE_OFF_INFLOW", exitPayment: ["CLOSING_CASH"], incomeType: null, open: true, lotKinds: ["BOUGHT", "FOUNDER_STOCK", "ISO", "NSO", "RSU", "UNKNOWN"] },

  { role: "PAY_CASH", kind: "ONE_OFF_INFLOW", exitPayment: ["CLOSING_CASH"], incomeType: "W2_SALARY", open: true, lotKinds: ["RSU", "NSO", "ISO"] },

  { role: "PAY_DELIVERED", kind: "ONE_OFF_INFLOW", exitPayment: null, incomeType: "W2_SALARY", open: true, lotKinds: ["RSU", "NSO", "FOUNDER_STOCK"] },

  { role: "EXERCISE_COST", kind: "ONE_OFF_COST", exitPayment: null, incomeType: null, open: true, lotKinds: ["ISO", "NSO"] },

  { role: "INSTALLMENT", kind: "ONE_OFF_INFLOW", exitPayment: ["ESCROW", "EARN_OUT"], incomeType: null, open: true, lotKinds: ["BOUGHT", "FOUNDER_STOCK", "NSO", "RSU", "UNKNOWN"] },

  { role: "BUYER_STOCK", kind: "ONE_OFF_INFLOW", exitPayment: ["BUYER_STOCK"], incomeType: null, open: true, lotKinds: ["BOUGHT", "FOUNDER_STOCK", "ISO", "NSO", "RSU"] },

  { role: "TENDER", kind: "ONE_OFF_INFLOW", exitPayment: ["TENDER"], incomeType: null, open: true, lotKinds: ["BOUGHT", "FOUNDER_STOCK", "ISO", "NSO", "RSU", "UNKNOWN"] },
];

export const LOT_LINE_ROLE_FIELDS = ["equityLotId", "namesLot", "exitPayment"] as const;

/**
 * The kinds a lot may ride on — derived from the role table, never stated: the kinds some role
 * names (`ONE_OFF_INFLOW`, `ONE_OFF_COST`). Whether a role on that kind is OPEN is the role's
 * question, not this set's. Every other reader of lines (`milestone-loans.ts`,
 * `household-separation.ts`, the work-pay fold) never sees a lot or an orphan, because no
 * other kind can carry one.
 */
export const LOT_LINE_KINDS: ReadonlySet<string> = new Set(LOT_LINE_ROLES.map((r) => r.kind));

/** A line that states a lot, the lot marker, or an exit payment. */
export function isLottedLine(l: ExitRefusalLine): boolean {
  return l.equityLotId != null || l.namesLot === true || l.exitPayment != null;
}

/** Every `LOT_LINE_ROLES` row a line's shape matches (kind, exit payment, income type). */
export function lotLineRolesOf(l: ExitRefusalLine): LotLineRole[] {
  const pays = l.exitPayment ?? null;
  return LOT_LINE_ROLES.filter(
    (r) =>
      l.kind === r.kind &&
      (r.exitPayment == null ? pays == null : pays != null && (r.exitPayment as readonly string[]).includes(pays)) &&
      (l.incomeType ?? null) === r.incomeType,
  ).map((r) => r.role);
}

/**
 * What a lotted line is — the one `LOT_LINE_ROLES` row its shape matches, open or closed;
 * `null` when none does. Pure classification: it says nothing about the lot's presence. THROWS
 * on an ambiguous table — a shape two readers would both tax is a defect in the table, never a
 * choice.
 */
export function lotLineRole(l: ExitRefusalLine): LotLineRole | null {
  const roles = lotLineRolesOf(l);
  if (roles.length > 1) throw new Error(`LOT_LINE_ROLES is ambiguous: ${roles.join(", ")}`);
  return roles[0] ?? null;
}

export function isExerciseCostLine(l: ExitRefusalLine): boolean {
  return isLottedLine(l) && lotLineRole(l) === "EXERCISE_COST";
}

/** The income types a `ONE_OFF_INFLOW` may state: wages only. */
export const ONE_OFF_INCOME_TYPES: ReadonlySet<string> = new Set(["W2_SALARY"]);

/** A typed one-off pay line — a vest, an exercise's spread, a cash-out, a signing bonus. */
export function isOneOffPayLine(l: ExitRefusalLine): boolean {
  return l.kind === "ONE_OFF_INFLOW" && l.incomeType != null && ONE_OFF_INCOME_TYPES.has(l.incomeType);
}

/** What a pay line puts in cash. */
export type PayLineCash =
  /** Cash: the buyer cashing the lot out (PAY_CASH), or an unlotted bonus. */
  | "PAID"
  /** Shares delivered (PAY_DELIVERED, lotted): no cash beyond the withholding the shares paid. */
  | "DELIVERED"

  | "NONE";

/** The one cash rule of a pay line. */
export function payLineCashOf(l: ExitRefusalLine): PayLineCash | null {
  if (!isOneOffPayLine(l)) return null;
  if (l.namesLot === true && l.equityLotId == null) return "NONE";
  return isLottedLine(l) && lotLineRole(l) === "PAY_DELIVERED" ? "DELIVERED" : "PAID";
}
