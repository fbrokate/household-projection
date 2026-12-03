/** How much of the taxable pool's opening basis we actually measured. */
export type TaxableBasisSource = "HOLDINGS" | "PARTIAL" | "ASSUMED" | "NO_POOL";

/** One position inside a taxable account. */
export interface BasisHolding {
  /** Market value of the position. Non-positive values are ignored. */
  readonly value: number;
  /** Institution-reported cost basis. `null` is the ordinary case. */
  readonly costBasis: number | null;

  readonly isCash: boolean;
}

/**
 * One taxable account: the BALANCE the projection pool is built from, and the positions the
 * ratio is measured over. The two are deliberately separate — see the header on why dollars
 * must not cross between them.
 */
export interface BasisAccount {
  readonly label: string;
  /** Latest `BalanceSnapshot`. This is what actually reaches the pool. */
  readonly balance: number;
  readonly holdings: readonly BasisHolding[];
}

export interface TaxableBasis {
  /**
   * Opening basis as a share of the taxable pool. `1` means "we are not charging a gain on
   * what you already hold". Can exceed 1 when the household holds positions at a loss.
   */
  readonly ratio: number;
  readonly source: TaxableBasisSource;
  /** Share of the pool whose basis was measured rather than assumed. 0–1. */
  readonly coverage: number;
}

/** A pool with nothing in it: ratio 1 (nothing to charge), and nothing to know. */
const NO_POOL: TaxableBasis = Object.freeze({
  ratio: 1,
  source: "NO_POOL",
  coverage: 0,
});

const COVERAGE_EPSILON = 1e-9;

/**
 * The opening basis ratio for a household's taxable pool.
 *
 * Per account: positions with a known basis contribute that basis, cash contributes its own
 * value, and everything else enters at 1.0. The account's ratio is then weighted by its
 * BALANCE — never by its holdings value — so the result applies cleanly to the pool the engine
 * actually compounds.
 */
export function resolveTaxableBasis(
  accounts: readonly BasisAccount[],
): TaxableBasis {
  let totalBalance = 0;
  let basisDollars = 0;
  let coveredBalance = 0;

  for (const account of accounts) {
    if (!(account.balance > 0)) continue;
    totalBalance += account.balance;

    let holdingsValue = 0;
    let knownBasis = 0;
    let coveredValue = 0;

    for (const holding of account.holdings) {
      if (!(holding.value > 0)) continue;
      holdingsValue += holding.value;
      if (holding.isCash) {
        knownBasis += holding.value;
        coveredValue += holding.value;
      } else if (holding.costBasis != null) {
        // A negative basis is not a thing. Clamp rather than let a bad row manufacture a gain
        // larger than the position.
        knownBasis += Math.max(0, holding.costBasis);
        coveredValue += holding.value;
      }
      // Otherwise: uncovered. Folded in below at 1.0 — the refusal to guess.
    }

    if (holdingsValue <= 0) {
      // No positions we can see. The whole account refuses to guess.
      basisDollars += account.balance;
      continue;
    }

    const uncoveredValue = holdingsValue - coveredValue;
    const accountRatio = (knownBasis + uncoveredValue) / holdingsValue;
    basisDollars += account.balance * accountRatio;
    coveredBalance += account.balance * (coveredValue / holdingsValue);
  }

  if (totalBalance <= 0) return NO_POOL;

  const ratio = basisDollars / totalBalance;
  const coverage = coveredBalance / totalBalance;
  const source: TaxableBasisSource =
    coverage >= 1 - COVERAGE_EPSILON
      ? "HOLDINGS"
      : coverage > COVERAGE_EPSILON
        ? "PARTIAL"
        : "ASSUMED";

  return { ratio, source, coverage };
}
