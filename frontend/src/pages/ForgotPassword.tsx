/**
 * Forgot Password — 3-step public flow
 *
 * Step 1 (identifier): user enters email or phone -> /forgot-password/init
 *                      always shows the "check your email" screen
 * Step 2 (otp):        user enters 6-digit code -> /forgot-password/verify
 *                      -> stashes PASSWORD_RESET temp token in sessionStorage
 * Step 3 (reset):      user sets new password -> /forgot-password/reset
 *                      -> sends them to /login on success
 */

import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Eye,
  EyeOff,
  Info,
  Mail,
  Phone,
  User,
  X,
} from "lucide-react";
import { FORGOT_BG_ASSETS } from "../assets/auth/manifest";
import {
  AuthPanelMessage,
  AuthSplitLayout,
  pickAuthPanelAsset,
  pickAuthPanelMessage,
} from "../components/AuthSplitLayout";
import { OtpInput } from "../components/OtpInput";
import Spinner from "../components/Spinner";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import authService from "../services/authService";

type Step = "identifier" | "otp" | "reset" | "done";

const SUPPORT_EMAIL = "urvagandhi24@gmail.com";

const FORGOT_PASSWORD_PANEL_MESSAGES: readonly AuthPanelMessage[] = [
  {
    headline: "Account recovery, protected by two-step verification",
    description:
      "Reset codes are delivered only to your registered hospital email and expire automatically to keep patient records secure.",
  },
  {
    headline: "Reset your password without compromising clinical access",
    description:
      "Verify your identity with a one-time 6-digit code before setting a new password for your hospital account.",
  },
  {
    headline: "Automatic session sign-out on every password reset",
    description:
      "Updating your password immediately signs out all other active devices to protect your hospital's records.",
  },
  {
    headline: "Guided recovery for hospital administrators and staff",
    description:
      "Use your registered email or phone number to request a fresh verification code and restore access.",
  },
];

const detectIdentifierType = (value: string): "email" | "phone" | "unknown" => {
  if (value.includes("@")) return "email";
  const cleaned = value.replace(/[\s\-()]/g, "");
  if (/^\+?\d{7,15}$/.test(cleaned)) return "phone";
  return "unknown";
};

const getIdentifierError = (value: string): string | null => {
  if (!value.trim()) return "Email or phone number is required";
  const type = detectIdentifierType(value);
  if (type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return "Invalid email format";
  if (type === "phone") {
    const cleaned = value.replace(/[\s\-()]/g, "");
    if (!/^\+?[1-9]\d{6,14}$/.test(cleaned)) return "Invalid phone number";
  }
  if (type === "unknown") return "Please enter a valid email or phone number";
  return null;
};

const RULES = [
  { key: "length", label: "At least 8 characters", test: (p: string) => p.length >= 8 },
  { key: "upper", label: "One uppercase letter", test: (p: string) => /[A-Z]/.test(p) },
  { key: "lower", label: "One lowercase letter", test: (p: string) => /[a-z]/.test(p) },
  { key: "number", label: "One number", test: (p: string) => /[0-9]/.test(p) },
  { key: "special", label: "One special character", test: (p: string) => /[\W_]/.test(p) },
] as const;

const STRENGTH_LABELS = [
  { label: "Too weak", tone: "text-danger" },
  { label: "Weak", tone: "text-danger" },
  { label: "Fair", tone: "text-warning" },
  { label: "Good", tone: "text-primary-700" },
  { label: "Strong", tone: "text-emerald-700" },
  { label: "Very strong", tone: "text-emerald-700" },
] as const;

/** Same ruleset as the backend (/forgot-password/reset) so we fail early. */
const validatePasswordPolicy = (pw: string): string | null => {
  if (pw.length < 8) return "Password must be at least 8 characters";
  if (!/[A-Z]/.test(pw)) return "Password must contain an uppercase letter";
  if (!/[a-z]/.test(pw)) return "Password must contain a lowercase letter";
  if (!/[0-9]/.test(pw)) return "Password must contain a number";
  if (!/[\W_]/.test(pw)) return "Password must contain a special character";
  return null;
};

export const ForgotPassword: React.FC = () => {
  const navigate = useNavigate();

  const [step, setStep] = useState<Step>("identifier");
  const [identifier, setIdentifier] = useState("");
  const [otp, setOtp] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [resendIn, setResendIn] = useState(0);

  useDocumentTitle("Forgot Password — MyMediVault");

  // Clear any stale reset token on mount to avoid mixing flows.
  useEffect(() => {
    sessionStorage.removeItem("resetToken");
  }, []);

  // Resend cooldown tick
  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setInterval(() => setResendIn((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [resendIn]);

  // ── Step 1: Send OTP ───────────────────────────────────────────────────
  const submitIdentifier = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const idErr = getIdentifierError(identifier);
    if (idErr) return setError(idErr);

    setLoading(true);
    try {
      await authService.forgotPasswordInit(identifier.trim());
      setInfo("If that account exists, a reset code was sent to the registered email.");
      setResendIn(60);
      setStep("otp");
    } catch (err: any) {
      setError(err?.message || "Unable to send reset code");
    } finally {
      setLoading(false);
    }
  };

  const resendOtp = async () => {
    if (resendIn > 0) return;
    setError(null);
    setLoading(true);
    try {
      await authService.forgotPasswordInit(identifier.trim());
      setInfo("Reset code sent again. Check your email.");
      setResendIn(60);
    } catch (err: any) {
      setError(err?.message || "Unable to resend code");
    } finally {
      setLoading(false);
    }
  };

  // ── Step 2: Verify OTP ─────────────────────────────────────────────────
  const submitOtp = async (val: string) => {
    setError(null);
    if (val.length !== 6) return setError("Enter the 6-digit code");
    setLoading(true);
    try {
      await authService.forgotPasswordVerify(identifier.trim(), val);
      setInfo(null);
      setStep("reset");
    } catch (err: any) {
      setError(err?.message || "Invalid or expired code");
      setOtp("");
    } finally {
      setLoading(false);
    }
  };

  // Auto-verify once the 6 digits are entered
  useEffect(() => {
    if (step === "otp" && otp.length === 6 && !loading) {
      void submitOtp(otp);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [otp, step]);

  // ── Step 3: Set New Password ───────────────────────────────────────────
  const submitReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const pwErr = validatePasswordPolicy(newPassword);
    if (pwErr) return setError(pwErr);
    if (newPassword !== confirm) return setError("Passwords do not match");

    setLoading(true);
    try {
      await authService.forgotPasswordReset(newPassword);
      setStep("done");
    } catch (err: any) {
      setError(err?.message || "Password reset failed");
    } finally {
      setLoading(false);
    }
  };

  const identifierType = useMemo(
    () => (identifier ? detectIdentifierType(identifier) : null),
    [identifier],
  );

  const panelMessage = useMemo(
    () =>
      pickAuthPanelMessage(
        "mmv_forgot_pw_panel_idx",
        FORGOT_PASSWORD_PANEL_MESSAGES,
      ),
    [],
  );

  const panelIllustration = useMemo(
    () =>
      pickAuthPanelAsset(
        "mmv_forgot_pw_img_idx",
        FORGOT_BG_ASSETS,
      ),
    [],
  );

  const ruleState = useMemo(
    () => RULES.map((r) => ({ ...r, ok: newPassword ? r.test(newPassword) : false })),
    [newPassword],
  );
  const satisfiedCount = ruleState.filter((r) => r.ok).length;
  const confirmMatches = confirm.length > 0 && newPassword === confirm;
  const confirmMismatch = confirm.length > 0 && newPassword !== confirm;
  const strengthIdx = Math.min(satisfiedCount, STRENGTH_LABELS.length - 1);

  const inputClass =
    "w-full h-11 px-4 rounded-xl text-sm text-neutral-900 placeholder:text-neutral-400 bg-neutral-100/80 border border-transparent transition-[background-color,border-color,box-shadow] duration-150 focus:outline-none focus:bg-white focus:border-neutral-300 focus:ring-2 focus:ring-neutral-900/10";

  const headingByStep: Record<Step, { title: string; subtitle: string }> = {
    identifier: {
      title: "Reset password",
      subtitle: "Enter your registered email or phone number to receive a 6-digit reset code.",
    },
    otp: {
      title: "Check your email",
      subtitle: "Enter the 6-digit verification code sent to your registered email address.",
    },
    reset: {
      title: "Set new password",
      subtitle: "Choose a strong password. This will sign out all other active devices.",
    },
    done: {
      title: "Password updated",
      subtitle: "You can now sign in with your new password. All other sessions were signed out.",
    },
  };

  const { title, subtitle } = headingByStep[step];

  return (
    <AuthSplitLayout
      panelHeadline={panelMessage.headline}
      panelDescription={panelMessage.description}
      panelIllustration={panelIllustration}
      onLogoClick={() => navigate("/login")}
    >
      <div className="text-center mb-7">
        <h1 className="font-heading text-2xl sm:text-[28px] font-semibold tracking-tight text-neutral-900">
          {title}
        </h1>
        <p className="text-xs sm:text-sm text-neutral-500 mt-2 leading-relaxed">
          {subtitle}
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2.5 rounded-xl border border-danger/25 bg-danger/5 px-3.5 py-2.5 text-xs text-danger"
        >
          <AlertCircle
            size={16}
            strokeWidth={1.75}
            className="shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <span className="flex-1 leading-relaxed">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss error"
            className="text-danger/70 hover:text-danger transition-colors shrink-0"
          >
            <X size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      )}

      {info && !error && (
        <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900">
          <Info
            size={16}
            strokeWidth={1.75}
            className="text-emerald-700 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <span className="leading-relaxed">{info}</span>
        </div>
      )}

      {/* ── Step 1: Identifier ──────────────────────────────────── */}
      {step === "identifier" && (
        <form onSubmit={submitIdentifier} className="space-y-4" noValidate>
          <div>
            <label htmlFor="reset-identifier" className="sr-only">
              Email or phone number
            </label>
            <div className="relative">
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 transition-colors duration-150 ${
                  identifierType === "email" || identifierType === "phone"
                    ? "text-emerald-700"
                    : "text-neutral-400"
                }`}
              >
                {identifierType === "email" ? (
                  <Mail size={16} strokeWidth={1.75} />
                ) : identifierType === "phone" ? (
                  <Phone size={16} strokeWidth={1.75} />
                ) : (
                  <User size={16} strokeWidth={1.5} />
                )}
              </span>
              <input
                id="reset-identifier"
                type="text"
                inputMode="email"
                autoComplete="username"
                autoFocus
                required
                placeholder="Email or phone number"
                value={identifier}
                onChange={(e) => {
                  setIdentifier(e.target.value);
                  setError(null);
                }}
                className={`${inputClass} pl-10`}
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full h-11 bg-neutral-900 hover:bg-neutral-800 active:scale-[0.99] text-white rounded-xl text-sm font-medium transition-[background-color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] disabled:opacity-60 disabled:cursor-not-allowed disabled:active:scale-100 flex items-center justify-center gap-2"
          >
            {loading ? (
              <>
                <Spinner variant="heartbeat" size="sm" />
                <span>Sending…</span>
              </>
            ) : (
              <span>Send reset code</span>
            )}
          </button>

          <div className="pt-1 text-center">
            <button
              type="button"
              onClick={() => navigate("/login")}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-500 hover:text-neutral-900 transition-colors duration-150"
            >
              <ArrowLeft size={14} strokeWidth={1.5} aria-hidden="true" />
              <span>Back to sign in</span>
            </button>
          </div>
        </form>
      )}

      {/* ── Step 2: OTP ─────────────────────────────────────────── */}
      {step === "otp" && (
        <div className="space-y-5">
          <OtpInput length={6} value={otp} onChange={setOtp} disabled={loading} />

          <button
            type="button"
            onClick={() => void submitOtp(otp)}
            disabled={loading || otp.length !== 6}
            className="w-full h-11 bg-neutral-900 hover:bg-neutral-800 active:scale-[0.99] text-white rounded-xl text-sm font-medium transition-[background-color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 flex items-center justify-center gap-2"
          >
            {loading ? (
              <>
                <Spinner variant="heartbeat" size="sm" />
                <span>Verifying…</span>
              </>
            ) : (
              <span>Verify code</span>
            )}
          </button>

          <div className="flex items-center justify-between text-xs pt-1">
            <button
              type="button"
              onClick={() => {
                setStep("identifier");
                setOtp("");
                setError(null);
                setInfo(null);
              }}
              className="inline-flex items-center gap-1 text-neutral-500 hover:text-neutral-900 transition-colors duration-150"
            >
              <ArrowLeft size={13} strokeWidth={1.5} aria-hidden="true" />
              <span>Change email or phone</span>
            </button>
            <button
              type="button"
              onClick={resendOtp}
              disabled={resendIn > 0 || loading}
              className="font-medium text-emerald-700 hover:text-emerald-800 hover:underline disabled:text-neutral-400 disabled:no-underline font-mono tabular-nums"
            >
              {resendIn > 0 ? `Resend in ${resendIn}s` : "Resend code"}
            </button>
          </div>
        </div>
      )}

      {/* ── Step 3: Set New Password ────────────────────────────── */}
      {step === "reset" && (
        <form onSubmit={submitReset} className="space-y-4" noValidate>
          <div>
            <label htmlFor="new-password" className="sr-only">
              New password
            </label>
            <div className="relative">
              <input
                id="new-password"
                type={showNewPassword ? "text" : "password"}
                autoComplete="new-password"
                autoFocus
                required
                placeholder="New password"
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  setError(null);
                }}
                className={`${inputClass} pr-11 font-mono tracking-wide`}
              />
              <button
                type="button"
                onClick={() => setShowNewPassword((s) => !s)}
                aria-label={showNewPassword ? "Hide password" : "Show password"}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-neutral-400 hover:text-neutral-700 rounded-lg transition-colors duration-150"
              >
                {showNewPassword ? (
                  <EyeOff size={16} strokeWidth={1.5} aria-hidden="true" />
                ) : (
                  <Eye size={16} strokeWidth={1.5} aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="confirm-password" className="sr-only">
              Confirm password
            </label>
            <div className="relative">
              <input
                id="confirm-password"
                type={showConfirmPassword ? "text" : "password"}
                autoComplete="new-password"
                required
                placeholder="Confirm password"
                value={confirm}
                onChange={(e) => {
                  setConfirm(e.target.value);
                  setError(null);
                }}
                className={`${inputClass} pr-11 font-mono tracking-wide`}
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((s) => !s)}
                aria-label={showConfirmPassword ? "Hide password" : "Show password"}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-neutral-400 hover:text-neutral-700 rounded-lg transition-colors duration-150"
              >
                {showConfirmPassword ? (
                  <EyeOff size={16} strokeWidth={1.5} aria-hidden="true" />
                ) : (
                  <Eye size={16} strokeWidth={1.5} aria-hidden="true" />
                )}
              </button>
            </div>
            {confirmMismatch && (
              <p className="text-xs text-danger flex items-center gap-1.5 mt-1.5 px-1">
                <AlertCircle size={13} strokeWidth={1.75} aria-hidden="true" />
                <span>Passwords do not match.</span>
              </p>
            )}
            {confirmMatches && (
              <p className="text-xs text-emerald-700 flex items-center gap-1.5 mt-1.5 px-1">
                <Check size={13} strokeWidth={2} aria-hidden="true" />
                <span>Passwords match.</span>
              </p>
            )}
          </div>

          {/* Live Password Requirements + Strength Meter */}
          <div className="bg-neutral-50 border border-neutral-200/80 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-neutral-700">
                Password requirements
              </span>
              <span className={`font-semibold ${STRENGTH_LABELS[strengthIdx].tone}`}>
                {newPassword ? STRENGTH_LABELS[strengthIdx].label : "—"}
              </span>
            </div>

            <div className="flex gap-1 h-1.5 w-full">
              {[0, 1, 2, 3, 4].map((i) => {
                const active = i < satisfiedCount;
                let color = "bg-neutral-200";
                if (active) {
                  if (satisfiedCount <= 1) color = "bg-danger";
                  else if (satisfiedCount === 2) color = "bg-warning";
                  else if (satisfiedCount === 3) color = "bg-primary-400";
                  else if (satisfiedCount === 4) color = "bg-primary-500";
                  else color = "bg-emerald-500";
                }
                return (
                  <div
                    key={i}
                    className={`h-full flex-1 rounded-full transition-colors duration-200 ${color}`}
                  />
                );
              })}
            </div>

            <ul className="space-y-2 text-xs pt-0.5">
              {ruleState.map((r) => (
                <li
                  key={r.key}
                  className={`flex items-center gap-2 transition-colors duration-150 ${
                    r.ok ? "text-emerald-700 font-medium" : "text-neutral-500"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-4 h-4 rounded-full flex items-center justify-center transition-[background-color,transform] duration-200 ${
                      r.ok
                        ? "bg-emerald-100 text-emerald-700 scale-100"
                        : "bg-white border border-neutral-200 text-neutral-400 scale-95"
                    }`}
                  >
                    <Check size={10} strokeWidth={2.5} />
                  </span>
                  <span>{r.label}</span>
                </li>
              ))}
              <li className="flex items-center gap-2 text-neutral-500">
                <span
                  aria-hidden="true"
                  className="w-4 h-4 rounded-full flex items-center justify-center bg-white border border-neutral-200 text-neutral-400"
                >
                  <Info size={10} strokeWidth={2.25} />
                </span>
                <span>Different from your previous password</span>
              </li>
            </ul>
          </div>

          <button
            type="submit"
            disabled={loading || satisfiedCount < RULES.length || !confirmMatches}
            className="w-full h-11 bg-neutral-900 hover:bg-neutral-800 active:scale-[0.99] text-white rounded-xl text-sm font-medium transition-[background-color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 flex items-center justify-center gap-2"
          >
            {loading ? (
              <>
                <Spinner variant="heartbeat" size="sm" />
                <span>Resetting…</span>
              </>
            ) : (
              <span>Reset password</span>
            )}
          </button>
        </form>
      )}

      {/* ── Step 4: Done ────────────────────────────────────────── */}
      {step === "done" && (
        <div className="space-y-5 text-center">
          <div className="mx-auto w-12 h-12 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
            <Check size={22} strokeWidth={2} aria-hidden="true" />
          </div>
          <button
            type="button"
            onClick={() => navigate("/login", { replace: true })}
            className="w-full h-11 bg-neutral-900 hover:bg-neutral-800 active:scale-[0.99] text-white rounded-xl text-sm font-medium transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] inline-flex items-center justify-center"
          >
            Go to sign in
          </button>
        </div>
      )}

      <div className="mt-8 text-center text-xs text-neutral-500">
        <p>Need help recovering your account?</p>
        <a
          href={`mailto:${SUPPORT_EMAIL}`}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-emerald-700 hover:text-emerald-800 hover:underline mt-0.5 inline-block"
        >
          {SUPPORT_EMAIL}
        </a>
      </div>
    </AuthSplitLayout>
  );
};

export default ForgotPassword;
