import { resolveTaxBasis } from "../../../tax/tax-basis.js";
import type { TaxBasis, TaxBasisFilingStatus } from "../../../types/tax-basis.js";

export function statedTaxBasis(
  filingStatus: TaxBasisFilingStatus,
  stateCode: string | null,
  cityCode: string | null = null,
): TaxBasis {
  return resolveTaxBasis({
    taxFilingStatus: filingStatus,
    taxState: stateCode,
    taxCity: cityCode,
    members: [],
    plansMarriage: false,
    now: new Date("2026-01-01T00:00:00Z"),
  });
}
