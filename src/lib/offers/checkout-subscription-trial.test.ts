import { describe, expect, it } from "vitest";
import type { ClientOfferItem } from "@/lib/database/phase1-types";
import { resolveCheckoutDiscountsForStage } from "@/lib/offers/checkout-subscription-trial";
import {
  firstCycleDiscountMetadata,
  recurringMonthlyDiscountMetadata,
} from "@/lib/offers/discount-scope";

function discountItem(
  overrides: Partial<ClientOfferItem> & Pick<ClientOfferItem, "metadata">,
): ClientOfferItem {
  return {
    id: overrides.id ?? crypto.randomUUID(),
    offer_id: "offer-1",
    tenant_id: "tenant-1",
    item_type: "discount",
    name: overrides.name ?? "Discount",
    description: null,
    quantity: 1,
    unit_amount_cents: overrides.unit_amount_cents ?? 1000,
    billing_type: "one_time",
    billing_interval: null,
    billing_interval_count: 1,
    discount_type: "amount",
    discount_amount_cents: overrides.unit_amount_cents ?? 1000,
    discount_percent: null,
    discount_duration_type: "once",
    discount_duration_months: null,
    stripe_product_id: null,
    stripe_price_id: null,
    stripe_coupon_id: overrides.stripe_coupon_id ?? "coupon_test",
    is_optional: false,
    is_selected: true,
    sort_order: 0,
    metadata: overrides.metadata,
    ...overrides,
  };
}

describe("resolveCheckoutDiscountsForStage", () => {
  it("uses subscription trial when recurring and first-payment coupons coexist", () => {
    const plan: ClientOfferItem = {
      id: "plan",
      offer_id: "offer-1",
      tenant_id: "tenant-1",
      item_type: "base_plan",
      name: "Launch",
      description: null,
      quantity: 1,
      unit_amount_cents: 19900,
      billing_type: "recurring",
      billing_interval: "month",
      billing_interval_count: 1,
      discount_type: null,
      discount_amount_cents: null,
      discount_percent: null,
      discount_duration_type: null,
      discount_duration_months: null,
      stripe_product_id: "prod",
      stripe_price_id: "price",
      stripe_coupon_id: null,
      is_optional: false,
      is_selected: true,
      sort_order: 0,
      metadata: { plan_key: "launch" },
    };

    const items = [
      plan,
      discountItem({
        id: "recurring",
        name: "Monthly discount",
        unit_amount_cents: 2000,
        stripe_coupon_id: "coupon_recurring",
        discount_duration_type: "forever",
        metadata: recurringMonthlyDiscountMetadata(),
      }),
      discountItem({
        id: "first",
        name: "First payment discount",
        unit_amount_cents: 17900,
        stripe_coupon_id: "coupon_first",
        metadata: firstCycleDiscountMetadata(),
      }),
    ];

    const resolved = resolveCheckoutDiscountsForStage({
      items,
      stageIndex: 0,
      stageCadence: "month",
    });

    expect(resolved).toEqual({
      couponId: "coupon_recurring",
      subscriptionTrialDays: 30,
    });
  });
});