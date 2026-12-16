import { describe, expect, it } from "vitest";
import {
  annualPrepayCents,
  offerSupportsAnnualPrepay,
} from "@/lib/offers/billing-choice";

describe("annual prepay", () => {
  it("charges 11 months for a year of service", () => {
    expect(annualPrepayCents(10000)).toBe(110000);
    expect(annualPrepayCents(0)).toBe(0);
  });

  it("offers the choice only for monthly proposals", () => {
    expect(
      offerSupportsAnnualPrepay({
        subtotal_cents: 10000,
        discount_total_cents: 0,
        initial_total_cents: 0,
        recurring_total_cents: 10000,
        annual_recurring_total_cents: 0,
      }),
    ).toBe(true);
    expect(
      offerSupportsAnnualPrepay({
        subtotal_cents: 10000,
        discount_total_cents: 0,
        initial_total_cents: 0,
        recurring_total_cents: 10000,
        annual_recurring_total_cents: 5000,
      }),
    ).toBe(false);
  });
});
