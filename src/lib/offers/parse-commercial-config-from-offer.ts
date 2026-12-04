import type { CommercialOfferConfig } from "@/lib/catalog/commercial-config-validation";
import type { ClientOffer, ClientOfferItem } from "@/lib/database/phase1-types";
import {
  isIncludedSetupItem,
  isPaidAddOnItem,
  isPlanInclusionItem,
  isPlatformComponentItem,
  platformPricingModeFromItem,
} from "@/lib/offers/offer-item-metadata";
import {
  hasManagedCommercialPricing,
  isManagedCommercialOfferItem,
} from "@/lib/offers/managed-commercial-items";
import {
  DISCOUNT_SCOPE,
  discountScopeFromMetadata,
} from "@/lib/offers/discount-scope";
import type { PlatformPricingMode } from "@/lib/offers/offer-item-metadata";

function configuredPricingMode(item: ClientOfferItem): PlatformPricingMode {
  const stored = item.metadata?.pricing_mode;
  if (
    stored === "included" ||
    stored === "one_time" ||
    stored === "monthly" ||
    stored === "annual"
  ) {
    return stored;
  }
  if (item.billing_type === "one_time") return "one_time";
  return item.billing_interval === "year" ? "annual" : "monthly";
}

export function parseCommercialConfigFromOffer(
  offer: Pick<ClientOffer, "plan_inclusions" | "setup_inclusions">,
  items: ClientOfferItem[],
): CommercialOfferConfig | null {
  if (!hasManagedCommercialPricing(items)) {
    return null;
  }

  const basePlan = items.find(
    (item) =>
      item.item_type === "base_plan" &&
      typeof item.metadata?.plan_key === "string",
  );
  const planKey = String(basePlan?.metadata?.plan_key ?? "launch");
  const monthlyPriceDollars = basePlan
    ? basePlan.unit_amount_cents / 100
    : 0;

  const platformItems = items.filter(isPlatformComponentItem);

  const productKeys = platformItems
    .filter((item) => item.metadata?.product_key !== "custom")
    .map((item) => String(item.metadata?.product_key));

  const platformComponentPricing = platformItems
    .filter((item) => item.metadata?.product_key !== "custom")
    .map((item) => ({
      productKey: String(item.metadata?.product_key),
      pricingMode: platformPricingModeFromItem(item),
      amountDollars: item.unit_amount_cents / 100,
    }));

  const customPlatformComponents = platformItems
    .filter((item) => item.metadata?.product_key === "custom")
    .map((item) => ({
      name: String(item.metadata?.custom_name ?? item.name),
      pricingMode: platformPricingModeFromItem(item),
      amountDollars: item.unit_amount_cents / 100,
    }));

  const planInclusions =
    offer.plan_inclusions && offer.plan_inclusions.length > 0
      ? [...offer.plan_inclusions]
      : items.filter(isPlanInclusionItem).map((item) => item.name);

  const setupInclusions =
    offer.setup_inclusions && offer.setup_inclusions.length > 0
      ? [...offer.setup_inclusions]
      : items.filter(isIncludedSetupItem).map((item) => item.name);

  const serviceAddOns = items
    .filter(
      (item) =>
        isPaidAddOnItem(item) && item.metadata?.product_key !== "custom",
    )
    .map((item) => ({
      productKey: String(item.metadata?.product_key),
      monthlyPriceDollars: item.unit_amount_cents / 100,
      quantity: item.quantity,
      billingType: item.billing_type,
      pricingMode: configuredPricingMode(item),
    }));

  const customServiceAddOns = items
    .filter(
      (item) =>
        isPaidAddOnItem(item) && item.metadata?.product_key === "custom",
    )
    .map((item) => ({
      name: String(item.metadata?.custom_name ?? item.name),
      description: item.description ?? "",
      monthlyPriceDollars: item.unit_amount_cents / 100,
      quantity: item.quantity,
      billingType: item.billing_type,
      pricingMode: configuredPricingMode(item),
    }));

  const setupFeeItem = items.find(
    (item) => item.item_type === "setup_fee" && isManagedCommercialOfferItem(item),
  );
  const setupFeeDollars = setupFeeItem
    ? setupFeeItem.unit_amount_cents / 100
    : 0;

  const monthlyDiscountItem = items.find(
    (item) =>
      item.item_type === "discount" &&
      isManagedCommercialOfferItem(item) &&
      discountScopeFromMetadata(item) === DISCOUNT_SCOPE.RECURRING,
  );
  const firstCycleDiscountItem = items.find(
    (item) =>
      item.item_type === "discount" &&
      isManagedCommercialOfferItem(item) &&
      discountScopeFromMetadata(item) === DISCOUNT_SCOPE.FIRST_CYCLE,
  );
  const monthlyDiscountDollars = monthlyDiscountItem
    ? monthlyDiscountItem.unit_amount_cents / 100
    : 0;
  const monthlyDiscountDurationMonths =
    monthlyDiscountItem?.discount_duration_type === "repeating"
      ? (monthlyDiscountItem.discount_duration_months ?? 0)
      : 0;
  const firstCycleDiscountDollars = firstCycleDiscountItem
    ? firstCycleDiscountItem.unit_amount_cents / 100
    : 0;

  return {
    planKey: planKey as CommercialOfferConfig["planKey"],
    monthlyPriceDollars,
    productKeys,
    platformComponentPricing,
    serviceAddOns,
    customPlatformComponents,
    customServiceAddOns,
    setupFeeDollars,
    monthlyDiscountDollars,
    monthlyDiscountDurationMonths,
    firstCycleDiscountDollars,
    planInclusions,
    setupInclusions,
  };
}
