import { logTenantActivity } from "@/lib/activity/log-tenant-activity";
import {
  createClientPortalAccessLink,
  deliverClientInviteLink,
} from "@/lib/admin/client-invite-link";
import { ROLE_SLUGS } from "@/lib/permissions";
import { createServiceClient } from "@/lib/supabase/server";
import { TABLES } from "@/lib/supabase/tables";

type ServiceClient = ReturnType<typeof createServiceClient>;

export async function grantClientPortalAccess(
  supabase: ServiceClient,
  args: {
    tenantId: string;
    email: string;
    fullName: string;
    businessName: string;
  },
): Promise<
  | {
      inviteLink: string;
      inviteMethod: "email" | "link";
      inviteEmailError: string | null;
    }
  | { error: string }
> {
  const link = await createClientPortalAccessLink(supabase, {
    email: args.email,
    fullName: args.fullName,
    tenantId: args.tenantId,
  });
  if ("error" in link) return { error: link.error };

  const { data: role } = await supabase
    .from(TABLES.roles)
    .select("id")
    .is("tenant_id", null)
    .eq("slug", ROLE_SLUGS.tenantOwner)
    .single();
  if (!role) return { error: "Tenant owner role is not configured." };

  await supabase.from(TABLES.profiles).upsert(
    {
      id: link.userId,
      email: args.email.toLowerCase(),
      full_name: args.fullName,
      active: true,
    },
    { onConflict: "id" },
  );
  const { error: membershipError } = await supabase
    .from(TABLES.tenantMemberships)
    .upsert(
      {
        tenant_id: args.tenantId,
        user_id: link.userId,
        role_id: role.id,
        status: "active",
      },
      { onConflict: "tenant_id,user_id" },
    );
  if (membershipError) return { error: membershipError.message };

  const delivery = await deliverClientInviteLink({
    email: args.email,
    fullName: args.fullName,
    businessName: args.businessName,
    inviteLink: link.inviteLink,
    linkType: link.linkType,
  });
  return {
    inviteLink: link.inviteLink,
    inviteMethod: delivery.inviteMethod,
    inviteEmailError: delivery.inviteEmailError,
  };
}

const SETUP_EMAIL_FLAG = "portal_setup_email_sent";

/**
 * One of the success page and the Stripe webhook can finish at the same time.
 * Claiming the purchase row first means only one of them creates an invite link.
 * A second link would expire the first.
 */
async function claimPortalSetupEmail(
  supabase: ServiceClient,
  purchaseId: string,
): Promise<boolean> {
  const { data: purchase } = await supabase
    .from(TABLES.purchases)
    .select("purchase_snapshot")
    .eq("id", purchaseId)
    .maybeSingle();
  if (!purchase) return false;

  const snapshot = (purchase.purchase_snapshot ?? {}) as Record<string, unknown>;
  if (snapshot[SETUP_EMAIL_FLAG] === true) return false;

  const { data: claimed, error } = await supabase
    .from(TABLES.purchases)
    .update({
      purchase_snapshot: { ...snapshot, [SETUP_EMAIL_FLAG]: true },
    })
    .eq("id", purchaseId)
    .filter(`purchase_snapshot->>${SETUP_EMAIL_FLAG}`, "is", null)
    .select("id")
    .maybeSingle();

  if (error) {
    console.error("[portal-setup-email] claim", error.message);
    return false;
  }
  return Boolean(claimed);
}

async function releasePortalSetupEmailClaim(
  supabase: ServiceClient,
  purchaseId: string,
): Promise<void> {
  const { data: purchase } = await supabase
    .from(TABLES.purchases)
    .select("purchase_snapshot")
    .eq("id", purchaseId)
    .maybeSingle();
  if (!purchase) return;
  const snapshot = {
    ...((purchase.purchase_snapshot ?? {}) as Record<string, unknown>),
  };
  delete snapshot[SETUP_EMAIL_FLAG];
  await supabase
    .from(TABLES.purchases)
    .update({ purchase_snapshot: snapshot })
    .eq("id", purchaseId);
}

/**
 * After the final proposal payment, email the payer a link to create their
 * portal password. A later sync for the same purchase does not send again.
 */
export async function sendPortalSetupEmailAfterPayment(args: {
  tenantId: string;
  purchaseId: string;
  offerId: string | null;
  email: string | null;
  fullName: string | null;
}): Promise<void> {
  const supabase = createServiceClient();
  const { data: alreadySent } = await supabase
    .from(TABLES.tenantActivityLog)
    .select("id")
    .eq("tenant_id", args.tenantId)
    .eq("action", "portal.setup_email_sent")
    .eq("entity_id", args.purchaseId)
    .limit(1)
    .maybeSingle();
  if (alreadySent) return;

  const claimed = await claimPortalSetupEmail(supabase, args.purchaseId);
  if (!claimed) return;

  let email = args.email?.trim() || null;
  let fullName = args.fullName?.trim() || null;
  if (!email && args.offerId) {
    const { data: recipient } = await supabase
      .from(TABLES.proposalRecipients)
      .select("email, name")
      .eq("offer_id", args.offerId)
      .limit(1)
      .maybeSingle();
    email = recipient?.email?.trim() || null;
    fullName = fullName || recipient?.name?.trim() || null;
  }
  if (!email) {
    await releasePortalSetupEmailClaim(supabase, args.purchaseId);
    return;
  }

  const { data: tenant } = await supabase
    .from(TABLES.tenants)
    .select("display_name")
    .eq("id", args.tenantId)
    .maybeSingle();
  if (!tenant?.display_name) {
    await releasePortalSetupEmailClaim(supabase, args.purchaseId);
    return;
  }

  const granted = await grantClientPortalAccess(supabase, {
    tenantId: args.tenantId,
    email,
    fullName: fullName || "there",
    businessName: tenant.display_name,
  });
  if ("error" in granted) {
    console.error("[portal-setup-email]", granted.error);
    await releasePortalSetupEmailClaim(supabase, args.purchaseId);
    return;
  }
  if (granted.inviteMethod !== "email") {
    console.error(
      "[portal-setup-email]",
      granted.inviteEmailError ?? "Invite email was not sent.",
    );
    await releasePortalSetupEmailClaim(supabase, args.purchaseId);
    return;
  }

  await logTenantActivity({
    tenantId: args.tenantId,
    actorType: "stripe_webhook",
    action: "portal.setup_email_sent",
    entityType: "purchase",
    entityId: args.purchaseId,
    summary: `Portal setup email sent to ${email}`,
    metadata: { offer_id: args.offerId, email },
  });
}
