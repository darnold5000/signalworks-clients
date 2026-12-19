import { describe, expect, it } from "vitest";
import {
  proposalCanBeCanceled,
  proposalCanBeDeleted,
  proposalCanBeEdited,
} from "@/lib/offers/offer-lifecycle";

describe("proposal lifecycle", () => {
  it("allows editing a draft or a sent proposal that is not yet accepted", () => {
    expect(proposalCanBeEdited("draft")).toBe(true);
    expect(proposalCanBeEdited("published")).toBe(true);
    expect(proposalCanBeEdited("viewed")).toBe(true);
    expect(proposalCanBeEdited("accepted")).toBe(false);
    expect(proposalCanBeEdited("checkout_started")).toBe(false);
    expect(proposalCanBeEdited("purchased")).toBe(false);
    expect(proposalCanBeEdited("canceled")).toBe(false);
  });

  it("allows canceling only a sent proposal that is still open", () => {
    expect(proposalCanBeCanceled("published")).toBe(true);
    expect(proposalCanBeCanceled("viewed")).toBe(true);
    expect(proposalCanBeCanceled("draft")).toBe(false);
    expect(proposalCanBeCanceled("accepted")).toBe(false);
    expect(proposalCanBeCanceled("purchased")).toBe(false);
  });

  it("allows deleting a draft or a proposal that can no longer be paid", () => {
    expect(proposalCanBeDeleted("draft")).toBe(true);
    expect(proposalCanBeDeleted("canceled")).toBe(true);
    expect(proposalCanBeDeleted("expired")).toBe(true);
    expect(proposalCanBeDeleted("published")).toBe(false);
    expect(proposalCanBeDeleted("viewed")).toBe(false);
    expect(proposalCanBeDeleted("purchased")).toBe(false);
  });
});
