import { beforeEach, describe, expect, it, vi } from "vitest";

const { isPlatformAdmin, maybeSingle, purchaseMaybeSingle, deleteOffer, stripeCancel } =
  vi.hoisted(() => ({
    isPlatformAdmin: vi.fn(),
    maybeSingle: vi.fn(),
    purchaseMaybeSingle: vi.fn(),
    deleteOffer: vi.fn(),
    stripeCancel: vi.fn(),
  }));

vi.mock("@/lib/auth", () => ({ isPlatformAdmin }));
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({ subscriptions: { cancel: stripeCancel } }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      if (table === "purchases") {
        return {
          select: () => ({
            eq: () => ({
              limit: () => ({ maybeSingle: purchaseMaybeSingle }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({ maybeSingle }),
          }),
        }),
        delete: () => ({ eq: deleteOffer }),
      };
    },
  }),
}));

import { DELETE } from "@/app/api/admin/clients/[tenantId]/offers/[offerId]/route";

describe("DELETE proposal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isPlatformAdmin.mockResolvedValue(true);
    maybeSingle.mockResolvedValue({ data: { status: "draft" } });
    purchaseMaybeSingle.mockResolvedValue({ data: null });
    deleteOffer.mockResolvedValue({ error: null });
  });

  it("deletes only the internal draft and never touches Stripe", async () => {
    const response = await DELETE(new Request("https://example.test"), {
      params: Promise.resolve({ tenantId: "tenant-1", offerId: "offer-1" }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(deleteOffer).toHaveBeenCalledWith("id", "offer-1");
    expect(stripeCancel).not.toHaveBeenCalled();
  });

  it("deletes a canceled proposal that has no payment record", async () => {
    maybeSingle.mockResolvedValue({ data: { status: "canceled" } });

    const response = await DELETE(new Request("https://example.test"), {
      params: Promise.resolve({ tenantId: "tenant-1", offerId: "offer-1" }),
    });

    expect(response.status).toBe(200);
    expect(deleteOffer).toHaveBeenCalledWith("id", "offer-1");
  });

  it("refuses to delete a sent proposal until it is canceled", async () => {
    maybeSingle.mockResolvedValue({ data: { status: "published" } });

    const response = await DELETE(new Request("https://example.test"), {
      params: Promise.resolve({ tenantId: "tenant-1", offerId: "offer-1" }),
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "Cancel this proposal before deleting it",
    });
    expect(deleteOffer).not.toHaveBeenCalled();
  });

  it("refuses to delete a purchased offer", async () => {
    maybeSingle.mockResolvedValue({ data: { status: "purchased" } });

    const response = await DELETE(new Request("https://example.test"), {
      params: Promise.resolve({ tenantId: "tenant-1", offerId: "offer-1" }),
    });

    expect(response.status).toBe(400);
    expect(deleteOffer).not.toHaveBeenCalled();
    expect(stripeCancel).not.toHaveBeenCalled();
  });
});
