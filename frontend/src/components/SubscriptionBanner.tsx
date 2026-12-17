import React, { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useAuth } from "../hooks/useAuth";

interface SubscriptionExpiredDetail {
  title?: string;
  message?: string;
  dateLabel?: string;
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
  const [noticeDismissed, setNoticeDismissed] = useState(false);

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
          className="bg-danger/10 border-b border-danger/20 px-4 py-2 text-sm text-danger-dark"
        >
          <div className="max-w-7xl mx-auto w-full flex flex-wrap sm:flex-nowrap items-center justify-center gap-2.5 text-center">
            <p className="font-medium text-red-800">
              Your hospital {planLabel} expired{expiresLabel ? ` on ${expiresLabel}` : ""}. Read-only mode is active (uploads & downloads paused).
            </p>
            <button
              type="button"
              onClick={() =>
                setModalDetail({
                  title: "Subscription Expired",
                  dateLabel: "Expired on",
                  subscriptionExpiresAt: hospital.subscriptionExpiresAt || undefined,
                })
              }
              className="shrink-0 px-3 py-1 rounded-lg bg-red-600 text-white text-xs sm:text-sm font-semibold hover:bg-red-700 transition-colors"
            >
              Details
            </button>
          </div>
        </div>
      )}

      {showGraceBanner && !noticeDismissed && (
        <div
          role="status"
          className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-sm text-amber-900"
        >
          <div className="max-w-7xl mx-auto w-full flex items-center justify-center gap-3">
            <div className="flex-1 flex flex-wrap sm:flex-nowrap items-center justify-center gap-2.5 text-center">
              <p className="font-medium">
                Your {planLabel} expired{expiresLabel ? ` on ${expiresLabel}` : ""} and is in a grace period. Please renew to avoid restriction.
              </p>
              <button
                type="button"
                onClick={() =>
                  setModalDetail({
                    title: "Subscription in Grace Period",
                    message:
                      "Your hospital subscription has expired and is currently in a grace period. All clinical features remain temporarily available until the grace period ends.",
                    dateLabel: "Expired on",
                    subscriptionExpiresAt: hospital.subscriptionExpiresAt || undefined,
                  })
                }
                className="shrink-0 px-3 py-1 rounded-lg bg-amber-600 text-white text-xs sm:text-sm font-semibold hover:bg-amber-700 transition-colors"
              >
                Details
              </button>
            </div>
            <button
              type="button"
              onClick={() => setNoticeDismissed(true)}
              aria-label="Dismiss banner"
              className="shrink-0 p-1 rounded-lg text-amber-800 hover:bg-amber-200/60 transition-colors"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {showExpiringSoonBanner && !noticeDismissed && (
        <div
          role="status"
          className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-sm text-amber-900"
        >
          <div className="max-w-7xl mx-auto w-full flex items-center justify-center gap-3">
            <div className="flex-1 flex flex-wrap sm:flex-nowrap items-center justify-center gap-2.5 text-center">
              <p className="font-medium">
                Your {planLabel} expires in {daysRemaining} day{daysRemaining === 1 ? "" : "s"}
                {expiresLabel ? ` (${expiresLabel})` : ""}. Please renew to avoid interruption.
              </p>
              <button
                type="button"
                onClick={() =>
                  setModalDetail({
                    title: hospital.subscriptionType === "trial" ? "Trial Period" : "Subscription Expiring Soon",
                    message: `Your ${planLabel} expires in ${daysRemaining} day${daysRemaining === 1 ? "" : "s"}. All clinical features remain active during this period.`,
                    dateLabel: "Expires on",
                    subscriptionExpiresAt: hospital.subscriptionExpiresAt || undefined,
                  })
                }
                className="shrink-0 px-3 py-1 rounded-lg bg-amber-600 text-white text-xs sm:text-sm font-semibold hover:bg-amber-700 transition-colors"
              >
                Details
              </button>
            </div>
            <button
              type="button"
              onClick={() => setNoticeDismissed(true)}
              aria-label="Dismiss banner"
              className="shrink-0 p-1 rounded-lg text-amber-800 hover:bg-amber-200/60 transition-colors"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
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
              {modalDetail.title || "Subscription Expired"}
            </h3>
            <p className="mt-2 text-sm text-neutral-600 leading-relaxed">
              {modalDetail.message ||
                "Your hospital subscription has expired. Existing patient records remain viewable in read-only mode, while adding patients, uploading files, and downloading exports are disabled until renewal."}
            </p>
            {(modalDetail.subscriptionExpiresAt || expiresLabel) && (
              <p className="mt-3 text-xs font-medium text-neutral-500">
                {modalDetail.dateLabel || "Expired on"}: {formatExpiryDate(modalDetail.subscriptionExpiresAt) || expiresLabel}
              </p>
            )}
            <p className="mt-3 text-xs text-neutral-600 leading-relaxed bg-neutral-50 border border-neutral-200 rounded-xl px-3.5 py-2.5">
              To renew your access, please contact your account representative or email{" "}
              <a
                href="mailto:urvagandhi24@gmail.com"
                className="font-medium text-primary-700 hover:text-primary-800 underline underline-offset-2"
              >
                urvagandhi24@gmail.com
              </a>
              .
            </p>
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
