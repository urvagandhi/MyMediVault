/**
 * Profile Page — Hospital Profile, Brand Logo, and Sensitive Contacts.
 *
 * Flows preserved:
 *   • Edit non-sensitive fields (hospitalName, address, logo) via PATCH /me
 *   • Edit sensitive fields (email, phone) via OTP modal:
 *       init -> OTP to NEW email (for email change) or current email (phone)
 *       verify -> commit
 */

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  AlertCircle,
  Building2,
  Check,
  ChevronRight,
  Image as ImageIcon,
  Lock,
  Mail,
  Phone,
  RefreshCw,
  Save,
  Upload,
  X,
} from "lucide-react";
import { ErrorMessage } from "../components/ErrorMessage";
import { useNetworkStatus } from "../components/NetworkStatus";
import { OtpInput } from "../components/OtpInput";
import PageLoader from "../components/PageLoader";
import Spinner from "../components/Spinner";
import { useAuth } from "../hooks/useAuth";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { useScrollToHash } from "../hooks/useScrollToHash";
import {
  Hospital,
  getCurrentHospital,
  initContactChange,
  patchProfile,
  resendContactChangeOtp,
  verifyContactChange,
} from "../services/hospitalService";
import { getInitials, isPlaceholderLogo } from "../utils/avatar";

type ContactField = "email" | "phone";

const Profile: React.FC = () => {
  const navigate = useNavigate();
  const { state, updateHospital } = useAuth();
  const networkStatus = useNetworkStatus();
  const isOnline = networkStatus === "online";
  useScrollToHash();
  useDocumentTitle("Profile — MyMediVault");

  const [hospital, setHospital] = useState<Hospital | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Profile form state
  const [hospitalName, setHospitalName] = useState("");
  const [address, setAddress] = useState("");
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);

  // Contact-change modal
  const [contactModal, setContactModal] = useState<{
    open: boolean;
    field: ContactField;
    step: "enter" | "otp";
    newValue: string;
    otp: string;
  }>({ open: false, field: "email", step: "enter", newValue: "", otp: "" });
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalLoading, setModalLoading] = useState(false);
  const [otpMessage, setOtpMessage] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  // Count down the resend cooldown every second
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setInterval(
      () => setResendCooldown((s) => Math.max(0, s - 1)),
      1000,
    );
    return () => clearInterval(t);
  }, [resendCooldown]);

  useEffect(() => {
    if (!state.isAuthenticated && !state.loading) navigate("/login");
  }, [state.isAuthenticated, state.loading, navigate]);

  useEffect(() => {
    (async () => {
      try {
        const me = await getCurrentHospital();
        setHospital(me);
        setHospitalName(me.hospitalName || "");
        setAddress(me.address || "");
      } catch (err: any) {
        setError(err?.message || "Failed to load profile");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const handleLogoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Clear the input value so re-picking the same file still fires onChange
    e.target.value = "";
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setError("Logo must be smaller than 2 MB");
      return;
    }
    setError(null);
    setLogoFile(file);
    setLogoPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
  };

  const cancelLogo = () => {
    if (logoPreview) URL.revokeObjectURL(logoPreview);
    setLogoFile(null);
    setLogoPreview(null);
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!hospital) return;
    const fields: { hospitalName?: string; address?: string } = {};
    if (hospitalName.trim() !== hospital.hospitalName)
      fields.hospitalName = hospitalName.trim();
    if (address.trim() !== (hospital.address || ""))
      fields.address = address.trim();

    if (!Object.keys(fields).length && !logoFile) {
      setError("Nothing to update");
      return;
    }
    if (fields.hospitalName !== undefined && fields.hospitalName.length < 3) {
      setError("Hospital name must be at least 3 characters");
      return;
    }

    setSaving(true);
    try {
      const updated = await patchProfile(fields, logoFile);
      setHospital(updated);
      updateHospital(updated);
      setLogoFile(null);
      setLogoPreview(null);
      setSuccess("Profile updated");
    } catch (err: any) {
      setError(err?.message || "Failed to update profile");
    } finally {
      setSaving(false);
    }
  };

  // ── Contact-change modal handlers ───────────────────────────────────────
  const openContactModal = (field: ContactField) => {
    setContactModal({
      open: true,
      field,
      step: "enter",
      newValue: "",
      otp: "",
    });
    setModalError(null);
    setOtpMessage(null);
    setResendCooldown(0);
    setResending(false);
  };

  const closeContactModal = () => {
    setContactModal((m) => ({ ...m, open: false }));
    setResendCooldown(0);
    setResending(false);
  };

  const sendContactOtp = async () => {
    setModalError(null);
    const { field, newValue } = contactModal;
    const trimmed = newValue.trim();
    if (!trimmed) return setModalError(`Enter the new ${field}`);

    if (field === "email") {
      const emailOk = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(
        trimmed,
      );
      if (!emailOk || trimmed.length > 254) {
        return setModalError(
          "Enter a valid email address (e.g. name@example.com).",
        );
      }
    }
    if (field === "phone") {
      if (!/^\d{10}$/.test(trimmed)) {
        return setModalError(
          "Phone number must be exactly 10 digits (e.g. 9876543210).",
        );
      }
    }

    setModalLoading(true);
    try {
      const payload =
        field === "email" ? { newEmail: trimmed } : { newPhone: trimmed };
      const response = await initContactChange(payload);
      setOtpMessage(response.message);
      setContactModal((m) => ({ ...m, step: "otp" }));
      setResendCooldown(60);
    } catch (err: any) {
      setModalError(err?.message || "Failed to send OTP");
    } finally {
      setModalLoading(false);
    }
  };

  const handleResendContactOtp = async () => {
    if (resending || resendCooldown > 0) return;
    setModalError(null);
    setResending(true);
    try {
      const response = await resendContactChangeOtp();
      setOtpMessage(response.message);
      setResendCooldown(response.data?.retryAfterSeconds ?? 60);
      setContactModal((m) => ({ ...m, otp: "" }));
    } catch (err: any) {
      const retry = err?.data?.retryAfterSeconds;
      if (typeof retry === "number") setResendCooldown(retry);
      setModalError(err?.message || "Failed to resend verification code.");
    } finally {
      setResending(false);
    }
  };

  const formatCooldown = (s: number) => {
    const mm = Math.floor(s / 60);
    const ss = s % 60;
    return `${mm}:${ss.toString().padStart(2, "0")}`;
  };

  const verifyContactOtp = async () => {
    setModalError(null);
    if (contactModal.otp.length !== 6)
      return setModalError("Enter the 6-digit code");
    setModalLoading(true);
    try {
      const updated = await verifyContactChange(contactModal.otp);
      setHospital(updated);
      updateHospital(updated);
      setSuccess(
        `${contactModal.field === "email" ? "Email" : "Phone number"} updated`,
      );
      closeContactModal();
    } catch (err: any) {
      setModalError(err?.message || "Verification failed");
      setContactModal((m) => ({ ...m, otp: "" }));
    } finally {
      setModalLoading(false);
    }
  };

  if (loading) {
    return <PageLoader label="Loading profile…" />;
  }

  const logoSrc =
    logoPreview ||
    (hospital?.logoUrl && !isPlaceholderLogo(hospital.logoUrl)
      ? hospital.logoUrl
      : null);

  const inputBase =
    "w-full h-10 bg-surface-white border border-neutral-200 rounded-xl px-3.5 text-sm text-neutral-900 placeholder:text-neutral-400 transition-[border-color,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100";

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-surface-bg">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {/* Header */}
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5">
          <div>
            <h1 className="font-heading text-2xl font-semibold tracking-tight text-neutral-900">
              Hospital Profile
            </h1>
            <p className="text-xs text-neutral-500 mt-0.5">
              Manage your hospital's brand identity, operational details, and
              verified contacts.
            </p>
          </div>
          {hospital && (
            <div className="inline-flex items-center gap-2 self-start sm:self-auto bg-surface-white border border-neutral-200 shadow-card px-3 py-1.5 rounded-full text-xs font-medium text-neutral-700">
              <span
                className={`w-2 h-2 rounded-full ${
                  isOnline ? "bg-emerald-500" : "bg-danger"
                }`}
                aria-hidden="true"
              />
              <span>{isOnline ? "System Online" : "Offline"}</span>
            </div>
          )}
        </header>

        {/* Banners */}
        {error && (
          <div className="mb-5">
            <ErrorMessage
              message={error}
              type="error"
              onClose={() => setError(null)}
            />
          </div>
        )}
        {success && (
          <div className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-xs text-emerald-900 animate-fade-in motion-reduce:animate-none">
            <div className="flex items-center gap-2.5">
              <Check
                size={16}
                strokeWidth={2}
                className="text-emerald-700 shrink-0"
                aria-hidden="true"
              />
              <span className="font-medium">{success}</span>
            </div>
            <button
              type="button"
              onClick={() => setSuccess(null)}
              aria-label="Dismiss"
              className="text-emerald-700/70 hover:text-emerald-900 transition-colors shrink-0"
            >
              <X size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Two-column workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start animate-fade-in motion-reduce:animate-none">
          {/* Left: Hospital Logo */}
          <aside className="lg:col-span-4 bg-surface-white rounded-2xl shadow-card border border-neutral-200 p-6">
            <div className="flex items-center gap-2 mb-5">
              <ImageIcon
                size={16}
                strokeWidth={1.75}
                className="text-primary-600 shrink-0"
                aria-hidden="true"
              />
              <h2 className="text-sm font-semibold text-neutral-900">
                Hospital Logo
              </h2>
            </div>

            <div className="bg-surface-bg/60 border border-neutral-200/80 rounded-xl p-6 flex flex-col items-center justify-center text-center">
              <div
                className={`w-24 h-24 rounded-2xl overflow-hidden mb-4 transition-shadow duration-150 ${
                  logoFile
                    ? "ring-2 ring-primary-500 ring-offset-2 ring-offset-surface-bg"
                    : "border border-neutral-200 bg-surface-white"
                }`}
              >
                {logoSrc ? (
                  <img
                    src={logoSrc}
                    alt="Hospital logo"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full bg-primary-50 text-primary-700 flex items-center justify-center font-heading font-semibold text-2xl">
                    {getInitials(hospital?.hospitalName)}
                  </div>
                )}
              </div>

              <p className="text-xs font-semibold text-neutral-900">
                Primary Logo
              </p>
              <p className="text-xs text-neutral-500 mt-0.5 mb-4">
                PNG, JPG, GIF, or WebP up to 2 MB
              </p>

              <div className="flex flex-wrap items-center justify-center gap-2">
                <label className="cursor-pointer inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full bg-surface-white text-primary-700 border border-neutral-200 hover:bg-primary-50 hover:border-primary-200 active:scale-[0.98] text-xs font-medium transition-[background-color,border-color,transform] duration-150">
                  <Upload size={13} strokeWidth={1.75} aria-hidden="true" />
                  <span>{logoFile ? "Choose different" : "Upload Logo"}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleLogoSelect}
                  />
                </label>
                {logoFile && (
                  <button
                    type="button"
                    onClick={cancelLogo}
                    className="h-8 px-3 rounded-full text-xs font-medium text-neutral-500 hover:text-danger hover:bg-surface-white transition-colors duration-150"
                  >
                    Cancel
                  </button>
                )}
              </div>

              {logoFile && (
                <div className="mt-4 w-full rounded-xl border border-primary-100 bg-primary-50/70 px-3 py-2.5 text-left flex items-start gap-2">
                  <AlertCircle
                    size={15}
                    strokeWidth={1.75}
                    className="text-primary-600 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-primary-700">
                      New logo staged
                    </p>
                    <p className="text-[11px] text-primary-700/80 truncate">
                      {logoFile.name}
                    </p>
                    <p className="text-[11px] text-neutral-600 mt-0.5">
                      Click <span className="font-semibold">Save Changes</span> to apply.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </aside>

          {/* Right: General Information + Sensitive Contacts */}
          <div className="lg:col-span-8 space-y-5">
            <form
              onSubmit={saveProfile}
              className="bg-surface-white rounded-2xl shadow-card border border-neutral-200 p-6"
            >
              <div className="flex items-center gap-2 mb-5">
                <Building2
                  size={16}
                  strokeWidth={1.75}
                  className="text-primary-600 shrink-0"
                  aria-hidden="true"
                />
                <h2 className="text-sm font-semibold text-neutral-900">
                  General Information
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="hospitalName"
                    className="block text-xs font-medium text-neutral-700 mb-1.5"
                  >
                    Hospital Name
                  </label>
                  <input
                    id="hospitalName"
                    type="text"
                    value={hospitalName}
                    onChange={(e) => setHospitalName(e.target.value)}
                    required
                    minLength={3}
                    className={inputBase}
                  />
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="address"
                    className="block text-xs font-medium text-neutral-700 mb-1.5"
                  >
                    Address
                  </label>
                  <input
                    id="address"
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Street, city, state, PIN"
                    className={inputBase}
                  />
                </div>
              </div>

              <div className="mt-5 pt-4 border-t border-neutral-100 flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="h-9 px-5 rounded-full bg-primary-600 hover:bg-primary-700 active:scale-[0.98] text-white text-xs font-medium transition-[background-color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
                >
                  {saving ? (
                    <>
                      <Spinner variant="heartbeat" size="sm" />
                      <span>Saving…</span>
                    </>
                  ) : (
                    <>
                      <Save size={14} strokeWidth={1.75} aria-hidden="true" />
                      <span>Save Changes</span>
                    </>
                  )}
                </button>
              </div>
            </form>

            {/* Sensitive Contacts */}
            <section
              id="contact-info"
              className="bg-surface-white rounded-2xl shadow-card border border-neutral-200 p-6 scroll-mt-24"
            >
              <div className="flex items-start gap-2.5 mb-4">
                <Lock
                  size={16}
                  strokeWidth={1.75}
                  className="text-primary-600 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div>
                  <h2 className="text-sm font-semibold text-neutral-900">
                    Verified Contacts
                  </h2>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    Changing your email or phone requires a one-time verification code.
                  </p>
                </div>
              </div>

              <div className="divide-y divide-neutral-100 border border-neutral-200 rounded-xl overflow-hidden">
                {/* Email row */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-surface-white">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-primary-50 border border-primary-100 flex items-center justify-center text-primary-600 shrink-0">
                      <Mail size={16} strokeWidth={1.75} aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-neutral-900">
                        Administrative Email
                      </p>
                      <p className="text-xs text-neutral-500 truncate mt-0.5">
                        {hospital?.email}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openContactModal("email")}
                    className="self-start sm:self-auto inline-flex items-center gap-1 h-8 px-3 rounded-full text-xs font-medium text-primary-700 bg-primary-50 hover:bg-primary-100 border border-primary-100 active:scale-[0.98] transition-[background-color,transform] duration-150 shrink-0"
                  >
                    <span>Change</span>
                    <ChevronRight size={13} strokeWidth={2} aria-hidden="true" />
                  </button>
                </div>

                {/* Phone row */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-surface-white">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-primary-50 border border-primary-100 flex items-center justify-center text-primary-600 shrink-0">
                      <Phone size={16} strokeWidth={1.75} aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-neutral-900">
                        Emergency Contact Line
                      </p>
                      <p className="text-xs text-neutral-500 font-mono tabular-nums truncate mt-0.5">
                        {hospital?.phone}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openContactModal("phone")}
                    className="self-start sm:self-auto inline-flex items-center gap-1 h-8 px-3 rounded-full text-xs font-medium text-primary-700 bg-primary-50 hover:bg-primary-100 border border-primary-100 active:scale-[0.98] transition-[background-color,transform] duration-150 shrink-0"
                  >
                    <span>Change</span>
                    <ChevronRight size={13} strokeWidth={2} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>

      {/* ── Contact-change modal — portaled to body ─── */}
      {contactModal.open &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] overflow-y-auto"
            role="dialog"
            aria-modal="true"
            aria-labelledby="contact-modal-title"
          >
            <div
              className="fixed inset-0 bg-neutral-900/50 backdrop-blur-sm"
              onClick={() => !modalLoading && closeContactModal()}
            />
            <div className="flex min-h-full items-end justify-center p-4 sm:items-center sm:p-6">
              <div
                className="relative w-full sm:max-w-md bg-surface-white rounded-2xl shadow-modal ring-1 ring-neutral-200 overflow-hidden animate-scale-in motion-reduce:animate-none"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="px-6 py-4 border-b border-neutral-100 flex items-start justify-between gap-4">
                  <div>
                    <h3
                      id="contact-modal-title"
                      className="font-heading text-base font-semibold text-neutral-900"
                    >
                      Change{" "}
                      {contactModal.field === "email" ? "Email" : "Phone Number"}
                    </h3>
                    <p className="text-xs text-neutral-500 mt-0.5">
                      Current:{" "}
                      <span className="font-medium text-neutral-700">
                        {hospital?.[contactModal.field]}
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => !modalLoading && closeContactModal()}
                    aria-label="Close"
                    className="w-8 h-8 rounded-lg text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 flex items-center justify-center transition-colors shrink-0"
                  >
                    <X size={16} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>

                <div className="p-6 space-y-4">
                  {modalError && (
                    <ErrorMessage
                      message={modalError}
                      type="error"
                      onClose={() => setModalError(null)}
                    />
                  )}

                  {contactModal.step === "enter" && (
                    <>
                      <label className="block">
                        <span className="block text-xs font-medium text-neutral-700 mb-1.5">
                          New {contactModal.field}
                        </span>
                        <input
                          type={contactModal.field === "email" ? "email" : "tel"}
                          inputMode={
                            contactModal.field === "phone" ? "numeric" : "email"
                          }
                          value={contactModal.newValue}
                          onChange={(e) => {
                            const v =
                              contactModal.field === "phone"
                                ? e.target.value.replace(/\D/g, "").slice(0, 10)
                                : e.target.value;
                            setContactModal((m) => ({ ...m, newValue: v }));
                          }}
                          placeholder={
                            contactModal.field === "email"
                              ? "name@example.com"
                              : "9876543210 (10 digits, no +91)"
                          }
                          maxLength={contactModal.field === "email" ? 254 : 10}
                          pattern={
                            contactModal.field === "phone"
                              ? "[0-9]{10}"
                              : undefined
                          }
                          autoFocus
                          required
                          className={inputBase}
                        />
                        {contactModal.field === "phone" && (
                          <span className="mt-1.5 block text-xs text-neutral-500">
                            Digits only — country code (+91) is added automatically.
                          </span>
                        )}
                      </label>
                      <p className="text-xs text-neutral-500 leading-relaxed">
                        {contactModal.field === "email"
                          ? "We'll email a verification code to the new address to confirm it."
                          : "We'll email a verification code to your current email."}
                      </p>
                    </>
                  )}

                  {contactModal.step === "otp" && (
                    <>
                      {otpMessage && (
                        <div className="rounded-xl border border-primary-100 bg-primary-50/70 text-primary-700 text-xs px-3.5 py-2.5">
                          {otpMessage}
                        </div>
                      )}
                      <OtpInput
                        length={6}
                        value={contactModal.otp}
                        onChange={(v) =>
                          setContactModal((m) => ({ ...m, otp: v }))
                        }
                        disabled={modalLoading}
                      />
                      <div className="flex items-center justify-center pt-1">
                        <button
                          type="button"
                          onClick={handleResendContactOtp}
                          disabled={resending || resendCooldown > 0 || modalLoading}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-500 hover:text-primary-700 disabled:text-neutral-400 disabled:cursor-not-allowed transition-colors font-mono tabular-nums"
                        >
                          <RefreshCw
                            size={13}
                            strokeWidth={1.75}
                            className={resending ? "animate-spin" : ""}
                            aria-hidden="true"
                          />
                          {resending
                            ? "Sending…"
                            : resendCooldown > 0
                              ? `Resend in ${formatCooldown(resendCooldown)}`
                              : "Resend code"}
                        </button>
                      </div>
                    </>
                  )}
                </div>

                <div className="px-6 py-4 bg-neutral-50/70 border-t border-neutral-100 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => !modalLoading && closeContactModal()}
                    disabled={modalLoading}
                    className="h-9 px-4 rounded-full text-xs font-medium text-neutral-700 bg-surface-white border border-neutral-200 hover:bg-neutral-50 disabled:opacity-50 transition-colors"
                  >
                    Cancel
                  </button>
                  {contactModal.step === "enter" ? (
                    <button
                      type="button"
                      onClick={sendContactOtp}
                      disabled={modalLoading}
                      className="h-9 px-5 inline-flex items-center justify-center gap-1.5 rounded-full text-xs font-medium text-white bg-primary-600 hover:bg-primary-700 active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed transition-[background-color,transform] duration-150"
                    >
                      {modalLoading && <Spinner variant="heartbeat" size="sm" />}
                      {modalLoading ? "Sending…" : "Send Code"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={verifyContactOtp}
                      disabled={modalLoading || contactModal.otp.length !== 6}
                      className="h-9 px-5 inline-flex items-center justify-center gap-1.5 rounded-full text-xs font-medium text-white bg-primary-600 hover:bg-primary-700 active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed transition-[background-color,transform] duration-150"
                    >
                      {modalLoading && <Spinner variant="heartbeat" size="sm" />}
                      {modalLoading ? "Verifying…" : "Verify & Save"}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};

export default Profile;
