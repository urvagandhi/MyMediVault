import type { Hospital } from "../types/auth";

export const isHospitalReadOnly = (hospital?: Hospital | null): boolean => {
  if (!hospital || hospital.role === "admin") return false;
  return Boolean(hospital.isSubscriptionExpired || hospital.subscriptionStatus === "expired");
};

export const openSubscriptionExpiredModal = (hospital?: Hospital | null, message?: string): void => {
  window.dispatchEvent(
    new CustomEvent("subscription-expired", {
      detail: {
        message:
          message ||
          "Your hospital subscription has expired. You can still view existing patient records, but adding patients, uploading files, and downloading exports are disabled until renewal.",
        subscriptionExpiresAt: hospital?.subscriptionExpiresAt || undefined,
      },
    }),
  );
};
