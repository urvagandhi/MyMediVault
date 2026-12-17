import { jest } from "@jest/globals";

const {
  computeDefaultExpiry,
  parseSubscriptionDate,
  resolveSubscriptionState,
  formatSubscriptionFields,
} = await import("../utils/subscription.js");

describe("subscription utilities", () => {
  test("computeDefaultExpiry sets +15 days for trial and +1 year for subscription", () => {
    const base = new Date("2026-01-10T10:00:00.000Z");

    const trialExpiry = computeDefaultExpiry("trial", { now: base, trialDays: 15 });
    expect(trialExpiry.getTime()).toBeGreaterThan(base.getTime());
    const trialDiffDays = Math.round((trialExpiry.getTime() - base.getTime()) / (24 * 60 * 60 * 1000));
    expect(trialDiffDays).toBeGreaterThanOrEqual(15);
    expect(trialDiffDays).toBeLessThanOrEqual(16);

    const subExpiry = computeDefaultExpiry("subscription", { now: base });
    const subDiffDays = Math.round((subExpiry.getTime() - base.getTime()) / (24 * 60 * 60 * 1000));
    expect(subDiffDays).toBeGreaterThanOrEqual(365);
    expect(subDiffDays).toBeLessThanOrEqual(366);
  });

  test("parseSubscriptionDate normalizes YYYY-MM-DD to end of day IST", () => {
    const parsed = parseSubscriptionDate("2027-04-17");
    expect(parsed.provided).toBe(true);
    expect(parsed.error).toBeUndefined();
    expect(parsed.value.toISOString()).toBe("2027-04-17T18:29:59.999Z");

    const bad = parseSubscriptionDate("not-a-date");
    expect(bad.error).toBeDefined();
  });

  test("resolveSubscriptionState handles active, trialing, grace_period, expired, admin, and legacy null", () => {
    const now = new Date("2026-06-15T12:00:00.000Z");

    expect(resolveSubscriptionState({ role: "admin", subscriptionExpiresAt: new Date("2020-01-01") }, now)).toMatchObject({
      status: "active",
      isExpired: false,
    });

    expect(resolveSubscriptionState({ role: "hospital", subscriptionExpiresAt: null }, now)).toMatchObject({
      status: "active",
      isExpired: false,
      daysRemaining: null,
    });

    expect(
      resolveSubscriptionState(
        { role: "hospital", subscriptionType: "trial", subscriptionExpiresAt: new Date("2026-06-20T12:00:00.000Z") },
        now,
      ),
    ).toMatchObject({
      status: "trialing",
      isExpired: false,
      daysRemaining: 5,
    });

    expect(
      resolveSubscriptionState(
        {
          role: "hospital",
          subscriptionType: "subscription",
          subscriptionExpiresAt: new Date("2026-06-10T12:00:00.000Z"),
          gracePeriodEndsAt: new Date("2026-06-17T12:00:00.000Z"),
        },
        now,
      ),
    ).toMatchObject({
      status: "grace_period",
      isExpired: false,
      inGracePeriod: true,
    });

    expect(
      resolveSubscriptionState(
        {
          role: "hospital",
          subscriptionType: "subscription",
          subscriptionExpiresAt: new Date("2026-06-10T12:00:00.000Z"),
          gracePeriodEndsAt: new Date("2026-06-12T12:00:00.000Z"),
        },
        now,
      ),
    ).toMatchObject({
      status: "expired",
      isExpired: true,
      inGracePeriod: false,
    });
  });

  test("formatSubscriptionFields returns serialized status summary", () => {
    const now = new Date("2026-06-15T12:00:00.000Z");
    const summary = formatSubscriptionFields(
      {
        role: "hospital",
        subscriptionType: "subscription",
        subscriptionExpiresAt: new Date("2026-06-10T12:00:00.000Z"),
      },
      now,
    );
    expect(summary.subscriptionStatus).toBe("expired");
    expect(summary.isSubscriptionExpired).toBe(true);
    expect(summary.subscriptionExpiresAt).toBe("2026-06-10T12:00:00.000Z");
  });
});

describe("requireActiveSubscription middleware", () => {
  const mockFindById = jest.fn();

  beforeAll(async () => {
    jest.unstable_mockModule("../models/Hospital.js", () => ({
      default: {
        findById: mockFindById,
      },
    }));
  });

  const makeRes = () => {
    const res = { statusCode: 200, body: null };
    res.status = (code) => {
      res.statusCode = code;
      return res;
    };
    res.json = (payload) => {
      res.body = payload;
      return res;
    };
    return res;
  };

  test("blocks expired hospital with 403 SUBSCRIPTION_EXPIRED and allows active/grace/admin", async () => {
    const { requireActiveSubscription } = await import("../middleware/subscription.js");
    const next = jest.fn();

    // Expired hospital
    mockFindById.mockReturnValueOnce({
      select: () => ({
        lean: async () => ({
          role: "hospital",
          subscriptionType: "subscription",
          subscriptionExpiresAt: new Date("2020-01-01T00:00:00.000Z"),
          gracePeriodEndsAt: null,
        }),
      }),
    });
    const resExpired = makeRes();
    await requireActiveSubscription({ hospital: { id: "h1" } }, resExpired, next);
    expect(resExpired.statusCode).toBe(403);
    expect(resExpired.body.errorCode).toBe("SUBSCRIPTION_EXPIRED");
    expect(next).not.toHaveBeenCalled();

    // Active hospital
    mockFindById.mockReturnValueOnce({
      select: () => ({
        lean: async () => ({
          role: "hospital",
          subscriptionType: "trial",
          subscriptionExpiresAt: new Date("2099-01-01T00:00:00.000Z"),
          gracePeriodEndsAt: null,
        }),
      }),
    });
    const resActive = makeRes();
    await requireActiveSubscription({ hospital: { id: "h2" } }, resActive, next);
    expect(next).toHaveBeenCalledTimes(1);

    // Admin account bypasses expiry
    mockFindById.mockReturnValueOnce({
      select: () => ({
        lean: async () => ({
          role: "admin",
          subscriptionType: "subscription",
          subscriptionExpiresAt: new Date("2020-01-01T00:00:00.000Z"),
        }),
      }),
    });
    const resAdmin = makeRes();
    await requireActiveSubscription({ hospital: { id: "admin1" } }, resAdmin, next);
    expect(next).toHaveBeenCalledTimes(2);
  });
});
