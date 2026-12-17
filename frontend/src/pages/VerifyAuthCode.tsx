/**
 * Verify Auth Code page (step 2 of login)
 *
 * Reached after POST /login returns requireAuthCode=true. The user enters
 * their hospital's 6-digit authCode; we POST /login/verify-auth-code and,
 * on success, they land on the dashboard.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertCircle, ArrowLeft, ShieldCheck, X } from "lucide-react";
import forgotBg1 from "../assets/auth/forgot-bg-1.jpg";
import forgotBg2 from "../assets/auth/forgot-bg-2.jpg";
import forgotBg3 from "../assets/auth/forgot-bg-3.jpg";
import {
  AuthPanelMessage,
  AuthSplitLayout,
  pickAuthPanelImage,
  pickAuthPanelMessage,
} from "../components/AuthSplitLayout";
import Spinner from "../components/Spinner";
import { useAuth } from "../hooks/useAuth";
import { useDocumentTitle } from "../hooks/useDocumentTitle";

const OTP_LENGTH = 6;
const SUPPORT_EMAIL = "urvagandhi24@gmail.com";

const AUTH_CODE_IMAGES = [forgotBg1, forgotBg2, forgotBg3] as const;

const AUTH_CODE_PANEL_MESSAGES: readonly AuthPanelMessage[] = [
  {
    headline: "Two-step verification for every clinical session",
    description:
      "Your hospital's 6-digit Auth Code confirms authorized access before opening patient folders and records.",
  },
  {
    headline: "Protecting patient records beyond passwords",
    description:
      "Every web and mobile sign-in requires your hospital's 6-digit Auth Code to prevent unauthorized access.",
  },
  {
    headline: "Verified access for authorized hospital staff",
    description:
      "Enter the 6-digit Auth Code from your welcome email to complete sign-in and open your clinical workspace.",
  },
];

export const VerifyAuthCode: React.FC = () => {
  const navigate = useNavigate();
  const { verifyAuthCode } = useAuth();

  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [isVerifying, setIsVerifying] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  useDocumentTitle("Enter Auth Code — MyMediVault");

  // Redirect if no tempToken — user arrived without completing step 1
  useEffect(() => {
    if (!sessionStorage.getItem("tempToken")) {
      navigate("/login", { replace: true });
    }
  }, [navigate]);

  // Auto-focus first cell on mount
  useEffect(() => {
    inputRefs.current[0]?.focus();
  }, []);

  // Auto-verify when 6 digits are entered
  useEffect(() => {
    if (code.length === OTP_LENGTH && !isVerifying) {
      void submit(code);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  const submit = async (val: string) => {
    if (val.length !== OTP_LENGTH) {
      setError("Please enter your 6-digit Auth Code");
      return;
    }
    setIsVerifying(true);
    setError("");
    try {
      await verifyAuthCode(val);
      navigate("/dashboard", { replace: true });
    } catch (err: any) {
      setError(err?.message || "Invalid auth code. Please try again.");
      setCode("");
      setActiveIndex(0);
      inputRefs.current[0]?.focus();
    } finally {
      setIsVerifying(false);
    }
  };

  const handleUseDifferentAccount = () => {
    sessionStorage.removeItem("tempToken");
    navigate("/login", { replace: true });
  };

  const panelMessage = useMemo(
    () =>
      pickAuthPanelMessage(
        "mmv_auth_code_panel_idx",
        AUTH_CODE_PANEL_MESSAGES,
      ),
    [],
  );

  const panelIllustration = useMemo(
    () => pickAuthPanelImage("mmv_auth_code_img_idx", AUTH_CODE_IMAGES),
    [],
  );

  // --- OTP cell handlers ---
  const handleCellChange = (
    index: number,
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const digit = e.target.value.replace(/\D/g, "");
    if (digit.length > 1) {
      const next = (code + digit).slice(0, OTP_LENGTH);
      setCode(next);
      const focusIdx = Math.min(next.length, OTP_LENGTH - 1);
      setActiveIndex(focusIdx);
      inputRefs.current[focusIdx]?.focus();
    } else {
      const next = code.slice(0, index) + digit + code.slice(index + 1);
      setCode(next);
      if (digit && index < OTP_LENGTH - 1) {
        setActiveIndex(index + 1);
        inputRefs.current[index + 1]?.focus();
      }
    }
  };

  const handleCellKeyDown = (
    index: number,
    e: React.KeyboardEvent<HTMLInputElement>,
  ) => {
    if (e.key === "Backspace") {
      e.preventDefault();
      const next = code.slice(0, index) + code.slice(index + 1);
      setCode(next);
      if (index > 0) {
        setActiveIndex(index - 1);
        inputRefs.current[index - 1]?.focus();
      }
    } else if (e.key === "ArrowLeft" && index > 0) {
      setActiveIndex(index - 1);
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === "ArrowRight" && index < OTP_LENGTH - 1) {
      setActiveIndex(index + 1);
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleCellPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData
      .getData("text/plain")
      .replace(/\D/g, "")
      .slice(0, OTP_LENGTH);
    setCode(pasted);
    const focusIdx = Math.min(pasted.length, OTP_LENGTH - 1);
    setActiveIndex(focusIdx);
    inputRefs.current[focusIdx]?.focus();
  };

  return (
    <AuthSplitLayout
      panelHeadline={panelMessage.headline}
      panelDescription={panelMessage.description}
      panelIllustration={panelIllustration}
      onLogoClick={handleUseDifferentAccount}
    >
      <div className="text-center mb-7">
        <div className="mx-auto w-11 h-11 rounded-full bg-emerald-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center mb-4">
          <ShieldCheck size={20} strokeWidth={1.75} aria-hidden="true" />
        </div>
        <h1 className="font-heading text-2xl sm:text-[28px] font-semibold tracking-tight text-neutral-900">
          Enter Auth Code
        </h1>
        <p className="text-xs sm:text-sm text-neutral-500 mt-2 leading-relaxed">
          Enter the 6-digit Auth Code from your welcome email to finish signing
          in.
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
            onClick={() => setError("")}
            aria-label="Dismiss error"
            className="text-danger/70 hover:text-danger transition-colors shrink-0"
          >
            <X size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* OTP input cells */}
      <div
        className="grid grid-cols-6 gap-2 sm:gap-2.5 mb-6 w-full"
        dir="ltr"
      >
        {Array.from({ length: OTP_LENGTH }).map((_, index) => {
          const filled = !!code[index];
          const isActive = index === activeIndex;
          return (
            <input
              key={index}
              ref={(el) => {
                inputRefs.current[index] = el;
              }}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={1}
              value={code[index] || ""}
              disabled={isVerifying}
              aria-label={`Digit ${index + 1}`}
              onChange={(e) => handleCellChange(index, e)}
              onKeyDown={(e) => handleCellKeyDown(index, e)}
              onFocus={() => setActiveIndex(index)}
              onPaste={handleCellPaste}
              className={`w-full h-12 sm:h-14 rounded-xl text-center text-xl sm:text-2xl font-mono tabular-nums font-semibold border transition-[background-color,border-color,box-shadow] duration-150 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed ${
                filled || isActive
                  ? "bg-white border-neutral-900 text-neutral-900 ring-2 ring-neutral-900/10"
                  : "bg-neutral-100/80 border-transparent text-neutral-900 hover:border-neutral-300"
              }`}
            />
          );
        })}
      </div>

      {/* Primary CTA */}
      <button
        type="button"
        onClick={() => void submit(code)}
        disabled={isVerifying || code.length !== OTP_LENGTH}
        className="w-full h-11 bg-neutral-900 hover:bg-neutral-800 active:scale-[0.99] text-white rounded-xl text-sm font-medium transition-[background-color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 flex items-center justify-center gap-2"
      >
        {isVerifying ? (
          <>
            <Spinner variant="heartbeat" size="sm" />
            <span>Verifying…</span>
          </>
        ) : (
          <span>Verify access</span>
        )}
      </button>

      <div className="mt-4 text-center">
        <button
          type="button"
          onClick={handleUseDifferentAccount}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-500 hover:text-neutral-900 transition-colors duration-150"
        >
          <ArrowLeft size={14} strokeWidth={1.5} aria-hidden="true" />
          <span>Use a different account</span>
        </button>
      </div>

      <div className="mt-8 text-center text-xs text-neutral-500">
        <p>Need help with your Auth Code?</p>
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

export default VerifyAuthCode;
