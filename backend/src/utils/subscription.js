const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const getSubscriptionExpiryMode = () => {
  const mode = (process.env.SUBSCRIPTION_EXPIRY_MODE || "readonly").trim().toLowerCase();
  return mode === "lockout" ? "lockout" : "readonly";
};

export const getDefaultTrialDays = () => {
  const parsed = Number.parseInt(process.env.DEFAULT_TRIAL_DAYS || "15", 10);
  if (Number.isNaN(parsed) || parsed < 1 || parsed > 90) return 15;
  return parsed;
};

/**
 * Parse a date string or Date into a Date object.
 * Date-only strings ("YYYY-MM-DD") are normalized to 23:59:59.999 IST (+05:30)
 * so a hospital expiring "today" retains access through the end of that day.
 */
export const parseSubscriptionDate = (value) => {
  if (value === undefined) return { provided: false, value: undefined };
  if (value === null || value === "") return { provided: true, value: null };

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      return { provided: true, error: "Invalid date value" };
    }
    return { provided: true, value };
  }

  const raw = String(value).trim();
  if (DATE_ONLY_REGEX.test(raw)) {
    const parsed = new Date(`${raw}T23:59:59.999+05:30`);
    if (Number.isNaN(parsed.getTime())) {
      return { provided: true, error: "Invalid date value" };
    }
    return { provided: true, value: parsed };
  }

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return { provided: true, error: "Invalid date format. Expected ISO date or YYYY-MM-DD." };
  }
  return { provided: true, value: parsed };
};

/**
 * Compute default expiry date from `now`:
 * - trial: now + trialDays (default 15, clamped 1..90)
 * - subscription: now + 1 year
 */
export const computeDefaultExpiry = (subscriptionType = "subscription", options = {}) => {
  const now = options.now ? new Date(options.now) : new Date();
  const target = new Date(now.getTime());

  if (subscriptionType === "trial") {
    const rawDays = Number.parseInt(options.trialDays ?? getDefaultTrialDays(), 10);
    const days = Number.isNaN(rawDays) ? getDefaultTrialDays() : Math.min(Math.max(rawDays, 1), 90);
    target.setDate(target.getDate() + days);
  } else {
    target.setFullYear(target.getFullYear() + 1);
  }

  // Normalize to end of day in IST (+05:30)
  const istDateStr = target.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  return new Date(`${istDateStr}T23:59:59.999+05:30`);
};

/**
 * Resolve the current subscription status for a hospital document or plain object.
 */
export const resolveSubscriptionState = (hospital, now = new Date()) => {
  const expiryMode = getSubscriptionExpiryMode();
  const subscriptionType = hospital?.subscriptionType === "trial" ? "trial" : "subscription";

  if (hospital?.role === "admin") {
    return {
      status: "active",
      isExpired: false,
      inGracePeriod: false,
      daysRemaining: null,
      expiresAt: null,
      graceEndsAt: null,
      subscriptionType: "subscription",
      expiryMode,
    };
  }

  const expiresAt = hospital?.subscriptionExpiresAt ? new Date(hospital.subscriptionExpiresAt) : null;
  if (!expiresAt || Number.isNaN(expiresAt.getTime())) {
    return {
      status: "active",
      isExpired: false,
      inGracePeriod: false,
      daysRemaining: null,
      expiresAt: null,
      graceEndsAt: null,
      subscriptionType,
      expiryMode,
    };
  }

  const graceEndsAt = hospital?.gracePeriodEndsAt ? new Date(hospital.gracePeriodEndsAt) : null;
  const validGrace = graceEndsAt && !Number.isNaN(graceEndsAt.getTime()) ? graceEndsAt : null;
  const daysRemaining = Math.ceil((expiresAt.getTime() - now.getTime()) / MS_PER_DAY);

  if (now <= expiresAt) {
    return {
      status: subscriptionType === "trial" ? "trialing" : "active",
      isExpired: false,
      inGracePeriod: false,
      daysRemaining,
      expiresAt,
      graceEndsAt: validGrace,
      subscriptionType,
      expiryMode,
    };
  }

  if (validGrace && now <= validGrace) {
    return {
      status: "grace_period",
      isExpired: false,
      inGracePeriod: true,
      daysRemaining,
      expiresAt,
      graceEndsAt: validGrace,
      subscriptionType,
      expiryMode,
    };
  }

  return {
    status: "expired",
    isExpired: true,
    inGracePeriod: false,
    daysRemaining,
    expiresAt,
    graceEndsAt: validGrace,
    subscriptionType,
    expiryMode,
  };
};

/**
 * Build serialized subscription fields for API responses (login, /me, hospitals list).
 */
export const formatSubscriptionFields = (hospital, now = new Date()) => {
  const state = resolveSubscriptionState(hospital, now);
  const isAdmin = hospital?.role === "admin";
  return {
    subscriptionType: state.subscriptionType,
    subscriptionStartsAt: isAdmin ? null : (hospital?.subscriptionStartsAt || null),
    subscriptionExpiresAt: state.expiresAt ? state.expiresAt.toISOString() : null,
    gracePeriodEndsAt: state.graceEndsAt ? state.graceEndsAt.toISOString() : null,
    subscriptionNotes: isAdmin ? "" : (hospital?.subscriptionNotes || ""),
    subscriptionStatus: state.status,
    daysRemaining: state.daysRemaining,
    isSubscriptionExpired: state.isExpired,
    inGracePeriod: state.inGracePeriod,
  };
};
