import type {
  ClientOffer,
  ClientOfferFeature,
  ClientOfferItem,
} from "@/lib/database/phase1-types";
import {
  calculateAmountDueFirstCycle,
  calculateOfferTotals,
} from "@/lib/offers/calculate-totals";
import {
  formatClientDiscountAmountLabel,
  formatClientDiscountDurationNote,
  formatClientDiscountSecondaryNote,
  groupProposalInvestmentItems,
  proposalInvestmentHasDiscountLines,
  proposalInvestmentHasLineItems,
} from "@/lib/offers/proposal-investment-display";
import {
  ANNUAL_CANCELLATION_POLICY,
  ANNUAL_PREPAY_NOTE,
  MONTHLY_CANCELLATION_POLICY,
  annualPrepayCents,
  offerSupportsAnnualPrepay,
} from "@/lib/offers/billing-choice";
import { formatMoney } from "@/lib/utils";
import { resolveOfferBillingMethod } from "@/lib/offers/billing-method";
import {
  cadenceDescription,
  cadenceSuffix,
} from "@/lib/offers/billing-cadence";
import {
  isPlatformComponentItem,
  platformPricingModeFromItem,
} from "@/lib/offers/offer-item-metadata";
import { proposalScopeBlocks } from "@/lib/offers/proposal-scope";

function platformPriceLabel(item: ClientOfferItem, currency: string): string {
  const mode = platformPricingModeFromItem(item);
  if (mode === "included") return "Included";
  const amount = formatMoney(item.unit_amount_cents * item.quantity, currency);
  if (mode === "monthly") return `+${amount}/month`;
  if (mode === "annual") return `+${amount}/year`;
  return `+${amount} one-time`;
}

function itemDiscountCents(item: ClientOfferItem): number {
  const original = item.unit_amount_cents * item.quantity;
  if (item.discount_type === "amount" && item.discount_amount_cents) {
    return Math.min(original, item.discount_amount_cents);
  }
  if (item.discount_type === "percent" && item.discount_percent) {
    return Math.round((original * Number(item.discount_percent)) / 100);
  }
  return 0;
}

function billingLabel(item: ClientOfferItem): string {
  if (item.unit_amount_cents === 0) return "Included";
  if (item.billing_type === "one_time") return "One-time";
  return cadenceDescription(item);
}

function BillableInvestmentRow({
  item,
  currency,
}: {
  item: ClientOfferItem;
  currency: string;
}) {
  const original = item.unit_amount_cents * item.quantity;
  const discount = itemDiscountCents(item);
  const finalPrice = original - discount;

  return (
    <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
      <div>
        <p className="font-medium">{item.name}</p>
        {item.description ? (
          <p className="mt-1 text-sm text-muted">{item.description}</p>
        ) : null}
        <p className="mt-1 text-xs text-muted">{billingLabel(item)}</p>
      </div>
      <div className="text-left sm:text-right">
        {discount > 0 ? (
          <>
            <p className="text-xs text-muted line-through">
              {formatMoney(original, currency)}
            </p>
            <p className="text-xs text-success">
              Save {formatMoney(discount, currency)}
            </p>
          </>
        ) : null}
        <p className="font-semibold">
          {finalPrice === 0 ? "Included" : formatMoney(finalPrice, currency)}
          {finalPrice > 0 && item.billing_type === "recurring"
            ? cadenceSuffix(item)
            : ""}
        </p>
      </div>
    </div>
  );
}

function DiscountInvestmentRow({
  item,
  currency,
}: {
  item: ClientOfferItem;
  currency: string;
}) {
  const durationNote = formatClientDiscountDurationNote(item);
  const secondaryNote = formatClientDiscountSecondaryNote(item);

  return (
    <div
      className="flex flex-col gap-2 border-l-2 border-success/25 bg-success/5 px-4 py-3 pl-5 sm:flex-row sm:items-start sm:justify-between"
    >
      <div>
        <p className="text-sm font-medium text-foreground">{item.name}</p>
        {durationNote ? (
          <p className="mt-0.5 text-xs text-muted">{durationNote}</p>
        ) : null}
        {secondaryNote ? (
          <p className="mt-0.5 text-xs text-muted/80">{secondaryNote}</p>
        ) : null}
      </div>
      <p className="text-sm font-semibold text-success sm:text-right">
        {formatClientDiscountAmountLabel(item, currency)}
      </p>
    </div>
  );
}

function AgreementLink({
  href,
  children,
}: {
  href?: string | null;
  children: string;
}) {
  if (!href) return children;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium text-foreground underline underline-offset-2"
    >
      {children}
    </a>
  );
}

export function ProposalClientView({
  offer,
  items,
  features,
  preview = false,
  acceptance,
  clientBusinessName,
  termsHref,
  sowHref,
}: {
  offer: ClientOffer;
  items: ClientOfferItem[];
  features: ClientOfferFeature[];
  preview?: boolean;
  acceptance?: React.ReactNode;
  clientBusinessName?: string | null;
  termsHref?: string | null;
  sowHref?: string | null;
}) {
  const totals = calculateOfferTotals(items);
  const investmentLayout = groupProposalInvestmentItems(items);
  const hasInvestmentLines = proposalInvestmentHasLineItems(investmentLayout);
  const hasDiscountLines = proposalInvestmentHasDiscountLines(investmentLayout);
  const dueToday = calculateAmountDueFirstCycle(totals);
  const planInclusions = offer.plan_inclusions ?? [];
  const setupInclusions = offer.setup_inclusions ?? [];
  const proposalOnly = resolveOfferBillingMethod(offer) === "proposal_only";
  const mixedRecurringCadence =
    totals.recurring_total_cents > 0 &&
    totals.annual_recurring_total_cents > 0;
  const annualPrepay = !proposalOnly && offerSupportsAnnualPrepay(totals);
  const annualPriceCents = annualPrepay
    ? annualPrepayCents(totals.recurring_total_cents)
    : 0;
  const platformItems = items
    .filter((item) => item.is_selected && isPlatformComponentItem(item))
    .sort((a, b) => a.sort_order - b.sort_order);
  const scopeBlocks = proposalScopeBlocks(
    features.map((feature) => feature.label),
  );

  return (
    <article className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
      <header className="border-b border-border bg-foreground px-6 py-8 text-white sm:px-10">
        <p className="text-xs font-semibold tracking-[0.22em] text-white/70 uppercase">
          Signal Works Digital
        </p>
        <h1 className="mt-4 max-w-3xl font-display text-3xl tracking-tight sm:text-5xl">
          {offer.title}
        </h1>
        {offer.short_summary ? (
          <p className="mt-4 max-w-2xl text-base leading-7 text-white/80">
            {offer.short_summary}
          </p>
        ) : null}
        {clientBusinessName ? (
          <p className="mt-4 text-sm font-medium text-white/70">
            Prepared for {clientBusinessName}
          </p>
        ) : null}
      </header>

      <div className="space-y-10 px-6 py-8 sm:px-10 sm:py-10">
        {offer.description ? (
          <section>
            <h2 className="text-xs font-semibold tracking-[0.16em] text-muted uppercase">
              Overview
            </h2>
            <div className="mt-4 whitespace-pre-wrap text-sm leading-7 text-foreground">
              {offer.description}
            </div>
          </section>
        ) : null}

        {scopeBlocks.length > 0 ? (
          <section>
            <h2 className="text-xs font-semibold tracking-[0.16em] text-muted uppercase">
              Scope &amp; Deliverables
            </h2>
            <div className="mt-4 space-y-4 text-sm leading-7">
              {scopeBlocks.map((block, index) =>
                block.kind === "list" ? (
                  <ul key={index} className="list-disc space-y-1 pl-5 marker:text-success">
                    {block.items.map((scopeItem, itemIndex) => (
                      <li key={`${scopeItem}-${itemIndex}`}>{scopeItem}</li>
                    ))}
                  </ul>
                ) : (
                  <p key={index} className="whitespace-pre-line">
                    {block.lines.join("\n")}
                  </p>
                ),
              )}
            </div>
          </section>
        ) : null}

        {planInclusions.length > 0 ? (
          <section>
            <h2 className="text-xs font-semibold tracking-[0.16em] text-muted uppercase">
              Included with This Plan
            </h2>
            <ul className="mt-4 grid gap-3 sm:grid-cols-2">
              {planInclusions.map((inclusion) => (
                <li key={inclusion} className="flex gap-3 text-sm leading-6">
                  <span className="mt-0.5 text-success" aria-hidden="true">
                    ✓
                  </span>
                  <span>{inclusion}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {setupInclusions.length > 0 ? (
          <section>
            <h2 className="text-xs font-semibold tracking-[0.16em] text-muted uppercase">
              Included Setup
            </h2>
            <ul className="mt-4 grid gap-3 sm:grid-cols-2">
              {setupInclusions.map((inclusion) => (
                <li key={inclusion} className="flex gap-3 text-sm leading-6">
                  <span className="mt-0.5 text-success" aria-hidden="true">
                    ✓
                  </span>
                  <span>{inclusion}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {platformItems.length > 0 ? (
          <section>
            <h2 className="text-xs font-semibold tracking-[0.16em] text-muted uppercase">
              Additional Platform Capabilities
            </h2>
            <div className="mt-4 divide-y divide-border rounded-xl border border-border">
              {platformItems.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col gap-1 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <p className="font-medium">{item.name}</p>
                  <p
                    className={
                      platformPricingModeFromItem(item) === "included"
                        ? "text-sm font-medium text-success"
                        : "text-sm font-semibold"
                    }
                  >
                    {platformPriceLabel(item, offer.currency)}
                  </p>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <section>
          <h2 className="text-xs font-semibold tracking-[0.16em] text-muted uppercase">
            Investment
          </h2>
          <div className="mt-4 divide-y divide-border rounded-xl border border-border">
            {hasInvestmentLines ? (
              <>
                {investmentLayout.groups.map((group) => (
                  <div key={group.billable.id}>
                    <BillableInvestmentRow
                      item={group.billable}
                      currency={offer.currency}
                    />
                    {group.discounts.map((discount) => (
                      <DiscountInvestmentRow
                        key={discount.id}
                        item={discount}
                        currency={offer.currency}
                      />
                    ))}
                  </div>
                ))}
                {investmentLayout.orphanDiscounts.map((discount) => (
                  <DiscountInvestmentRow
                    key={discount.id}
                    item={discount}
                    currency={offer.currency}
                  />
                ))}
              </>
            ) : (
              <p className="p-4 text-sm text-muted">
                Pricing has not been added yet.
              </p>
            )}
          </div>

          {hasInvestmentLines ? (
            <dl
              className={`mt-5 ml-auto max-w-md space-y-2 text-sm ${
                hasDiscountLines ? "border-t border-border pt-4" : ""
              }`}
            >
              {totals.recurring_total_cents > 0 ? (
                <div className="flex justify-between gap-6">
                  <dt className="text-muted">Monthly recurring</dt>
                  <dd className="font-medium">
                    {formatMoney(totals.recurring_total_cents, offer.currency)}/month
                  </dd>
                </div>
              ) : null}
              {annualPrepay ? (
                <div className="flex justify-between gap-6">
                  <dt className="text-muted">Annual prepay (1 month free)</dt>
                  <dd className="font-medium">
                    {formatMoney(annualPriceCents, offer.currency)}/year
                  </dd>
                </div>
              ) : null}
              {totals.annual_recurring_total_cents > 0 ? (
                <div className="flex justify-between gap-6">
                  <dt className="text-muted">Annual recurring</dt>
                  <dd className="font-medium">
                    {formatMoney(totals.annual_recurring_total_cents, offer.currency)}/year
                  </dd>
                </div>
              ) : null}
              {totals.initial_total_cents > 0 ? (
                <div className="flex justify-between gap-6">
                  <dt className="text-muted">One-time</dt>
                  <dd className="font-medium">
                    {formatMoney(totals.initial_total_cents, offer.currency)}
                  </dd>
                </div>
              ) : null}
              <div className="flex justify-between gap-6 border-t border-border pt-3 text-base">
                {proposalOnly ? (
                  <>
                    <dt className="font-semibold">Billing</dt>
                    <dd className="font-semibold">Handled separately</dd>
                  </>
                ) : (
                  <>
                    <dt className="font-semibold">Due today</dt>
                    <dd className="font-semibold">
                      {formatMoney(dueToday, offer.currency)}
                    </dd>
                  </>
                )}
              </div>
            </dl>
          ) : null}

          {!proposalOnly && mixedRecurringCadence ? (
            <div className="mt-5 rounded-xl border border-accent/25 bg-accent/5 p-4 text-sm">
              <p className="font-medium text-foreground">This agreement includes:</p>
              <p className="mt-2 text-muted">
                {formatMoney(totals.recurring_total_cents, offer.currency)}/month
                <br />
                {formatMoney(totals.annual_recurring_total_cents, offer.currency)}/year
                <br />
                Due today: {formatMoney(dueToday, offer.currency)}
              </p>
              <p className="mt-3 leading-6 text-muted">
                Because these services use different billing schedules, Stripe
                will confirm them in two secure checkout steps.
              </p>
            </div>
          ) : null}
        </section>

        {hasInvestmentLines ? (
          <section className="rounded-xl bg-background p-4 text-sm text-muted">
            <h2 className="font-medium text-foreground">Proposal terms</h2>
            <p className="mt-2 leading-6">
              {proposalOnly
                ? "Billing will be handled separately. No payment or Stripe billing change occurs when this proposal is accepted."
                : "One-time charges are due at checkout. Recurring services renew at the billing frequency shown above until canceled."}
            </p>
            {totals.recurring_total_cents > 0 ? (
              <p className="mt-2 leading-6">{MONTHLY_CANCELLATION_POLICY}</p>
            ) : null}
            {annualPrepay || totals.annual_recurring_total_cents > 0 ? (
              <p className="mt-2 leading-6">
                {ANNUAL_CANCELLATION_POLICY}
                {annualPrepay ? ` ${ANNUAL_PREPAY_NOTE}` : ""}
              </p>
            ) : null}
            {offer.requires_terms_acceptance ? (
              <p className="mt-2 leading-6">
                Acceptance of the applicable{" "}
                <AgreementLink href={termsHref}>Terms of Service</AgreementLink>{" "}
                and{" "}
                <AgreementLink href={sowHref}>Statement of Work</AgreementLink>{" "}
                is required before {proposalOnly ? "acceptance" : "payment"}.
              </p>
            ) : null}
          </section>
        ) : null}

        <section>
          <h2 className="text-xs font-semibold tracking-[0.16em] text-muted uppercase">
            {proposalOnly ? "Acceptance" : "Acceptance & Checkout"}
          </h2>
          <div className="mt-4">
            {preview ? (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled
                  className="rounded-md bg-accent px-4 py-2.5 text-sm font-medium text-white opacity-50"
                >
                  {proposalOnly
                    ? "Accept Proposal (disabled in preview mode)"
                    : "Checkout disabled in preview mode"}
                </button>
                <p className="text-xs text-muted">
                  Previewing does not accept, publish, send, or create billing.
                </p>
              </div>
            ) : (
              acceptance
            )}
          </div>
        </section>
      </div>
    </article>
  );
}
