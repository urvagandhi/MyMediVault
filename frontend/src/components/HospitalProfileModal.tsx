import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, Lock, Mail, MapPin, Phone, X } from "lucide-react";
import { Hospital } from "../types/auth";
import { getInitials, isPlaceholderLogo } from "../utils/avatar";

interface HospitalProfileModalProps {
  hospital: Hospital | null;
  isOpen: boolean;
  onClose: () => void;
}

export const HospitalProfileModal: React.FC<HospitalProfileModalProps> = ({
  hospital,
  isOpen,
  onClose,
}) => {
  const [copiedAuthCode, setCopiedAuthCode] = useState(false);

  // Close on Escape — parity with other modals (Profile contact-change, etc.)
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) setCopiedAuthCode(false);
  }, [isOpen]);

  if (!isOpen || !hospital) return null;

  const joinedDate = hospital.createdAt
    ? new Date(hospital.createdAt).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : null;

  const handleCopyAuthCode = async () => {
    if (!hospital.authCode) return;
    try {
      await navigator.clipboard.writeText(hospital.authCode);
      setCopiedAuthCode(true);
      setTimeout(() => setCopiedAuthCode(false), 2000);
    } catch {
      // Clipboard unavailable; ignore silently
    }
  };

  // Portal to document.body so the modal escapes the Navbar's stacking context.
  return createPortal(
    <div
      className="fixed inset-0 z-[100] overflow-y-auto"
      aria-labelledby="hospital-profile-title"
      role="dialog"
      aria-modal="true"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-neutral-900/50 backdrop-blur-sm"
        onClick={onClose}
      />

      <div className="flex min-h-full items-end justify-center p-4 sm:items-center sm:p-6">
        <div
          className="relative w-full sm:max-w-md bg-surface-white rounded-2xl shadow-modal ring-1 ring-neutral-200 overflow-hidden animate-scale-in motion-reduce:animate-none"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-4 p-6 pb-5 border-b border-neutral-100">
            <div className="flex items-center gap-3.5 min-w-0">
              {hospital.logoUrl && !isPlaceholderLogo(hospital.logoUrl) ? (
                <img
                  src={hospital.logoUrl}
                  alt={hospital.hospitalName}
                  className="w-14 h-14 rounded-xl object-cover border border-neutral-200 bg-surface-bg shrink-0"
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="w-14 h-14 rounded-xl bg-primary-50 border border-primary-100 text-primary-700 flex items-center justify-center font-heading font-semibold text-lg shrink-0"
                >
                  {getInitials(hospital.hospitalName)}
                </div>
              )}

              <div className="min-w-0">
                <h3
                  id="hospital-profile-title"
                  className="font-heading text-lg font-semibold text-neutral-900 truncate tracking-tight"
                >
                  {hospital.hospitalName}
                </h3>
                <div className="flex flex-wrap items-center gap-2 mt-1">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium ${
                      hospital.isActive
                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200/80"
                        : "bg-danger/10 text-danger border border-danger/20"
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        hospital.isActive ? "bg-emerald-600" : "bg-danger"
                      }`}
                      aria-hidden="true"
                    />
                    {hospital.isActive ? "Active" : "Inactive"}
                  </span>
                  {joinedDate && (
                    <span className="text-xs text-neutral-500 font-mono tabular-nums">
                      Joined {joinedDate}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="w-8 h-8 rounded-lg text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 flex items-center justify-center transition-colors duration-150 shrink-0"
            >
              <X size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>

          {/* Body */}
          <div className="p-6 space-y-4">
            {hospital.authCode && (
              <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-primary-50/70 border border-primary-100">
                <div className="flex items-center gap-2.5">
                  <Lock
                    size={15}
                    strokeWidth={1.75}
                    className="text-primary-600 shrink-0"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="text-[11px] font-medium text-primary-700/80">
                      Auth Code
                    </p>
                    <p className="font-mono tabular-nums text-base font-semibold text-primary-700 tracking-[0.2em]">
                      {hospital.authCode}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleCopyAuthCode}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-surface-white border border-primary-100 text-xs font-medium text-primary-700 hover:bg-primary-50 active:scale-[0.98] transition-[background-color,transform] duration-150 shrink-0"
                >
                  {copiedAuthCode ? (
                    <>
                      <Check size={13} strokeWidth={2} className="text-emerald-600" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy size={13} strokeWidth={1.5} />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            )}

            <dl className="divide-y divide-neutral-100 text-xs">
              <div className="flex items-center justify-between gap-4 py-3">
                <dt className="flex items-center gap-2 text-neutral-500 shrink-0">
                  <Mail size={14} strokeWidth={1.5} className="text-neutral-400" aria-hidden="true" />
                  <span>Email</span>
                </dt>
                <dd className="text-neutral-900 font-medium text-right break-all">
                  {hospital.email}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-4 py-3">
                <dt className="flex items-center gap-2 text-neutral-500 shrink-0">
                  <Phone size={14} strokeWidth={1.5} className="text-neutral-400" aria-hidden="true" />
                  <span>Phone</span>
                </dt>
                <dd className="text-neutral-900 font-mono tabular-nums text-right">
                  {hospital.phone || "—"}
                </dd>
              </div>

              <div className="flex items-start justify-between gap-4 py-3">
                <dt className="flex items-center gap-2 text-neutral-500 shrink-0 pt-0.5">
                  <MapPin size={14} strokeWidth={1.5} className="text-neutral-400" aria-hidden="true" />
                  <span>Address</span>
                </dt>
                <dd className="text-neutral-900 text-right leading-relaxed">
                  {hospital.address || "Not provided"}
                </dd>
              </div>
            </dl>
          </div>

          {/* Footer */}
          <div className="px-6 py-4 bg-neutral-50/70 border-t border-neutral-100 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-5 rounded-full border border-neutral-200 bg-surface-white hover:bg-neutral-50 active:scale-[0.98] text-xs font-medium text-neutral-700 transition-[background-color,transform] duration-150"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default HospitalProfileModal;
