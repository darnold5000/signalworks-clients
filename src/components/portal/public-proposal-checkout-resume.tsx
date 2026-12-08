import Link from "next/link";

export function PublicProposalCheckoutResume({
  token,
  needsAnnualSetup,
  needsCheckoutResume,
  purchaseComplete,
}: {
  token: string;
  needsAnnualSetup: boolean;
  needsCheckoutResume: boolean;
  purchaseComplete: boolean;
}) {
  if (purchaseComplete) {
    return (
      <div className="space-y-3">
        <p className="text-sm font-medium text-success">
          Payment setup for this proposal is complete.
        </p>
        <Link
          href={`/proposal/${token}/checkout/success`}
          className="inline-flex rounded-md border border-border px-4 py-2.5 text-sm font-medium text-foreground hover:bg-background"
        >
          View confirmation
        </Link>
      </div>
    );
  }

  if (!needsCheckoutResume) return null;

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">
        {needsAnnualSetup
          ? "This proposal is already accepted. Monthly billing is active. Continue in Stripe to finish annual billing. If you left earlier, we'll open a fresh checkout."
          : "This proposal is already accepted. Continue in Stripe to finish payment. If you left earlier, or the previous checkout expired, we'll open a fresh checkout. You don't need to accept again."}
      </p>
      <Link
        href={`/proposal/${token}/checkout/continue`}
        className="inline-flex rounded-md bg-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-hover"
      >
        {needsAnnualSetup ? "Continue to annual billing" : "Continue payment setup"}
      </Link>
    </div>
  );
}
