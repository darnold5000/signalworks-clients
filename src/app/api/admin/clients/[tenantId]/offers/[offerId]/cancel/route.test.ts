import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  getCurrentProfile,
  isPlatformAdmin,
  maybeSingle,
  updateIn,
  getOfferWithItems,
  logTenantActivity,
} = vi.hoisted(() => ({
  getCurrentProfile: vi.fn(),
  isPlatformAdmin: vi.fn(),
  maybeSingle: vi.fn(),
  updateIn: vi.fn(),
  getOfferWithItems: vi.fn(),
  logTenantActivity: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentProfile, isPlatformAdmin }));
vi.mock("@/lib/offers/queries", () => ({ getOfferWithItems }));
vi.mock("@/lib/activity/log-tenant-activity", () => ({ logTenantActivity }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({ maybeSingle }),
        }),
      }),
      update: () => ({
        eq: () => ({
          eq: () => ({
            in: updateIn,
          }),
        }),
      }),
    }),
  }),
}));

import { POST } from "@/app/api/admin/clients/[tenantId]/offers/[offerId]/cancel/route";

describe("POST cancel proposal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getCurrentProfile.mockResolvedValue({ id: "admin-1" });
    isPlatformAdmin.mockResolvedValue(true);
    maybeSingle.mockResolvedValue({
      data: { id: "offer-1", title: "PCBA proposal", status: "published" },
    });
    updateIn.mockResolvedValue({ error: null });
    getOfferWithItems.mockResolvedValue({ id: "offer-1", status: "canceled" });
    logTenantActivity.mockResolvedValue(undefined);
  });

  it("cancels a sent proposal so the client link stops working", async () => {
    const response = await POST(new Request("https://example.test"), {
      params: Promise.resolve({ tenantId: "tenant-1", offerId: "offer-1" }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      offer: { id: "offer-1", status: "canceled" },
    });
    expect(updateIn).toHaveBeenCalledWith("status", ["published", "viewed"]);
    expect(logTenantActivity).toHaveBeenCalledOnce();
  });

  it("refuses to cancel a proposal that was already accepted", async () => {
    maybeSingle.mockResolvedValue({
      data: { id: "offer-1", title: "PCBA proposal", status: "accepted" },
    });

    const response = await POST(new Request("https://example.test"), {
      params: Promise.resolve({ tenantId: "tenant-1", offerId: "offer-1" }),
    });

    expect(response.status).toBe(400);
    expect(updateIn).not.toHaveBeenCalled();
  });
});
