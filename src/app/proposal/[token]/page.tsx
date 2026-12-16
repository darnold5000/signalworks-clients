import { notFound } from "next/navigation";
import { ProposalClientView } from "@/components/portal/proposal-client-view";
import { PublicProposalAcceptance } from "@/components/portal/public-proposal-acceptance";
import { PublicProposalCheckoutResume } from "@/components/portal/public-proposal-checkout-resume";
import {
  annualPrepayCents,
  offerSupportsAnnualPrepay,
} from "@/lib/offers/billing-choice";
import { resolveOfferBillingMethod } from "@/lib/offers/billing-method";
import {
  calculateAmountDueFirstCycle,
  calculateOfferTotals,
} from "@/lib/offers/calculate-totals";
import { getPublicProposal } from "@/lib/proposals/public-access";
import { getPublicProposalCheckoutResume } from "@/lib/proposals/public-checkout";

export default async function PublicProposalPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const proposal = await getPublicProposal(token, true);
  if (!proposal) notFound();

  const checkoutResume = await getPublicProposalCheckoutResume({
    tenantId: proposal.offer.tenant_id,
    offerId: proposal.offer.id,
  });
  const billingMethod = resolveOfferBillingMethod(proposal.offer);
  const terminal =
    proposal.offer.status === "purchased" ||
    (proposal.offer.status === "accepted" && billingMethod === "proposal_only");
  const paymentSetupInProgress =
    billingMethod === "stripe_checkout" &&
    (proposal.offer.status === "checkout_started" ||
      (proposal.offer.status === "accepted" &&
        Boolean(proposal.recipient.accepted_at)));
  const showCheckoutResume =
    Boolean(checkoutResume?.needsCheckoutResume) ||
    Boolean(checkoutResume?.needsAnnualSetup) ||
    Boolean(checkoutResume?.purchaseComplete) ||
    paymentSetupInProgress;
  const totals = calculateOfferTotals(proposal.offer.items);
  const showBillingChoice =
    billingMethod === "stripe_checkout" && offerSupportsAnnualPrepay(totals);
  const termsHref = proposal.terms ? `/proposal/${token}/terms` : null;
  const sowHref = proposal.sow ? `/proposal/${token}/sow` : null;

  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      <ProposalClientView
        offer={proposal.offer}
        items={proposal.offer.items}
        features={proposal.offer.features}
        termsHref={termsHref}
        sowHref={sowHref}
        acceptance={
          terminal ? (
            <p className="text-sm font-medium text-success">
              This proposal has already been completed.
            </p>
          ) : showCheckoutResume ? (
            <PublicProposalCheckoutResume
              token={token}
              needsAnnualSetup={checkoutResume?.needsAnnualSetup ?? false}
              needsCheckoutResume={
                checkoutResume?.needsCheckoutResume ?? paymentSetupInProgress
              }
              purchaseComplete={checkoutResume?.purchaseComplete ?? false}
            />
          ) : (
            <PublicProposalAcceptance
              token={token}
              recipientName={proposal.recipient.name ?? ""}
              recipientEmail={proposal.recipient.email}
              requiresTerms={
                proposal.offer.requires_terms_acceptance &&
                Boolean(proposal.terms)
              }
              requiresSow={Boolean(proposal.sow)}
              termsHref={termsHref}
              sowHref={sowHref}
              proposalOnly={billingMethod === "proposal_only"}
              billingChoice={
                showBillingChoice
                  ? {
                      currency: proposal.offer.currency,
                      monthlyCents: totals.recurring_total_cents,
                      annualCents: annualPrepayCents(totals.recurring_total_cents),
                      dueMonthlyCents: calculateAmountDueFirstCycle(totals),
                      dueAnnualCents:
                        totals.initial_total_cents +
                        annualPrepayCents(totals.recurring_total_cents),
                    }
                  : undefined
              }
            />
          )
        }
      />
    </main>
  );
}
