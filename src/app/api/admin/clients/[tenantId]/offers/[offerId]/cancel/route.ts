import { NextResponse } from "next/server";
import { logTenantActivity } from "@/lib/activity/log-tenant-activity";
import { getCurrentProfile, isPlatformAdmin } from "@/lib/auth";
import { proposalCanBeCanceled } from "@/lib/offers/offer-lifecycle";
import { getOfferWithItems } from "@/lib/offers/queries";
import { createClient } from "@/lib/supabase/server";
import { TABLES } from "@/lib/supabase/tables";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ tenantId: string; offerId: string }> },
) {
  const profile = await getCurrentProfile();
  if (!profile || !(await isPlatformAdmin())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { tenantId, offerId } = await params;
  const supabase = await createClient();
  const { data: existing } = await supabase
    .from(TABLES.clientOffers)
    .select("id, title, status")
    .eq("id", offerId)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Offer not found" }, { status: 404 });
  }

  if (!proposalCanBeCanceled(existing.status)) {
    return NextResponse.json(
      { error: "Only a sent proposal that has not been accepted can be canceled" },
      { status: 400 },
    );
  }

  const { error } = await supabase
    .from(TABLES.clientOffers)
    .update({ status: "canceled" })
    .eq("id", offerId)
    .eq("tenant_id", tenantId)
    .in("status", ["published", "viewed"]);

  if (error) {
    return NextResponse.json(
      { error: "Could not cancel proposal" },
      { status: 400 },
    );
  }

  await logTenantActivity({
    tenantId,
    actorUserId: profile.id,
    actorType: "admin",
    action: "offer.canceled",
    entityType: "client_offer",
    entityId: offerId,
    summary: `Canceled proposal "${existing.title}"`,
  });

  const offer = await getOfferWithItems(offerId);
  return NextResponse.json({ offer });
}
