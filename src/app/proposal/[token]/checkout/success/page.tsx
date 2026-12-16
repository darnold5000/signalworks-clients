import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { checkoutSessionCompleted } from "@/lib/offers/checkout-state";
import {
  getPublicProposalForCheckout,
  stripeSessionMatchesProposal,
} from "@/lib/proposals/public-checkout";
import { getStripe } from "@/lib/stripe";
import { syncClientFromCheckoutSession } from "@/lib/stripe-sync";

const successSearchSchema = z.object({
  session_id: z.string().trim().min(1).max(256).optional(),
});

export default async function PublicProposalCheckoutSuccessPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ session_id?: string }>;
}) {
  const { token } = await params;
  const parsed = successSearchSchema.safeParse(await searchParams);
  const sessionId = parsed.success ? parsed.data.session_id : undefined;
  const proposal = await getPublicProposalForCheckout(token);
  if (!proposal) notFound();

  const stripe = getStripe();
  let synced = false;

  if (stripe && sessionId) {
    try {
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      if (
        !stripeSessionMatchesProposal({
          session,
          offerId: proposal.offer.id,
          tenantId: proposal.offer.tenant_id,
        })
      ) {
        notFound();
      }
      if (checkoutSessionCompleted(session)) {
        await syncClientFromCheckoutSession(session);
        synced = true;
      }
    } catch {
      synced = false;
    }
  }

  return (
    <main className="mx-auto max-w-2xl px-4 py-16">
      <h1 className="text-2xl font-semibold text-foreground">
        {synced ? "Thanks, your payment was successful." : "Confirming your payment"}
      </h1>
      <p className="mt-3 text-sm text-muted">
        {synced
          ? "Watch for an email soon with a link to set up your Signal Works Website Management account."
          : "Payment confirmation can take a moment. If anything still looks incomplete, return to your proposal and resume checkout."}
      </p>
      <div className="mt-6">
        <Link
          href={`/proposal/${token}`}
          className="inline-flex rounded-md border border-border px-4 py-2.5 text-sm font-medium text-foreground hover:bg-background"
        >
          Return to proposal
        </Link>
      </div>
    </main>
  );
}
