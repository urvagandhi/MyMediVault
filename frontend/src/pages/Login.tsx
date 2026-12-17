/**
 * Login Page — full-page split-screen clinical sign-in.
 * Supports login via email or phone number (single field auto-detection via icon).
 * Two-step auth: password -> AUTH_CODE (or PASSWORD_CHANGE for first login).
 */

import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertCircle, Eye, EyeOff, Mail, Phone, User, X } from "lucide-react";
import {
  AuthPanelMessage,
  AuthSplitLayout,
  pickAuthPanelMessage,
} from "../components/AuthSplitLayout";
import Spinner from "../components/Spinner";
import { useAuth } from "../hooks/useAuth";
import { useDocumentTitle } from "../hooks/useDocumentTitle";

// Change this to your organisation's IT support address.
const SUPPORT_EMAIL = "urvagandhi24@gmail.com";

const LOGIN_PANEL_MESSAGES: readonly AuthPanelMessage[] = [
  {
    headline: "Digital medical records, built for hospital teams",
    description:
      "Organize patient folders, manage multi-device access, and keep clinical records available across web and mobile.",
  },
  {
    headline: "Structured patient folders, ready when care teams need them",
    description:
      "Search hospital records by patient, review folder history, and coordinate care from desktop or Android.",
  },
  {
    headline: "Controlled access across every hospital device",
    description:
      "Manage concurrent mobile sessions, enforce password policies, and keep clinical data restricted to authorized staff.",
  },
  {
    headline: "Fast clinical lookup without paper bottlenecks",
    description:
      "Store, browse, and retrieve patient records in seconds across your hospital's connected workstations.",
  },
  {
    headline: "Protected sign-in for sensitive medical records",
    description:
      "Every web and mobile session is verified with your hospital credentials and 6-digit Auth Code.",
  },
];

/** Detect input type for client-side validation & field icon */
const detectIdentifierType = (value: string): "email" | "phone" | "unknown" => {
  if (value.includes("@")) return "email";
  const cleaned = value.replace(/[\s\-()]/g, "");
  if (/^\+?\d{7,15}$/.test(cleaned)) return "phone";
  return "unknown";
};

const getIdentifierError = (value: string): string | null => {
  if (!value.trim()) return "Email or phone number is required";
  const type = detectIdentifierType(value);
  if (type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
    return "Invalid email format";
  if (type === "phone") {
    const cleaned = value.replace(/[\s\-()]/g, "");
    if (!/^\+?[1-9]\d{6,14}$/.test(cleaned)) return "Invalid phone number";
  }
  if (type === "unknown")
    return "Please enter a valid email or phone number";
  return null;
};

export const Login: React.FC = () => {
  const navigate = useNavigate();
  const { login, state } = useAuth();

  useDocumentTitle("Login — MyMediVault");

  const [formData, setFormData] = useState({ identifier: "", password: "" });
  const [errors, setErrors] = useState({ identifier: "", password: "" });
  const [submitted, setSubmitted] = useState(false);
  const [displayError, setDisplayError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    if (state.error) setDisplayError(state.error);
  }, [state.error]);

  // Redirect if already authenticated
  useEffect(() => {
    if (state.isAuthenticated) navigate("/dashboard");
  }, [state.isAuthenticated, navigate]);

  const validateForm = (): boolean => {
    const identifierErr = getIdentifierError(formData.identifier);
    const passwordErr = !formData.password
      ? "Password is required"
      : formData.password.length < 8
        ? "Password must be at least 8 characters"
        : "";

    const newErrors = {
      identifier: identifierErr || "",
      password: passwordErr,
    };
    setErrors(newErrors);
    return !newErrors.identifier && !newErrors.password;
  };

  const handleChange = (field: keyof typeof formData, value: string) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    setDisplayError(null);
    if (submitted) {
      if (field === "identifier") {
        setErrors((prev) => ({
          ...prev,
          identifier: getIdentifierError(value) || "",
        }));
      } else if (field === "password") {
        setErrors((prev) => ({
          ...prev,
          password: !value ? "Password is required" : "",
        }));
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    setDisplayError(null);
    if (!validateForm()) return;

    try {
      const next = await login(formData.identifier.trim(), formData.password);
      if (next === "PASSWORD_CHANGE") navigate("/change-password");
      else navigate("/verify-auth-code"); // next === "AUTH_CODE"
    } catch (error: unknown) {
      const err = error as Error & {
        response?: { status?: number; data?: { lockUntil?: string } };
      };
      if (err.response?.status === 423 && err.response.data?.lockUntil) {
        const lockUntil = new Date(err.response.data.lockUntil);
        setDisplayError(
          `Account locked until ${lockUntil.toLocaleTimeString()}. Please try again later.`,
        );
      } else {
        setDisplayError(err.message || "Login failed");
      }
    }
  };

  const identifierType = useMemo(
    () => (formData.identifier ? detectIdentifierType(formData.identifier) : null),
    [formData.identifier],
  );

  const panelMessage = useMemo(
    () => pickAuthPanelMessage("mmv_login_panel_idx", LOGIN_PANEL_MESSAGES),
    [],
  );

  // Prevent flash of login screen while checking auth
  if (state.loading || state.isAuthenticated) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <Spinner variant="heartbeat" size="lg" className="text-neutral-900" />
      </div>
    );
  }

  return (
    <AuthSplitLayout
      panelHeadline={panelMessage.headline}
      panelDescription={panelMessage.description}
    >
      <div className="text-center mb-7">
        <h1 className="font-heading text-2xl sm:text-[28px] font-semibold tracking-tight text-neutral-900">
          Sign in
        </h1>
        <p className="text-xs sm:text-sm text-neutral-500 mt-2 leading-relaxed">
          Enter your hospital email or phone number and password to access your
          account.
        </p>
      </div>

      {displayError && (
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
          <span className="flex-1 leading-relaxed">{displayError}</span>
          <button
            type="button"
            onClick={() => setDisplayError(null)}
            aria-label="Dismiss error"
            className="text-danger/70 hover:text-danger transition-colors shrink-0"
          >
            <X size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
        <div>
          <label htmlFor="identifier" className="sr-only">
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
              id="identifier"
              name="identifier"
              type="text"
              inputMode="email"
              autoComplete="username"
              autoFocus
              required
              placeholder="Email or phone number"
              value={formData.identifier}
              onChange={(e) => handleChange("identifier", e.target.value)}
              aria-invalid={!!errors.identifier}
              aria-describedby={errors.identifier ? "identifier-error" : undefined}
              className={`w-full h-11 pl-10 pr-4 rounded-xl text-sm text-neutral-900 placeholder:text-neutral-400 border transition-[background-color,border-color,box-shadow] duration-150 focus:outline-none focus:bg-white focus:ring-2 ${
                errors.identifier
                  ? "bg-danger/5 border-danger focus:border-danger focus:ring-danger/15"
                  : "bg-neutral-100/80 border-transparent focus:border-neutral-300 focus:ring-neutral-900/10"
              }`}
            />
          </div>
          {errors.identifier && (
            <p id="identifier-error" className="text-xs text-danger mt-1.5 px-1">
              {errors.identifier}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="password" className="sr-only">
            Password
          </label>
          <div className="relative">
            <input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              required
              placeholder="Password"
              value={formData.password}
              onChange={(e) => handleChange("password", e.target.value)}
              aria-invalid={!!errors.password}
              aria-describedby={errors.password ? "password-error" : undefined}
              className={`w-full h-11 pl-4 pr-11 rounded-xl text-sm text-neutral-900 placeholder:text-neutral-400 border transition-[background-color,border-color,box-shadow] duration-150 focus:outline-none focus:bg-white focus:ring-2 ${
                errors.password
                  ? "bg-danger/5 border-danger focus:border-danger focus:ring-danger/15"
                  : "bg-neutral-100/80 border-transparent focus:border-neutral-300 focus:ring-neutral-900/10"
              }`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((s) => !s)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-neutral-400 hover:text-neutral-700 rounded-lg transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900/20"
            >
              {showPassword ? (
                <EyeOff size={16} strokeWidth={1.5} aria-hidden="true" />
              ) : (
                <Eye size={16} strokeWidth={1.5} aria-hidden="true" />
              )}
            </button>
          </div>
          {errors.password && (
            <p id="password-error" className="text-xs text-danger mt-1.5 px-1">
              {errors.password}
            </p>
          )}
        </div>

        <div className="flex items-center justify-start pt-0.5">
          <button
            type="button"
            onClick={() => navigate("/forgot-password")}
            className="text-xs font-medium text-emerald-700 hover:text-emerald-800 hover:underline transition-colors duration-150 focus:outline-none focus-visible:underline"
          >
            Forgot password?
          </button>
        </div>

        <button
          type="submit"
          disabled={state.loading}
          className="w-full h-11 mt-2 bg-neutral-900 hover:bg-neutral-800 active:scale-[0.99] text-white rounded-xl text-sm font-medium transition-[background-color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] disabled:opacity-60 disabled:cursor-not-allowed disabled:active:scale-100 flex items-center justify-center gap-2"
        >
          {state.loading ? (
            <>
              <Spinner variant="heartbeat" size="sm" />
              <span>Signing in…</span>
            </>
          ) : (
            <span>Continue</span>
          )}
        </button>
      </form>

      <div className="mt-8 text-center text-xs text-neutral-500">
        <p>Need help signing in?</p>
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

export default Login;
