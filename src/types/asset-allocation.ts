/** Portfolio weights by broad asset class. Each is 0–1 and the five sum to 1. */
export interface AssetAllocation {
  equities: number;
  fixedIncome: number;
  realEstate: number;
  cash: number;
  other: number;
}
