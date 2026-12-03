/** Which loan the extra dollar goes to. */

export const DEBT_ORDERS = ["AVALANCHE", "SNOWBALL"] as const;

export type DebtOrderKey = (typeof DEBT_ORDERS)[number];

/** Today's behaviour, stated. */
export const DEFAULT_DEBT_ORDER: DebtOrderKey = "AVALANCHE";

/** Read an unknown value as an order, or `null`. A rejection, never a default. */
export function parseDebtOrder(raw: unknown): DebtOrderKey | null {
  if (typeof raw !== "string") return null;
  const upper = raw.trim().toUpperCase();
  return (DEBT_ORDERS as readonly string[]).includes(upper)
    ? (upper as DebtOrderKey)
    : null;
}
