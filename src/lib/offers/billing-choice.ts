import type { OfferTotals } from "@/lib/offers/calculate-totals";

/** Annual prepay is 12 months of service for the price of 11. */
export function annualPrepayCents(monthlyCents: number): number {
  return Math.max(0, monthlyCents) * 11;
}

/** Customer can choose annual prepay when the proposal is monthly and has no separate annual line. */
export function offerSupportsAnnualPrepay(totals: OfferTotals): boolean {
  return totals.recurring_total_cents > 0 && totals.annual_recurring_total_cents === 0;
}

export const ANNUAL_PREPAY_NOTE = "12 months for the price of 11";
