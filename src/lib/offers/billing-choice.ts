import type { OfferTotals } from "@/lib/offers/calculate-totals";

/** Annual prepay is 12 months of service for the price of 11. */
export function annualPrepayCents(monthlyCents: number): number {
  return Math.max(0, monthlyCents) * 11;
}

/** Customer can choose annual prepay when the proposal is monthly and has no separate annual line. */
export function offerSupportsAnnualPrepay(totals: OfferTotals): boolean {
  return totals.recurring_total_cents > 0 && totals.annual_recurring_total_cents === 0;
}

export const MONTHLY_CANCELLATION_POLICY =
  "If you pay monthly, you may cancel at any time. Cancellation takes effect at the end of the current month. Service continues through that month.";

export const ANNUAL_CANCELLATION_POLICY =
  "If you pay annually, you may cancel at any time. Cancellation takes effect at the end of the annual term. Service continues through that year.";

export const ANNUAL_PREPAY_NOTE =
  "Annual prepay is 12 months of service for the price of 11 (one month free).";
