/**
 * Subscription Expiry & Reminder Sweep Job
 *
 * Runs daily to:
 *   1. Send expiry reminder emails at 15, 7, 3, and 1 day(s) remaining.
 *   2. Send an expired notice email once when a hospital crosses subscriptionExpiresAt (milestone 0).
 *   3. Track `lastExpiryReminderDays` so each milestone is emailed at most once per renewal cycle.
 */

import cron from "node-cron";
import Hospital from "../models/Hospital.js";
import AuditLog from "../models/AuditLog.js";
import { resolveSubscriptionState } from "../utils/subscription.js";
import { sendSubscriptionExpiringEmail, sendSubscriptionExpiredEmail } from "../services/mail.service.js";
import logger from "../utils/logger.js";

const REMINDER_MILESTONES = [15, 7, 3, 1];

export const sweepSubscriptions = async (now = new Date()) => {
  const hospitals = await Hospital.find({
    isActive: true,
    role: { $ne: "admin" },
    subscriptionExpiresAt: { $ne: null },
  })
    .select("_id hospitalName email role subscriptionType subscriptionExpiresAt gracePeriodEndsAt lastExpiryReminderDays")
    .lean();

  let remindersSent = 0;
  let expiredNotified = 0;

  for (const hospital of hospitals) {
    const state = resolveSubscriptionState(hospital, now);
    if (state.daysRemaining === null) continue;

    if (state.isExpired) {
      if (hospital.lastExpiryReminderDays !== 0) {
        const claimed = await Hospital.findOneAndUpdate(
          { _id: hospital._id, lastExpiryReminderDays: { $ne: 0 } },
          { $set: { lastExpiryReminderDays: 0 } },
        );
        if (claimed) {
          expiredNotified += 1;
          if (hospital.email) {
            sendSubscriptionExpiredEmail(hospital.email, {
              hospitalName: hospital.hospitalName,
              subscriptionType: state.subscriptionType,
              expiresAt: state.expiresAt,
            }).catch((err) =>
              logger.error({ event: "subscription_expired_email_failed", hospitalId: String(hospital._id), err }, "[Subscription Sweep] expired email failed"),
            );
          }
          AuditLog.create({
            userId: hospital._id,
            action: "SUBSCRIPTION_EXPIRED_NOTICE",
            status: "SUCCESS",
            details: {
              subscriptionType: state.subscriptionType,
              subscriptionExpiresAt: state.expiresAt,
            },
          }).catch(() => {});
        }
      }
      continue;
    }

    // Upcoming expiry reminders: pick the smallest milestone >= daysRemaining
    // (or exact/crossed milestone not yet sent).
    const matchedMilestone = REMINDER_MILESTONES.find(
      (m) => state.daysRemaining <= m && (hospital.lastExpiryReminderDays === null || hospital.lastExpiryReminderDays > m),
    );

    if (matchedMilestone !== undefined) {
      const claimed = await Hospital.findOneAndUpdate(
        {
          _id: hospital._id,
          $or: [
            { lastExpiryReminderDays: null },
            { lastExpiryReminderDays: { $gt: matchedMilestone } },
          ],
        },
        { $set: { lastExpiryReminderDays: matchedMilestone } },
      );

      if (claimed) {
        remindersSent += 1;
        if (hospital.email) {
          sendSubscriptionExpiringEmail(hospital.email, {
            hospitalName: hospital.hospitalName,
            subscriptionType: state.subscriptionType,
            daysRemaining: Math.max(1, state.daysRemaining),
            expiresAt: state.expiresAt,
          }).catch((err) =>
            logger.error({ event: "subscription_reminder_email_failed", hospitalId: String(hospital._id), err }, "[Subscription Sweep] reminder email failed"),
          );
        }
      }
    }
  }

  return { checked: hospitals.length, remindersSent, expiredNotified };
};

const scheduleSubscriptionSweep = () => {
  // Daily at 09:00 AM IST
  cron.schedule(
    "0 9 * * *",
    async () => {
      try {
        const result = await sweepSubscriptions();
        logger.info(
          { event: "subscription_sweep_run", ...result },
          `[Subscription Sweep] checked=${result.checked}, reminders=${result.remindersSent}, expired=${result.expiredNotified}`,
        );
      } catch (error) {
        logger.error({ event: "subscription_sweep_failed", err: error }, "[Subscription Sweep] error");
      }
    },
    { timezone: "Asia/Kolkata" },
  );

  logger.info({ event: "subscription_sweep_scheduled", cron: "0 9 * * *", timezone: "Asia/Kolkata" }, "[Subscription Sweep] scheduled");
};

export default scheduleSubscriptionSweep;
