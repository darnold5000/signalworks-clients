import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  alreadySent: null as { id: string } | null,
  recipient: null as { email: string; name: string | null } | null,
  tenantName: "Ada Co" as string | null,
  roleId: "role-1" as string | null,
  snapshot: {} as Record<string, unknown>,
  loseClaim: false,
}));

const mocks = vi.hoisted(() => ({
  createLink: vi.fn(),
  deliver: vi.fn(),
  log: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServiceClient: () => ({
    from: (table: string) => {
      let writing = false;
      const chain = {
        select: () => chain,
        eq: () => chain,
        is: () => chain,
        filter: () => chain,
        limit: () => chain,
        upsert: async () => ({ error: null }),
        update: () => {
          writing = true;
          return chain;
        },
        maybeSingle: async () => {
          if (table === "tenant_activity_log") return { data: state.alreadySent };
          if (table === "proposal_recipients") return { data: state.recipient };
          if (table === "tenants") {
            return { data: state.tenantName ? { display_name: state.tenantName } : null };
          }
          if (table === "purchases" && writing) {
            if (state.loseClaim || state.snapshot.portal_setup_email_sent === true) {
              return { data: null };
            }
            state.snapshot = { ...state.snapshot, portal_setup_email_sent: true };
            return { data: { id: "purchase-1" } };
          }
          if (table === "purchases") {
            return { data: { purchase_snapshot: state.snapshot } };
          }
          return { data: null };
        },
        single: async () => ({ data: state.roleId ? { id: state.roleId } : null }),
      };
      return chain;
    },
  }),
}));

vi.mock("@/lib/admin/client-invite-link", () => ({
  createClientPortalAccessLink: mocks.createLink,
  deliverClientInviteLink: mocks.deliver,
}));

vi.mock("@/lib/activity/log-tenant-activity", () => ({
  logTenantActivity: mocks.log,
}));

import { sendPortalSetupEmailAfterPayment } from "@/lib/portal/send-setup-after-payment";

describe("sendPortalSetupEmailAfterPayment", () => {
  beforeEach(() => {
    state.alreadySent = null;
    state.recipient = { email: "ada@example.com", name: "Ada Client" };
    state.tenantName = "Ada Co";
    state.roleId = "role-1";
    state.snapshot = {};
    state.loseClaim = false;
    mocks.createLink.mockReset();
    mocks.deliver.mockReset();
    mocks.log.mockReset();
    mocks.createLink.mockResolvedValue({
      inviteLink: "https://clients.example/setup",
      userId: "user-1",
      linkType: "invite",
    });
    mocks.deliver.mockResolvedValue({
      inviteMethod: "email",
      inviteEmailError: null,
    });
  });

  it("emails the payer a password setup link after payment", async () => {
    await sendPortalSetupEmailAfterPayment({
      tenantId: "tenant-1",
      purchaseId: "purchase-1",
      offerId: "offer-1",
      email: "payer@example.com",
      fullName: "Pat Payer",
    });

    expect(mocks.createLink).toHaveBeenCalledWith(expect.anything(), {
      email: "payer@example.com",
      fullName: "Pat Payer",
      tenantId: "tenant-1",
    });
    expect(mocks.deliver).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "payer@example.com",
        fullName: "Pat Payer",
        businessName: "Ada Co",
        linkType: "invite",
      }),
    );
    expect(mocks.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: "portal.setup_email_sent" }),
    );
  });

  it("uses the proposal recipient when Stripe has no email", async () => {
    await sendPortalSetupEmailAfterPayment({
      tenantId: "tenant-1",
      purchaseId: "purchase-1",
      offerId: "offer-1",
      email: null,
      fullName: null,
    });

    expect(mocks.deliver).toHaveBeenCalledWith(
      expect.objectContaining({ email: "ada@example.com", fullName: "Ada Client" }),
    );
  });

  it("does not create a second invite when another payment sync already claimed the email", async () => {
    state.loseClaim = true;

    await sendPortalSetupEmailAfterPayment({
      tenantId: "tenant-1",
      purchaseId: "purchase-1",
      offerId: "offer-1",
      email: "payer@example.com",
      fullName: "Pat Payer",
    });

    expect(mocks.createLink).not.toHaveBeenCalled();
    expect(mocks.deliver).not.toHaveBeenCalled();
  });

  it("does not send a second setup email for the same purchase", async () => {
    state.alreadySent = { id: "activity-1" };

    await sendPortalSetupEmailAfterPayment({
      tenantId: "tenant-1",
      purchaseId: "purchase-1",
      offerId: "offer-1",
      email: "payer@example.com",
      fullName: "Pat Payer",
    });

    expect(mocks.deliver).not.toHaveBeenCalled();
  });
});
