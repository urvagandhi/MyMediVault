import Hospital from "../models/Hospital.js";
import { resolveSubscriptionState } from "../utils/subscription.js";

/**
 * Enforce active subscription for write, upload, and download operations.
 * Super-admins (role === "admin") are always exempt.
 * Hospitals in "readonly" expired state can still log in and view records,
 * but receive 403 SUBSCRIPTION_EXPIRED on restricted mutations and exports.
 */
export const requireActiveSubscription = async (req, res, next) => {
  try {
    const hospitalId = req.hospital?.id;
    if (!hospitalId) {
      return res.status(401).json({
        success: false,
        errorCode: "TOKEN_INVALID",
        message: "Unauthorized",
      });
    }

    if (req.hospital?.role === "admin") {
      return next();
    }

    const hospital = await Hospital.findById(hospitalId)
      .select("role subscriptionType subscriptionExpiresAt gracePeriodEndsAt")
      .lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    const state = resolveSubscriptionState(hospital);
    if (state.isExpired) {
      return res.status(403).json({
        success: false,
        errorCode: "SUBSCRIPTION_EXPIRED",
        message: "Your hospital subscription has expired. Please contact your administrator to renew.",
        subscriptionExpiresAt: state.expiresAt,
        subscriptionStatus: state.status,
      });
    }

    next();
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Subscription check failed",
    });
  }
};

export default requireActiveSubscription;
