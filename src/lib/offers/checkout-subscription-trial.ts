import type { ClientOfferItem } from "@/lib/database/phase1-types";
import type { BillingInterval } from "@/lib/offers/billing-cadence";
import {
  selectFirstCycleCheckoutCouponId,
  selectRecurringCheckoutCouponId,
} from "@/lib/offers/checkout-discount";
import { calculateOfferTotals } from "@/lib/offers/calculate-totals";
import {
  DISCOUNT_SCOPE,
  discountScopeFromMetadata,
} from "@/lib/offers/discount-scope";

function firstCycleDiscountAmountCents(items: ClientOfferItem[]): number {
  return items
    .filter(
      (item) =>
        item.is_selected &&
        (item.item_type === "discount" || item.item_type === "credit") &&
        discountScopeFromMetadata(item) === DISCOUNT_SCOPE.FIRST_CYCLE,
    )
    .reduce((sum, item) => sum + item.quantity * item.unit_amount_cents, 0);
}

/**
 * Stripe Checkout allows one coupon per session. When a proposal has both an
 * ongoing monthly discount and a first-cycle waiver, apply the monthly coupon
 * and defer the first cycle with a subscription trial on the monthly stage.
 */
export function resolveCheckoutDiscountsForStage(args: {
  items: ClientOfferItem[];
  stageIndex: number;
  stageCadence: BillingInterval | null;
}): { couponId: string | null; subscriptionTrialDays?: number } {
  const recurringCouponId =
    args.stageCadence === "month"
      ? selectRecurringCheckoutCouponId(args.items)
      : null;
  const firstCycleCouponId =
    args.stageIndex === 0
      ? selectFirstCycleCheckoutCouponId(args.items)
      : null;

  if (recurringCouponId && firstCycleCouponId) {
    if (args.stageCadence !== "month") {
      throw new Error(
        "Combined monthly and first-payment discounts are only supported on the monthly checkout stage.",
      );
    }

    const totals = calculateOfferTotals(args.items);
    const firstCycleAmount = firstCycleDiscountAmountCents(args.items);
    if (firstCycleAmount < totals.recurring_total_cents) {
      throw new Error(
        "With an ongoing monthly discount, the first-payment discount must cover the full first monthly cycle (match Final MRR), or remove one discount. For partial promos, use Proposal Only billing.",
      );
    }

    return {
      couponId: recurringCouponId,
      subscriptionTrialDays: 30,
    };
  }

  return {
    couponId: recurringCouponId ?? firstCycleCouponId,
  };
}