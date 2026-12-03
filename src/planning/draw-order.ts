/** The four drawable pools, by their `WithdrawalByPool` / `DrawnByPool` field name. */
export type DrawPoolKey = "cash" | "taxable" | "taxDeferred" | "taxExempt";

/** One step of the draw: which pool, and what a household calls it. */
export interface DrawStep {
  /** The `WithdrawalByPool` field this step empties. */
  readonly pool: DrawPoolKey;
  /** The household's word for it. `taxExempt` reads Roth. */
  readonly word: string;
}

export const HOUSEHOLD_DRAW_ORDER: readonly DrawStep[] = [
  { pool: "cash", word: "cash" },
  { pool: "taxable", word: "taxable" },
  { pool: "taxDeferred", word: "tax-deferred" },
  { pool: "taxExempt", word: "Roth" },
] as const;
