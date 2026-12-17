import React, { useEffect, useState } from "react";
import { useAuth } from "../hooks/useAuth";

interface SubscriptionExpiredDetail {
  message?: string;
  subscriptionExpiresAt?: string;
}

const formatExpiryDate = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
};

export const SubscriptionBanner: React.FC = () => {
  const { state } = useAuth();
  const hospital = state.hospital;
  const [modalDetail, setModalDetail] = useState<SubscriptionExpiredDetail | null>(null);

  useEffect(() => {
    const handler = (event: Event) => {
      const custom = event as CustomEvent<SubscriptionExpiredDetail>;
      setModalDetail(custom.detail || {});
    };
    window.addEventListener("subscription-expired", handler);
    return () => window.removeEventListener("subscription-expired", handler);
  }, []);

  if (!hospital || hospital.role === "admin") {
    return null;
  }

  const status = hospital.subscriptionStatus;
  const daysRemaining = hospital.daysRemaining ?? null;
  const expiresLabel = formatExpiryDate(hospital.subscriptionExpiresAt);
  const planLabel = hospital.subscriptionType === "trial" ? "trial" : "subscription";

  const showExpiredBanner = status === "expired" || hospital.isSubscriptionExpired;
  const showGraceBanner = status === "grace_period" || hospital.inGracePeriod;
  const showExpiringSoonBanner =
    !showExpiredBanner &&
    !showGraceBanner &&
    daysRemaining !== null &&
    daysRemaining >= 0 &&
    daysRemaining <= 7;

  return (
    <>
      {showExpiredBanner && (
        <div
          role="alert"
          className="bg-danger/10 border-b border-danger/20 px-4 py-2.5 text-xs sm:text-sm text-danger-dark flex items-center justify-between gap-3"
        >
          <div className="max-w-7xl mx-auto w-full flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium text-red-800">
              Your hospital {planLabel} expired{expiresLabel ? ` on ${expiresLabel}` : ""}. Read-only mode is active: you can view existing records, while creating patients, uploading files, and downloading exports are paused.
            </p>
            <button
              type="button"
              onClick={() => setModalDetail({ subscriptionExpiresAt: hospital.subscriptionExpiresAt || undefined })}
              className="shrink-0 px-3 py-1 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 transition-colors"
            >
              Renewal Info
            </button>
          </div>
        </div>
      )}

      {showGraceBanner && (
        <div
          role="status"
          className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 text-xs sm:text-sm text-amber-900"
        >
          <div className="max-w-7xl mx-auto w-full">
            <p className="font-medium">
              Your {planLabel} expired{expiresLabel ? ` on ${expiresLabel}` : ""} and is currently in a grace period. Please contact your administrator to renew before access is restricted.
            </p>
          </div>
        </div>
      )}

      {showExpiringSoonBanner && (
        <div
          role="status"
          className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs sm:text-sm text-amber-900"
        >
          <div className="max-w-7xl mx-auto w-full">
            <p className="font-medium">
              Your {planLabel} expires in {daysRemaining} day{daysRemaining === 1 ? "" : "s"}
              {expiresLabel ? ` (${expiresLabel})` : ""}. Please contact your administrator to renew.
            </p>
          </div>
        </div>
      )}

      {modalDetail && (
        <div
          className="fixed inset-0 z-50 bg-neutral-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="subscription-expired-title"
        >
          <div className="bg-white rounded-2xl shadow-xl max-w-md w-full p-6 border border-neutral-200">
            <h3 id="subscription-expired-title" className="text-lg font-bold text-neutral-900">
              Subscription Expired
            </h3>
            <p className="mt-2 text-sm text-neutral-600 leading-relaxed">
              {modalDetail.message ||
                "Your hospital subscription has expired. You can still view existing patient records, but adding patients, uploading files, and downloading exports are disabled until renewal."}
            </p>
            {(modalDetail.subscriptionExpiresAt || expiresLabel) && (
              <p className="mt-3 text-xs font-medium text-neutral-500">
                Expired on: {formatExpiryDate(modalDetail.subscriptionExpiresAt) || expiresLabel}
              </p>
            )}
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setModalDetail(null)}
                className="px-4 py-2 rounded-xl bg-primary-600 text-white text-sm font-semibold hover:bg-primary-700 transition-colors"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
