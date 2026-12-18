import type { ClientPortalAccessLinkResult } from "@/lib/admin/client-invite-link";
import { siteConfig } from "@/lib/site";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

type ProposalLinkType = Extract<
  ClientPortalAccessLinkResult,
  { inviteLink: string }
>["linkType"] | "proposal";

export async function sendClientProposalEmail(args: {
  email: string;
  fullName: string;
  businessName: string;
  offerTitle: string;
  portalLink: string;
  linkType: ProposalLinkType;
}): Promise<{ ok: boolean; error?: string }> {
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM_EMAIL?.trim();
  const fromHeader = from
    ? from.includes("<")
      ? from
      : `${siteConfig.name} <${from}>`
    : null;

  if (!resendKey || !fromHeader) {
    return { ok: false, error: "Resend is not configured." };
  }

  const firstName = args.fullName.trim().split(/\s+/)[0] || "there";
  const supportEmail = siteConfig.supportEmail;

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: fromHeader,
      to: [args.email.trim().toLowerCase()],
      reply_to: supportEmail,
      subject: `${args.businessName.trim() || siteConfig.name}: proposal ready — activate your new web services`,
      html: [
        `<p>Hi ${escapeHtml(firstName)},</p>`,
        `<p>Your proposal from ${escapeHtml(siteConfig.name)} is ready to review. It includes the services, pricing, and next steps we discussed.</p>`,
        `<p><strong>${escapeHtml(args.offerTitle)}</strong></p>`,
        `<p><a href="${args.portalLink}">Review your proposal</a></p>`,
        `<p>If everything looks good, you can accept the proposal and complete payment through the secure link. If you have any questions, just reply to this email or contact us at <a href="mailto:${supportEmail}">${supportEmail}</a>.</p>`,
        `<p>Thanks,<br>${escapeHtml(siteConfig.name)}</p>`,
      ].join(""),
      text: [
        `Hi ${firstName},`,
        "",
        `Your proposal from ${siteConfig.name} is ready to review. It includes the services, pricing, and next steps we discussed.`,
        "",
        args.offerTitle,
        "",
        `Review your proposal: ${args.portalLink}`,
        "",
        `If everything looks good, you can accept the proposal and complete payment through the secure link. If you have any questions, just reply to this email or contact us at ${supportEmail}.`,
        "",
        "Thanks,",
        siteConfig.name,
      ].join("\n"),
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.error("[client-proposal-email] Resend failed", res.status, body);
    return { ok: false, error: "Could not send proposal email." };
  }

  return { ok: true };
}
