import { NextResponse } from "next/server";
import { z } from "zod";
import { commercialOfferConfigSchema } from "@/lib/catalog/commercial-config-validation";
import { applyCommercialConfigToOffer } from "@/lib/offers/apply-commercial-config-to-offer";
import { calculateOfferTotals } from "@/lib/offers/calculate-totals";
import {
  defaultBillingForItemType,
  resolveOfferItemMetadata,
} from "@/lib/offers/build-offer-item-payload";
import { DISCOUNT_SCOPE } from "@/lib/offers/discount-scope";
import { getOfferWithItems } from "@/lib/offers/queries";
import { getCurrentProfile, isPlatformAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { TABLES } from "@/lib/supabase/tables";
import { replaceOfferFeatures } from "@/lib/offers/replace-offer-features";
import {
  proposalCanBeDeleted,
  proposalCanBeEdited,
} from "@/lib/offers/offer-lifecycle";
import { refreshSentOffer } from "@/lib/offers/refresh-sent-offer";

const itemSchema = z.object({
  itemType: z.enum([
    "base_plan",
    "setup_fee",
    "add_on",
    "product",
    "custom_service",
    "credit",
    "discount",
  ]),
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional(),
  quantity: z.number().int().positive().default(1),
  unitAmountCents: z.number().int().nonnegative(),
  billingType: z.enum(["one_time", "recurring"]),
  billingInterval: z.enum(["month", "year"]).optional(),
  billingIntervalCount: z.number().int().positive().default(1),
  discountType: z.enum(["amount", "percent"]).optional(),
  discountAmountCents: z.number().int().nonnegative().optional(),
  discountPercent: z.number().min(0).max(100).optional(),
  discountDurationType: z.enum(["once", "repeating", "forever"]).optional(),
  discountDurationMonths: z.number().int().positive().optional(),
  isOptional: z.boolean().default(false),
  isSelected: z.boolean().default(true),
  sortOrder: z.number().int().nonnegative().default(0),
  productKey: z.string().trim().min(1).optional(),
  discountScope: z
    .enum([DISCOUNT_SCOPE.RECURRING, DISCOUNT_SCOPE.FIRST_CYCLE])
    .optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const patchSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  shortSummary: z.string().trim().max(500).optional(),
  description: z.string().trim().max(5000).optional(),
  features: z
    .array(z.string().trim().min(1).max(300))
    .max(100)
    .optional(),
  requiresTermsAcceptance: z.boolean().optional(),
  billingMethod: z.enum(["stripe_checkout", "proposal_only"]).optional(),
  addItem: itemSchema.optional(),
  updateItem: itemSchema
    .extend({ id: z.string().uuid() })
    .optional(),
  deleteItemId: z.string().uuid().optional(),
  applyCommercialConfig: commercialOfferConfigSchema.optional(),
});

async function recalculateOfferTotals(offerId: string) {
  const offer = await getOfferWithItems(offerId);
  if (!offer) return;

  const totals = calculateOfferTotals(offer.items);
  const supabase = await createClient();
  await supabase
    .from(TABLES.clientOffers)
    .update(totals)
    .eq("id", offerId);
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ tenantId: string; offerId: string }> },
) {
  if (!(await isPlatformAdmin())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { offerId } = await params;
  const offer = await getOfferWithItems(offerId);
  if (!offer) {
    return NextResponse.json({ error: "Offer not found" }, { status: 404 });
  }

  return NextResponse.json({ offer });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ tenantId: string; offerId: string }> },
) {
  const profile = await getCurrentProfile();
  if (!profile || !(await isPlatformAdmin())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { tenantId, offerId } = await params;
  const parsed = patchSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const supabase = await createClient();
  const { data: existing } = await supabase
    .from(TABLES.clientOffers)
    .select("status")
    .eq("id", offerId)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Offer not found" }, { status: 404 });
  }

  if (!proposalCanBeEdited(existing.status)) {
    return NextResponse.json(
      { error: "This proposal can no longer be edited" },
      { status: 400 },
    );
  }

  if (
    existing.status !== "draft" &&
    parsed.data.billingMethod !== undefined
  ) {
    return NextResponse.json(
      { error: "Billing method cannot change after a proposal is sent" },
      { status: 400 },
    );
  }

  const updates: Record<string, unknown> = {};
  if (parsed.data.title) updates.title = parsed.data.title;
  if (parsed.data.shortSummary !== undefined) {
    updates.short_summary = parsed.data.shortSummary || null;
  }
  if (parsed.data.description !== undefined) {
    updates.description = parsed.data.description || null;
  }
  if (parsed.data.requiresTermsAcceptance !== undefined) {
    updates.requires_terms_acceptance = parsed.data.requiresTermsAcceptance;
  }
  if (parsed.data.billingMethod !== undefined) {
    updates.billing_method = parsed.data.billingMethod;
  }

  if (Object.keys(updates).length > 0) {
    await supabase.from(TABLES.clientOffers).update(updates).eq("id", offerId);
  }

  if (parsed.data.features !== undefined) {
    const featureError = await replaceOfferFeatures({
      supabase,
      tenantId,
      offerId,
      labels: parsed.data.features,
    });
    if (featureError) {
      return NextResponse.json({ error: featureError }, { status: 400 });
    }
  }

  if (parsed.data.addItem) {
    const item = parsed.data.addItem;
    const billingType = item.billingType ?? defaultBillingForItemType(item.itemType);
    await supabase.from(TABLES.clientOfferItems).insert({
      offer_id: offerId,
      tenant_id: tenantId,
      item_type: item.itemType,
      name: item.name,
      description: item.description ?? null,
      quantity: item.quantity,
      unit_amount_cents: item.unitAmountCents,
      billing_type: billingType,
      billing_interval:
        billingType === "recurring" ? item.billingInterval ?? "month" : null,
      billing_interval_count: item.billingIntervalCount,
      discount_type: item.discountType ?? null,
      discount_amount_cents: item.discountAmountCents ?? null,
      discount_percent: item.discountPercent ?? null,
      discount_duration_type: item.discountDurationType ?? null,
      discount_duration_months: item.discountDurationMonths ?? null,
      is_optional: item.isOptional,
      is_selected: item.isSelected,
      sort_order: item.sortOrder,
      metadata: resolveOfferItemMetadata({ ...item, billingType }),
    });
  }

  if (parsed.data.updateItem) {
    const item = parsed.data.updateItem;
    const billingType = item.billingType ?? defaultBillingForItemType(item.itemType);
    await supabase
      .from(TABLES.clientOfferItems)
      .update({
        item_type: item.itemType,
        name: item.name,
        description: item.description ?? null,
        quantity: item.quantity,
        unit_amount_cents: item.unitAmountCents,
        billing_type: billingType,
        billing_interval:
          billingType === "recurring"
            ? item.billingInterval ?? "month"
            : null,
        billing_interval_count: item.billingIntervalCount,
        discount_type: item.discountType ?? null,
        discount_amount_cents: item.discountAmountCents ?? null,
        discount_percent: item.discountPercent ?? null,
        discount_duration_type: item.discountDurationType ?? null,
        discount_duration_months: item.discountDurationMonths ?? null,
        is_optional: item.isOptional,
        is_selected: item.isSelected,
        sort_order: item.sortOrder,
        metadata: resolveOfferItemMetadata({ ...item, billingType }),
      })
      .eq("id", item.id)
      .eq("offer_id", offerId);
  }

  if (parsed.data.deleteItemId) {
    await supabase
      .from(TABLES.clientOfferItems)
      .delete()
      .eq("id", parsed.data.deleteItemId)
      .eq("offer_id", offerId);
  }

  if (parsed.data.applyCommercialConfig) {
    try {
      await applyCommercialConfigToOffer({
        tenantId,
        offerId,
        config: parsed.data.applyCommercialConfig,
      });
      const offer = await refreshSentOffer({
        tenantId,
        offerId,
        actorUserId: profile.id,
      });
      return NextResponse.json({ offer });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not apply commercial pricing.";
      return NextResponse.json({ error: message }, { status: 400 });
    }
  }

  await recalculateOfferTotals(offerId);
  try {
    const offer = await refreshSentOffer({
      tenantId,
      offerId,
      actorUserId: profile.id,
    });
    return NextResponse.json({ offer });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Could not save proposal.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ tenantId: string; offerId: string }> },
) {
  if (!(await isPlatformAdmin())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { tenantId, offerId } = await params;
  const supabase = await createClient();
  const { data: existing } = await supabase
    .from(TABLES.clientOffers)
    .select("status")
    .eq("id", offerId)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Offer not found" }, { status: 404 });
  }

  if (!proposalCanBeDeleted(existing.status)) {
    return NextResponse.json(
      {
        error:
          existing.status === "published" || existing.status === "viewed"
            ? "Cancel this proposal before deleting it"
            : "This proposal cannot be deleted",
      },
      { status: 400 },
    );
  }

  const { data: purchase } = await supabase
    .from(TABLES.purchases)
    .select("id")
    .eq("offer_id", offerId)
    .limit(1)
    .maybeSingle();
  if (purchase) {
    return NextResponse.json(
      { error: "This proposal has a payment record and cannot be deleted" },
      { status: 400 },
    );
  }

  const { error } = await supabase
    .from(TABLES.clientOffers)
    .delete()
    .eq("id", offerId);
  if (error) {
    return NextResponse.json(
      { error: "Could not delete proposal" },
      { status: 400 },
    );
  }
  return NextResponse.json({ ok: true });
}
