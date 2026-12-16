import type Stripe from "stripe";
import { logTenantActivity } from "@/lib/activity/log-tenant-activity";
import {
  getPlan,
  getPlanKeyFromPriceId,
  getPriceIdForPlan,
  type PlanKey,
} from "@/lib/plans";
import { createServiceClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { TABLES } from "@/lib/supabase/tables";
import { getStripe } from "@/lib/stripe";
import { reconcileCheckoutTenant } from "@/lib/stripe/reconcile-checkout-tenant";
import type { ClientStatus, SubscriptionStatus } from "@/lib/types";
import {
  checkoutSessionCompleted,
  checkoutStateAfterCompletedStage,
} from "@/lib/offers/checkout-state";
import { sendPortalSetupEmailAfterPayment } from "@/lib/portal/send-setup-after-payment";

export function resolveAggregateTenantStatus(
  statuses: SubscriptionStatus[],
): ClientStatus | null {
  if (statuses.some((status) => status === "active" || status === "trialing")) {
    return "active";
  }
  if (
    statuses.some(
      (status) =>
        status === "past_due" ||
        status === "unpaid" ||
        status === "incomplete",
    )
  ) {
    return "past_due";
  }
  const billableStatuses = statuses.filter((status) => status !== "none");
  if (
    billableStatuses.length > 0 &&
    billableStatuses.every((status) => status === "canceled")
  ) {
    return "canceled";
  }
  return null;
}

export function basePlanFromPurchaseSnapshot(
  snapshot: unknown,
): { name: string; monthlyPriceCents: number } | null {
  if (!snapshot || typeof snapshot !== "object") return null;
  const items = (snapshot as Record<string, unknown>).items;
  if (!Array.isArray(items)) return null;
  const basePlan = items.find(
    (item) =>
      item &&
      typeof item === "object" &&
      (item as Record<string, unknown>).item_type === "base_plan" &&
      (item as Record<string, unknown>).is_selected !== false,
  ) as Record<string, unknown> | undefined;
  if (!basePlan || typeof basePlan.unit_amount_cents !== "number") return null;
  const quantity =
    typeof basePlan.quantity === "number" ? basePlan.quantity : 1;
  return {
    name: typeof basePlan.name === "string" ? basePlan.name : "Plan",
    monthlyPriceCents: basePlan.unit_amount_cents * quantity,
  };
}

function mapSubStatus(status: Stripe.Subscription.Status): SubscriptionStatus {
  switch (status) {
    case "active":
    case "trialing":
    case "past_due":
    case "canceled":
    case "incomplete":
    case "unpaid":
      return status;
    default:
      return "none";
  }
}

function customerId(
  customer: string | Stripe.Customer | Stripe.DeletedCustomer,
) {
  return typeof customer === "string" ? customer : customer.id;
}

/** Next renewal from subscription items (Stripe bills on period end). */
export function resolveSubscriptionPeriodEnd(
  sub: Stripe.Subscription,
): number | null {
  const ends =
    sub.items?.data
      ?.map((item) => item.current_period_end)
      .filter((value): value is number => typeof value === "number" && value > 0) ??
    [];
  if (ends.length === 0) return null;
  return Math.min(...ends);
}

function isoFromUnixSeconds(epoch: number | null | undefined): string | null {
  if (!epoch || epoch <= 0) return null;
  return new Date(epoch * 1000).toISOString();
}

function resolveTenantId(session: Stripe.Checkout.Session): string | null {
  return (
    session.client_reference_id ||
    session.metadata?.tenant_id ||
    session.metadata?.client_id ||
    null
  );
}

export function checkoutStageIsFinal(
  metadata: Stripe.Metadata | null | undefined,
): boolean {
  return metadata?.checkout_stage_final !== "false";
}

async function upsertTenantSubscription(
  supabase: ReturnType<typeof createServiceClient>,
  args: {
    tenantId: string;
    stripeSubscriptionId: string | null;
    payload: Record<string, unknown>;
  },
) {
  if (args.stripeSubscriptionId) {
    await supabase.from(TABLES.tenantSubscriptions).upsert(
      {
        tenant_id: args.tenantId,
        stripe_subscription_id: args.stripeSubscriptionId,
        ...args.payload,
      },
      { onConflict: "stripe_subscription_id" },
    );
    return;
  }

  const { data: existing } = await supabase
    .from(TABLES.tenantSubscriptions)
    .select("id")
    .eq("tenant_id", args.tenantId)
    .is("stripe_subscription_id", null)
    .limit(1)
    .maybeSingle();

  if (existing?.id) {
    await supabase
      .from(TABLES.tenantSubscriptions)
      .update(args.payload)
      .eq("id", existing.id);
    return;
  }

  await supabase.from(TABLES.tenantSubscriptions).insert({
    tenant_id: args.tenantId,
    ...args.payload,
  });
}

async function updateAggregateTenantStatus(
  supabase: ReturnType<typeof createServiceClient>,
  tenantId: string,
) {
  const { data } = await supabase
    .from(TABLES.tenantSubscriptions)
    .select("subscription_status")
    .eq("tenant_id", tenantId);
  const status = resolveAggregateTenantStatus(
    (data ?? []).map(
      (row) => (row.subscription_status ?? "none") as SubscriptionStatus,
    ),
  );
  if (status) {
    await supabase.from(TABLES.tenants).update({ status }).eq("id", tenantId);
  }
}

async function purchaseCheckoutIsComplete(
  supabase: ReturnType<typeof createServiceClient>,
  purchaseId: string | null | undefined,
): Promise<boolean> {
  if (!purchaseId) return true;
  const { data } = await supabase
    .from(TABLES.purchases)
    .select("status, checkout_state")
    .eq("id", purchaseId)
    .maybeSingle();
  return Boolean(
    data?.checkout_state === "complete" ||
      data?.status === "active" ||
      data?.status === "paid",
  );
}

export async function syncClientFromCheckoutSession(
  session: Stripe.Checkout.Session,
) {
  if (!isSupabaseConfigured()) return;

  const supabase = createServiceClient();
  const metadataTenantId = resolveTenantId(session);
  const purchaseId = session.metadata?.purchase_id ?? null;
  const offerId = session.metadata?.offer_id ?? null;

  let purchaseTenantId: string | null | undefined;
  let offerTenantId: string | null | undefined;
  if (purchaseId) {
    const { data: purchase } = await supabase
      .from(TABLES.purchases)
      .select("tenant_id")
      .eq("id", purchaseId)
      .maybeSingle();
    purchaseTenantId =
      typeof purchase?.tenant_id === "string" ? purchase.tenant_id : null;
  }
  if (offerId) {
    const { data: offer } = await supabase
      .from(TABLES.clientOffers)
      .select("tenant_id")
      .eq("id", offerId)
      .maybeSingle();
    offerTenantId =
      typeof offer?.tenant_id === "string" ? offer.tenant_id : null;
  }

  const tenantId = reconcileCheckoutTenant({
    metadataTenantId,
    purchaseTenantId,
    offerTenantId,
  });
  if ((purchaseId || offerId) && !tenantId) {
    console.error("[stripe-sync] checkout tenant mismatch or missing", {
      sessionId: session.id,
      purchaseId,
      offerId,
    });
    return;
  }
  const customer =
    typeof session.customer === "string"
      ? session.customer
      : session.customer?.id;
  const subscription =
    typeof session.subscription === "string"
      ? session.subscription
      : session.subscription?.id;
  const paymentIntent =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id;

  const isPaid = checkoutSessionCompleted(session);
  const finalCheckoutStage = checkoutStageIsFinal(session.metadata);
  const checkoutCadence = session.metadata?.checkout_stage_cadence ?? null;
  let purchaseAlreadyComplete = false;

  if (purchaseId && isPaid && finalCheckoutStage) {
    const { data: currentPurchase } = await supabase
      .from(TABLES.purchases)
      .select("status, checkout_state")
      .eq("id", purchaseId)
      .maybeSingle();
    purchaseAlreadyComplete = Boolean(
      currentPurchase?.checkout_state === "complete" ||
        currentPurchase?.status === "active" ||
        currentPurchase?.status === "paid",
    );
  }

  if (purchaseId && isPaid) {
    const purchaseUpdate: Record<string, unknown> = {
      status: finalCheckoutStage
        ? session.mode === "subscription"
          ? "active"
          : "paid"
        : "checkout_created",
      checkout_state: checkoutStateAfterCompletedStage({
        cadence:
          checkoutCadence === "month" || checkoutCadence === "year"
            ? checkoutCadence
            : null,
        finalStage: finalCheckoutStage,
      }),
      stripe_customer_id: customer ?? null,
      stripe_subscription_id: subscription ?? null,
      stripe_payment_intent_id: paymentIntent ?? null,
    };
    if (checkoutCadence === "month") {
      purchaseUpdate.monthly_checkout_session_id = session.id;
    } else if (checkoutCadence === "year") {
      purchaseUpdate.annual_checkout_session_id = session.id;
    }
    if (finalCheckoutStage) {
      purchaseUpdate.purchased_at = new Date().toISOString();
    }

    let purchaseWrite = supabase
      .from(TABLES.purchases)
      .update(purchaseUpdate)
      .eq("id", purchaseId);
    if (!finalCheckoutStage) {
      // A delayed stage-1 webhook must never downgrade a purchase that already
      // completed its final stage.
      purchaseWrite = purchaseWrite.in("status", [
        "pending",
        "checkout_created",
        "failed",
      ]);
    }
    await purchaseWrite;

    let recurringItemsUpdate = supabase
      .from(TABLES.purchaseItems)
      .update({ service_status: "active" })
      .eq("purchase_id", purchaseId)
      .eq("billing_type", "recurring");
    if (!finalCheckoutStage) {
      recurringItemsUpdate = recurringItemsUpdate.eq(
        "billing_interval",
        session.metadata?.checkout_stage_cadence ?? "month",
      );
    }
    await recurringItemsUpdate;

    if (offerId && finalCheckoutStage && !purchaseAlreadyComplete) {
      await supabase
        .from(TABLES.clientOffers)
        .update({
          status: "purchased",
          purchased_at: new Date().toISOString(),
        })
        .eq("id", offerId);
    }

    if (tenantId && finalCheckoutStage && !purchaseAlreadyComplete) {
      await supabase
        .from(TABLES.tenantProfiles)
        .update({ onboarding_status: "payment_complete" })
        .eq("tenant_id", tenantId);

      await logTenantActivity({
        tenantId,
        actorType: "stripe_webhook",
        action: "purchase.completed",
        entityType: "purchase",
        entityId: purchaseId,
        summary: "Checkout completed for client offer",
        metadata: { offer_id: offerId, session_id: session.id },
      });

      if (session.mode === "payment") {
        await supabase
          .from(TABLES.tenants)
          .update({ status: "active" })
          .eq("id", tenantId);

        await supabase
          .from(TABLES.tenantProfiles)
          .update({
            internal_status: "active",
            onboarding_status: "onboarding_complete",
          })
          .eq("tenant_id", tenantId);
      }
    }
  }

  if (isPaid && finalCheckoutStage && tenantId && purchaseId) {
    try {
      await sendPortalSetupEmailAfterPayment({
        tenantId,
        purchaseId,
        offerId,
        email: session.customer_details?.email ?? session.customer_email ?? null,
        fullName: session.customer_details?.name ?? null,
      });
    } catch (error) {
      console.error("[stripe-sync] portal setup email", error);
    }
  }

  if (!isPaid) return;
  if (session.mode !== "subscription") return;

  const planKey = session.metadata?.plan_key;
  const plan = planKey ? getPlan(planKey) : undefined;

  const subscriptionPayload: Record<string, unknown> = {
    stripe_customer_id: customer ?? null,
    stripe_subscription_id: subscription ?? null,
    subscription_status: "active",
    purchase_id: purchaseId,
  };

  if (plan && planKey) {
    const priceId = getPriceIdForPlan(planKey as PlanKey);
    if (priceId) subscriptionPayload.stripe_price_id = priceId;
  }

  const tenantStatus: ClientStatus = "active";

  if (tenantId) {
    await upsertTenantSubscription(supabase, {
      tenantId,
      stripeSubscriptionId: subscription ?? null,
      payload: subscriptionPayload,
    });

    if (finalCheckoutStage) {
      await supabase
        .from(TABLES.tenants)
        .update({ status: tenantStatus })
        .eq("id", tenantId);
    }

    if (plan) {
      await supabase
        .from(TABLES.tenantPortalSettings)
        .update({
          plan_name: plan.name,
          monthly_price_cents: plan.monthlyPriceCents,
        })
        .eq("tenant_id", tenantId);
    } else if (purchaseId) {
      const { data: purchase } = await supabase
        .from(TABLES.purchases)
        .select("purchase_snapshot")
        .eq("id", purchaseId)
        .maybeSingle();

      const basePlan = basePlanFromPurchaseSnapshot(
        purchase?.purchase_snapshot,
      );
      if (basePlan) {
        await supabase
          .from(TABLES.tenantPortalSettings)
          .update({
            plan_name: basePlan.name,
            monthly_price_cents: basePlan.monthlyPriceCents,
          })
          .eq("tenant_id", tenantId);
      }
    }

    if (purchaseId && finalCheckoutStage) {
      await supabase
        .from(TABLES.tenantProfiles)
        .update({
          internal_status: "active",
          onboarding_status: "onboarding_complete",
        })
        .eq("tenant_id", tenantId);
    }
  } else if (customer) {
    if (subscription) {
      await supabase
        .from(TABLES.tenantSubscriptions)
        .update(subscriptionPayload)
        .eq("stripe_subscription_id", subscription);
    } else {
      await supabase
        .from(TABLES.tenantSubscriptions)
        .update(subscriptionPayload)
        .eq("stripe_customer_id", customer);
    }

    const { data: subRow } = await supabase
      .from(TABLES.tenantSubscriptions)
      .select("tenant_id")
      .eq("stripe_customer_id", customer)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (subRow?.tenant_id) {
      await supabase
        .from(TABLES.tenants)
        .update({ status: tenantStatus })
        .eq("id", subRow.tenant_id);
    }
  }

  if (subscription) {
    const stripe = getStripe();
    if (stripe) {
      try {
        const fullSub = await stripe.subscriptions.retrieve(subscription);
        await syncClientFromSubscription(fullSub);
      } catch (error) {
        console.error(
          "syncClientFromCheckoutSession.subscriptionRetrieve",
          error,
        );
      }
    }
  }
}

/** Mark an incomplete Checkout attempt as recoverable without rolling back a
 * subscription created by an earlier cadence stage. */
export async function syncClientFromFailedCheckoutSession(
  session: Stripe.Checkout.Session,
) {
  if (!isSupabaseConfigured()) return;
  const purchaseId = session.metadata?.purchase_id;
  if (!purchaseId) return;

  const cadence = session.metadata?.checkout_stage_cadence;
  const supabase = createServiceClient();
  const sessionColumn =
    cadence === "month"
      ? "monthly_checkout_session_id"
      : cadence === "year"
        ? "annual_checkout_session_id"
        : null;
  let purchaseUpdate = supabase
    .from(TABLES.purchases)
    .update({
      status: "checkout_created",
      checkout_state: "failed",
      stripe_checkout_session_id: session.id,
      ...(sessionColumn ? { [sessionColumn]: session.id } : {}),
    })
    .eq("id", purchaseId)
    .in("status", ["pending", "checkout_created", "failed"]);
  if (sessionColumn) {
    // Ignore a delayed failure for an older attempt after a replacement
    // Session has already become current.
    purchaseUpdate = purchaseUpdate.or(
      `${sessionColumn}.eq.${session.id},${sessionColumn}.is.null`,
    );
  }
  const { data: updatedPurchase } = await purchaseUpdate
    .select("id")
    .maybeSingle();
  if (!updatedPurchase) return;

  if (cadence === "month" || cadence === "year") {
    await supabase
      .from(TABLES.purchaseItems)
      .update({ service_status: "failed" })
      .eq("purchase_id", purchaseId)
      .eq("billing_type", "recurring")
      .eq("billing_interval", cadence)
      .neq("service_status", "active");
  }
}

export async function syncClientFromSubscription(sub: Stripe.Subscription) {
  if (!isSupabaseConfigured()) return;
  const supabase = createServiceClient();
  const item = sub.items.data[0];
  const price = item?.price;
  const periodEnd = resolveSubscriptionPeriodEnd(sub);
  const priceId = typeof price === "string" ? price : price?.id;
  const planKey =
    (sub.metadata?.plan_key as string | undefined) ||
    (priceId ? getPlanKeyFromPriceId(priceId) : null);
  const plan = planKey ? getPlan(planKey) : undefined;

  const subscriptionPayload: Record<string, unknown> = {
    stripe_subscription_id: sub.id,
    stripe_customer_id: customerId(sub.customer),
    stripe_price_id: priceId ?? null,
    subscription_status: mapSubStatus(sub.status),
    current_period_start: isoFromUnixSeconds(item?.current_period_start),
    current_period_end: isoFromUnixSeconds(periodEnd),
    cancel_at_period_end: sub.cancel_at_period_end ?? false,
  };

  const tenantId = sub.metadata?.tenant_id || sub.metadata?.client_id;
  const finalCheckoutStage = checkoutStageIsFinal(sub.metadata);
  const aggregateStatusAllowed =
    finalCheckoutStage ||
    (await purchaseCheckoutIsComplete(supabase, sub.metadata?.purchase_id));
  if (tenantId) {
    await upsertTenantSubscription(supabase, {
      tenantId,
      stripeSubscriptionId: sub.id,
      payload: subscriptionPayload,
    });

    if (aggregateStatusAllowed) {
      await updateAggregateTenantStatus(supabase, tenantId);
    }

    if (plan && finalCheckoutStage) {
      await supabase
        .from(TABLES.tenantPortalSettings)
        .update({
          plan_name: plan.name,
          monthly_price_cents: plan.monthlyPriceCents,
        })
        .eq("tenant_id", tenantId);
    }
    return;
  }

  await supabase
    .from(TABLES.tenantSubscriptions)
    .update(subscriptionPayload)
    .eq("stripe_subscription_id", sub.id);

  const { data: subRow } = await supabase
    .from(TABLES.tenantSubscriptions)
    .select("tenant_id")
    .eq("stripe_customer_id", customerId(sub.customer))
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (subRow?.tenant_id) {
    await updateAggregateTenantStatus(supabase, subRow.tenant_id as string);
  }
}

export async function syncTenantBillingStatus(
  stripeCustomerId: string,
  subscriptionStatus: SubscriptionStatus,
  stripeSubscriptionId?: string | null,
) {
  if (!isSupabaseConfigured()) return;

  const supabase = createServiceClient();
  const { data: subRows } = await supabase
    .from(TABLES.tenantSubscriptions)
    .select("tenant_id, stripe_subscription_id, purchase_id")
    .eq("stripe_customer_id", stripeCustomerId)
    .order("updated_at", { ascending: false });

  const subRow = stripeSubscriptionId
    ? subRows?.find(
        (row) => row.stripe_subscription_id === stripeSubscriptionId,
      )
    : subRows?.length === 1
      ? subRows[0]
      : null;
  if (!subRow?.tenant_id || !subRow.stripe_subscription_id) return;

  await supabase
    .from(TABLES.tenantSubscriptions)
    .update({ subscription_status: subscriptionStatus })
    .eq("stripe_subscription_id", subRow.stripe_subscription_id);

  if (!(await purchaseCheckoutIsComplete(supabase, subRow.purchase_id))) {
    return;
  }
  await updateAggregateTenantStatus(supabase, subRow.tenant_id as string);
}
