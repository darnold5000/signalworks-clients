import type {
  ClientOfferStatus,
  TenantInternalStatus,
} from "@/lib/database/phase1-types";
import type { ClientStatus } from "@/lib/types";

export const OUTSTANDING_AGREEMENT_STATUSES: readonly ClientOfferStatus[] = [
  "published",
  "viewed",
];

export function hasOutstandingAgreement(statuses: readonly ClientOfferStatus[]): boolean {
  return statuses.some((status) => OUTSTANDING_AGREEMENT_STATUSES.includes(status));
}

/** Proposal send/view may set Awaiting agreement only before an admin picks a later status. */
export function proposalMayReplaceInternalStatus(
  stored: TenantInternalStatus | null | undefined,
): boolean {
  return (
    stored == null ||
    stored === "prospect" ||
    stored === "invited" ||
    stored === "onboarding" ||
    stored === "awaiting_agreement"
  );
}

export function resolveAgreementAwareInternalStatus(args: {
  storedStatus: TenantInternalStatus | null;
  tenantStatus: ClientStatus;
  offerStatuses: readonly ClientOfferStatus[];
}): TenantInternalStatus | null {
  if (args.storedStatus && !proposalMayReplaceInternalStatus(args.storedStatus)) {
    return args.storedStatus;
  }
  if (hasOutstandingAgreement(args.offerStatuses)) return "awaiting_agreement";
  if (args.storedStatus !== "awaiting_agreement") return args.storedStatus;
  return args.tenantStatus;
}
