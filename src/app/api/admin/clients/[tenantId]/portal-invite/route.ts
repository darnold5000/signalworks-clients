import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentProfile, isPlatformAdmin } from "@/lib/auth";
import { grantClientPortalAccess } from "@/lib/portal/send-setup-after-payment";
import { createServiceClient } from "@/lib/supabase/server";
import { TABLES } from "@/lib/supabase/tables";

const schema = z.object({ contactId: z.string().uuid() });

export async function POST(request: Request, { params }: { params: Promise<{ tenantId: string }> }) {
  const actor = await getCurrentProfile();
  if (!actor || !(await isPlatformAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Select a valid contact." }, { status: 400 });
  const { tenantId } = await params;
  const supabase = createServiceClient();
  const [{ data: contact }, { data: tenant }] = await Promise.all([
    supabase.from(TABLES.tenantContacts).select("id, name, email").eq("id", parsed.data.contactId).eq("tenant_id", tenantId).maybeSingle(),
    supabase.from(TABLES.tenants).select("display_name").eq("id", tenantId).maybeSingle(),
  ]);
  if (!contact?.email || !tenant) return NextResponse.json({ error: "Contact not found or has no email." }, { status: 404 });
  const granted = await grantClientPortalAccess(supabase, {
    tenantId,
    email: contact.email,
    fullName: contact.name,
    businessName: tenant.display_name,
  });
  if ("error" in granted) {
    const status = granted.error === "Tenant owner role is not configured." ? 500 : 400;
    return NextResponse.json({ error: granted.error }, { status });
  }
  await supabase.from(TABLES.tenantProfiles).update({ onboarding_status: "invited", internal_status: "invited" }).eq("tenant_id", tenantId);
  return NextResponse.json({
    email: contact.email,
    inviteLink: granted.inviteMethod === "link" ? granted.inviteLink : null,
    message: granted.inviteMethod === "email" ? `Portal access email sent to ${contact.email}.` : granted.inviteEmailError ? `${granted.inviteEmailError} Copy the private invite link below.` : `Portal access granted. Copy the private invite link below.`,
  });
}
