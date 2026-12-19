import type { ClientOfferStatus } from "@/lib/database/phase1-types";

export const EDITABLE_OFFER_STATUSES = ["draft", "published", "viewed"] as const;
export const CANCELABLE_OFFER_STATUSES = ["published", "viewed"] as const;
export const DELETABLE_OFFER_STATUSES = ["draft", "canceled", "expired"] as const;

export function proposalCanBeEdited(status: ClientOfferStatus): boolean {
  return (EDITABLE_OFFER_STATUSES as readonly string[]).includes(status);
}

export function proposalCanBeCanceled(status: ClientOfferStatus): boolean {
  return (CANCELABLE_OFFER_STATUSES as readonly string[]).includes(status);
}

export function proposalCanBeDeleted(status: ClientOfferStatus): boolean {
  return (DELETABLE_OFFER_STATUSES as readonly string[]).includes(status);
}
