/**
 * What the plan spends on — trailing, or the budget.
 *
 * > *"we could have the optionality for users to use trailing expense numbers > or their
 * budget expense numbers to do their projections on the expense > side.
 */

export const EXPENSE_BASES = ["TRAILING", "BUDGET"] as const;

export type ExpenseBasisKey = (typeof EXPENSE_BASES)[number];

/** Today's behaviour, stated. */
export const DEFAULT_EXPENSE_BASIS: ExpenseBasisKey = "TRAILING";

/** Read an unknown value as a basis, or `null`. A rejection, never a default. */
export function parseExpenseBasis(raw: unknown): ExpenseBasisKey | null {
  if (typeof raw !== "string") return null;
  const upper = raw.trim().toUpperCase();
  return (EXPENSE_BASES as readonly string[]).includes(upper)
    ? (upper as ExpenseBasisKey)
    : null;
}
