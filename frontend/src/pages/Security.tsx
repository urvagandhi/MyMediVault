/**
 * Security & Sessions — unified workspace combining:
 *   1. Active Sessions & Hospital Auth Code (/sessions, /security)
 *   2. Change Password (/password)
 *
 * All behaviors preserved:
 *   • Reveal-to-view + 1-click copy permanent 6-digit Auth Code
 *   • GET /auth/sessions, revoke single session, revoke all other sessions
 *   • Change password with live policy checklist + 5-segment strength bar
 */

import React, { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  AlertCircle,
  Check,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Globe,
  Info,
  KeyRound,
  Laptop,
  Lock,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Tablet,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { FORGOT_BG_ASSETS } from "../assets/auth/manifest";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ErrorMessage } from "../components/ErrorMessage";
import { OptimizedImage } from "../components/OptimizedImage";
import PageLoader from "../components/PageLoader";
import Spinner from "../components/Spinner";
import { useAuth } from "../hooks/useAuth";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import authService from "../services/authService";

type SecurityTab = "sessions" | "password";

// ── Session types & helpers ─────────────────────────────────────────────────

interface SessionLocation {
  city?: string | null;
  region?: string | null;
  country?: string | null;
  countryCode?: string | null;
  isPrivate?: boolean;
  displayName?: string | null;
}

interface SessionItem {
  id?: string;
  _id?: string;
  sessionKey?: string;
  platform?: string;
  isMobile?: boolean;
  userAgent?: string;
  ipAddress?: string;
  lastSeenIp?: string;
  lastSeenAt?: string;
  createdAt?: string;
  isCurrent?: boolean;
  location?: SessionLocation | null;
  revokedAt?: string | null;
  revokedReason?: string | null;
  authCodeVerifiedAt?: string | null;
  requiresAuthCodeReverify?: boolean;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function isLockedAuthCode(s: SessionItem): boolean {
  if (s.requiresAuthCodeReverify === true) return true;
  if (!s.isMobile || !s.authCodeVerifiedAt) return false;
  const verified = new Date(s.authCodeVerifiedAt).getTime();
  if (Number.isNaN(verified)) return false;
  return Date.now() - verified > SEVEN_DAYS_MS;
}

function locationLabel(loc?: SessionLocation | null): string | null {
  if (!loc) return null;
  if (loc.isPrivate) return "Local network";
  return loc.displayName || null;
}

function humanizeUA(ua?: string): string {
  if (!ua) return "Unknown device";
  const ours = ua.match(
    /HospitalHMS-Android\/[\w.+-]+\s*\(Android\s*([\w.]+);\s*([^)]+)\)/i,
  );
  if (ours) return `${ours[2].trim()} (Android ${ours[1]})`;
  let browser = "";
  if (/Edg\//.test(ua)) browser = "Edge";
  else if (/OPR\//.test(ua)) browser = "Opera";
  else if (/Chrome\//.test(ua)) browser = "Chrome";
  else if (/Firefox\//.test(ua)) browser = "Firefox";
  else if (/Safari\//.test(ua)) browser = "Safari";
  let os = "";
  if (/Windows NT/.test(ua)) os = "Windows";
  else if (/Mac OS X/.test(ua)) os = "macOS";
  else if (/Android/.test(ua)) os = "Android";
  else if (/Linux/.test(ua)) os = "Linux";
  if (browser && os) return `${browser} on ${os}`;
  return browser || os || ua.slice(0, 60);
}

type DeviceKind = "phone" | "tablet" | "laptop";

function deviceKind(s: SessionItem): DeviceKind {
  const ua = s.userAgent || "";
  if (/iPad|Tablet/i.test(ua)) return "tablet";
  if (s.isMobile || /HospitalHMS-Android|iPhone|Android/i.test(ua))
    return "phone";
  return "laptop";
}

const DeviceIcon: React.FC<{ kind: DeviceKind }> = ({ kind }) => {
  if (kind === "phone") return <Smartphone size={18} strokeWidth={1.75} aria-hidden="true" />;
  if (kind === "tablet") return <Tablet size={18} strokeWidth={1.75} aria-hidden="true" />;
  return <Laptop size={18} strokeWidth={1.75} aria-hidden="true" />;
};

function relativeTime(iso?: string): string {
  if (!iso) return "—";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return iso;
  const diffMs = Date.now() - then;
  if (diffMs < 60_000) return "Active now";
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d ago`;
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return iso;
  }
}

const getSessionId = (s: SessionItem) => (s.id || s._id || "").trim();

// ── Password policy & field ─────────────────────────────────────────────────

interface Rule {
  key: string;
  label: string;
  test: (pw: string) => boolean;
}

const RULES: Rule[] = [
  { key: "length", label: "At least 8 characters", test: (p) => p.length >= 8 },
  { key: "upper", label: "One uppercase letter", test: (p) => /[A-Z]/.test(p) },
  { key: "lower", label: "One lowercase letter", test: (p) => /[a-z]/.test(p) },
  { key: "number", label: "One number", test: (p) => /[0-9]/.test(p) },
  { key: "special", label: "One special character", test: (p) => /[\W_]/.test(p) },
];

const firstUnmet = (pw: string): string | null => {
  for (const r of RULES) {
    if (!r.test(pw)) {
      switch (r.key) {
        case "length":
          return "Password must be at least 8 characters";
        case "upper":
          return "Password must contain an uppercase letter";
        case "lower":
          return "Password must contain a lowercase letter";
        case "number":
          return "Password must contain a number";
        case "special":
          return "Password must contain a special character";
      }
    }
  }
  return null;
};

const STRENGTH_LABELS = [
  { label: "Too weak", tone: "text-danger" },
  { label: "Weak", tone: "text-danger" },
  { label: "Fair", tone: "text-warning" },
  { label: "Good", tone: "text-primary-700" },
  { label: "Strong", tone: "text-emerald-700" },
  { label: "Very strong", tone: "text-emerald-700" },
];

const PasswordField: React.FC<{
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  mono?: boolean;
}> = ({ id, label, value, onChange, placeholder, autoFocus, mono }) => {
  const [show, setShow] = useState(false);
  return (
    <div>
      <label
        htmlFor={id}
        className="block text-xs font-medium text-neutral-700 mb-1.5"
      >
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={show ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoFocus={autoFocus}
          autoComplete={id === "current" ? "current-password" : "new-password"}
          className={`w-full h-10 bg-surface-white border border-neutral-200 rounded-xl px-3.5 pr-10 text-sm text-neutral-900 placeholder:text-neutral-400 transition-[border-color,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100 ${
            mono ? "font-mono tracking-wide" : ""
          }`}
        />
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          aria-label={show ? "Hide password" : "Show password"}
          tabIndex={-1}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-neutral-400 hover:text-primary-600 rounded-md transition-colors duration-150"
        >
          {show ? (
            <EyeOff size={16} strokeWidth={1.5} aria-hidden="true" />
          ) : (
            <Eye size={16} strokeWidth={1.5} aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  );
};

// ── Page ────────────────────────────────────────────────────────────────────

interface SecurityProps {
  defaultTab?: SecurityTab;
}

const Security: React.FC<SecurityProps> = ({ defaultTab = "sessions" }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { state } = useAuth();

  const activeTab: SecurityTab =
    location.pathname === "/password" ? "password" : defaultTab === "password" && location.pathname !== "/sessions" ? "password" : "sessions";

  useDocumentTitle(
    activeTab === "password"
      ? "Change Password — MyMediVault"
      : "Security & Sessions — MyMediVault",
  );

  // Sessions state
  const [codeRevealed, setCodeRevealed] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [bulkRevoking, setBulkRevoking] = useState(false);
  const [confirmBulkOpen, setConfirmBulkOpen] = useState(false);

  // Password state
  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState<string | null>(null);
  const [pwLoading, setPwLoading] = useState(false);

  useEffect(() => {
    if (!state.isAuthenticated && !state.loading) navigate("/login");
  }, [state.isAuthenticated, state.loading, navigate]);

  const loadSessions = async () => {
    setSessionsError(null);
    try {
      const response = await authService.listSessions();
      const live = (response.data || []).filter((s: SessionItem) => !s.revokedAt);
      setSessions(live);
    } catch (err: any) {
      setSessionsError(err?.message || "Failed to load sessions");
    } finally {
      setSessionsLoading(false);
    }
  };

  useEffect(() => {
    if (state.isAuthenticated) {
      setSessionsLoading(true);
      void loadSessions();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.isAuthenticated]);

  const hospital = state.hospital;
  const authCode = (hospital?.authCode || "").toString();
  const codeDigits: string[] = useMemo(
    () =>
      Array.from({ length: 6 }).map((_, i) =>
        codeRevealed ? authCode[i] || "" : "",
      ),
    [codeRevealed, authCode],
  );

  const handleCopyAuthCode = async () => {
    if (!authCode) return;
    try {
      await navigator.clipboard.writeText(authCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Clipboard unavailable; ignore silently
    }
  };

  const revokeOne = async (id: string) => {
    if (!id) return setSessionsError("Session ID missing. Please refresh and try again.");
    setRevoking(id);
    try {
      await authService.revokeSession(id);
      setSessions((list) => list.filter((s) => getSessionId(s) !== id));
    } catch (err: any) {
      setSessionsError(err?.message || "Failed to revoke session");
    } finally {
      setRevoking(null);
    }
  };

  const revokeAll = async () => {
    setBulkRevoking(true);
    try {
      await authService.revokeAllOtherSessions();
      setConfirmBulkOpen(false);
      await loadSessions();
    } catch (err: any) {
      setSessionsError(err?.message || "Failed to revoke other sessions");
      setConfirmBulkOpen(false);
    } finally {
      setBulkRevoking(false);
    }
  };

  const otherRevocable = sessions.filter(
    (s) => !s.isCurrent && !!getSessionId(s),
  );

  // Password derived state
  const ruleState = useMemo(
    () => RULES.map((r) => ({ ...r, ok: newPw ? r.test(newPw) : false })),
    [newPw],
  );
  const satisfiedCount = ruleState.filter((r) => r.ok).length;
  const sameAsCurrent =
    currentPw.length > 0 && newPw.length > 0 && newPw === currentPw;
  const confirmMatches = confirmPw.length > 0 && newPw === confirmPw;
  const confirmMismatch = confirmPw.length > 0 && newPw !== confirmPw;
  const strengthIdx = Math.min(satisfiedCount, STRENGTH_LABELS.length - 1);

  const submitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPwSuccess(null);
    if (!currentPw) return setPwError("Current password is required");
    const pwErr = firstUnmet(newPw);
    if (pwErr) return setPwError(pwErr);
    if (newPw === currentPw)
      return setPwError("New password must be different from your current one");
    if (newPw !== confirmPw) return setPwError("Passwords do not match");

    setPwLoading(true);
    try {
      const response = await authService.changePasswordSettings(
        currentPw,
        newPw,
      );
      setPwSuccess(response.message || "Password changed successfully");
      setCurrentPw("");
      setNewPw("");
      setConfirmPw("");
      void loadSessions();
    } catch (err: any) {
      setPwError(err?.message || "Password change failed");
    } finally {
      setPwLoading(false);
    }
  };

  const resetPasswordForm = () => {
    setCurrentPw("");
    setNewPw("");
    setConfirmPw("");
    setPwError(null);
    setPwSuccess(null);
  };

  if (sessionsLoading && activeTab === "sessions") {
    return <PageLoader label="Loading security workspace…" />;
  }

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-surface-bg">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {/* Header + Segmented Tab Bar */}
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5">
          <div>
            <h1 className="font-heading text-2xl font-semibold tracking-tight text-neutral-900">
              Security &amp; Sessions
            </h1>
            <p className="text-xs text-neutral-500 mt-0.5">
              Manage your hospital Auth Code, active device sessions, and account password.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Security sections"
            className="inline-grid grid-cols-2 gap-1 p-1 bg-primary-50/70 rounded-xl border border-primary-100 self-start sm:self-auto"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "sessions"}
              onClick={() => navigate("/sessions")}
              className={`h-8 px-4 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-[background-color,color,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                activeTab === "sessions"
                  ? "bg-surface-white text-primary-700 shadow-card"
                  : "text-neutral-600 hover:text-primary-700"
              }`}
            >
              <Smartphone size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>Sessions &amp; Auth Code</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "password"}
              onClick={() => navigate("/password")}
              className={`h-8 px-4 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-[background-color,color,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                activeTab === "password"
                  ? "bg-surface-white text-primary-700 shadow-card"
                  : "text-neutral-600 hover:text-primary-700"
              }`}
            >
              <Lock size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>Change Password</span>
            </button>
          </div>
        </header>

        {/* ── TAB 1: SESSIONS & AUTH CODE ─────────────────────────────────── */}
        {activeTab === "sessions" && (
          <div className="space-y-5 animate-fade-in motion-reduce:animate-none">
            {sessionsError && (
              <ErrorMessage
                message={sessionsError}
                type="error"
                onClose={() => setSessionsError(null)}
              />
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left: Auth Code + Illustration */}
              <section className="lg:col-span-4 bg-surface-white rounded-2xl shadow-card border border-neutral-200 overflow-hidden">
                <div className="bg-surface-bg/60 border-b border-neutral-100 px-6 pt-5 pb-4 flex items-center justify-center">
                  <OptimizedImage
                    asset={FORGOT_BG_ASSETS[2]}
                    alt="Two-step security verification"
                    sizes="160px"
                    priority
                    className="w-40 h-28 rounded-lg"
                    imgClassName="w-full h-full object-contain mix-blend-multiply"
                  />
                </div>

                <div className="p-6">
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-sm font-semibold text-neutral-900 flex items-center gap-2">
                      <KeyRound
                        size={16}
                        strokeWidth={1.75}
                        className="text-primary-600 shrink-0"
                        aria-hidden="true"
                      />
                      <span>Auth Code</span>
                    </h2>
                    <div className="flex items-center gap-1.5">
                      {authCode && (
                        <button
                          type="button"
                          onClick={handleCopyAuthCode}
                          title="Copy Auth Code"
                          aria-label="Copy Auth Code"
                          className="h-8 px-2.5 rounded-lg bg-surface-bg hover:bg-primary-50 text-neutral-600 hover:text-primary-700 border border-neutral-200 text-xs font-medium inline-flex items-center gap-1 transition-colors duration-150"
                        >
                          {copiedCode ? (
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
                      )}
                      <button
                        type="button"
                        onClick={() => setCodeRevealed((v) => !v)}
                        title={codeRevealed ? "Hide code" : "Reveal code"}
                        aria-label={codeRevealed ? "Hide code" : "Reveal code"}
                        className="w-8 h-8 rounded-lg bg-surface-bg hover:bg-primary-50 text-neutral-600 hover:text-primary-700 border border-neutral-200 transition-colors duration-150 flex items-center justify-center"
                      >
                        {codeRevealed ? (
                          <EyeOff size={15} strokeWidth={1.75} aria-hidden="true" />
                        ) : (
                          <Eye size={15} strokeWidth={1.75} aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  <p className="text-xs text-neutral-500 mb-4 leading-relaxed">
                    Your permanent clinical access code — required on every login.
                  </p>

                  <div className="grid grid-cols-6 gap-2 mb-4">
                    {codeDigits.map((ch, i) => (
                      <div
                        key={i}
                        className={`aspect-[3/4] rounded-xl flex items-center justify-center text-xl font-mono tabular-nums font-semibold border transition-[border-color,background-color] duration-150 ${
                          ch
                            ? "bg-primary-50/50 border-primary-500 text-primary-700"
                            : "bg-surface-bg/60 border-neutral-200 text-neutral-400"
                        }`}
                      >
                        {ch || "•"}
                      </div>
                    ))}
                  </div>

                  <div className="flex items-start gap-2 text-xs text-neutral-500 bg-surface-bg/70 border border-neutral-200/80 rounded-xl px-3 py-2.5">
                    <Info
                      size={14}
                      strokeWidth={1.75}
                      className="text-primary-600 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span className="leading-relaxed">
                      This code is{" "}
                      <span className="font-semibold text-neutral-700">
                        permanent
                      </span>{" "}
                      and does not rotate. Contact your administrator if lost.
                    </span>
                  </div>
                </div>
              </section>

              {/* Right: Active Sessions */}
              <section className="lg:col-span-8 bg-surface-white rounded-2xl shadow-card border border-neutral-200 overflow-hidden">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-6 py-4 border-b border-neutral-100">
                  <div>
                    <h2 className="text-sm font-semibold text-neutral-900">
                      Active Sessions
                    </h2>
                    <p className="text-xs text-neutral-500 mt-0.5">
                      Devices currently signed in to your hospital account.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSessionsLoading(true);
                        void loadSessions();
                      }}
                      className="h-8 px-3 rounded-full bg-surface-white text-neutral-700 border border-neutral-200 hover:bg-neutral-50 active:scale-[0.98] text-xs font-medium inline-flex items-center gap-1.5 transition-[background-color,transform] duration-150"
                    >
                      <RefreshCw size={13} strokeWidth={1.75} aria-hidden="true" />
                      <span>Refresh</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmBulkOpen(true)}
                      disabled={bulkRevoking || otherRevocable.length === 0}
                      className="h-8 px-3 rounded-full bg-danger/10 text-danger border border-danger/20 hover:bg-danger/15 active:scale-[0.98] text-xs font-medium inline-flex items-center gap-1.5 transition-[background-color,transform,opacity] duration-150 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <XCircle size={13} strokeWidth={1.75} aria-hidden="true" />
                      <span>Sign out all others</span>
                    </button>
                  </div>
                </div>

                {sessions.length === 0 ? (
                  <div className="py-14 text-center">
                    <div className="w-12 h-12 rounded-full bg-neutral-100 flex items-center justify-center mx-auto mb-3 text-neutral-400">
                      <Laptop size={22} strokeWidth={1.5} aria-hidden="true" />
                    </div>
                    <p className="text-xs text-neutral-500">
                      No active sessions.
                    </p>
                  </div>
                ) : (
                  <ul className="divide-y divide-neutral-100">
                    {sessions.map((s) => {
                      const id = getSessionId(s);
                      const kind = deviceKind(s);
                      const name = humanizeUA(s.userAgent);
                      const last = relativeTime(s.lastSeenAt || s.createdAt);
                      const isCurrent = !!s.isCurrent;
                      const needsAuthCode = isLockedAuthCode(s);
                      return (
                        <li
                          key={id || `${s.userAgent || "unknown"}-${s.createdAt || ""}`}
                          className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-4 px-6 hover:bg-neutral-50/50 transition-colors duration-150"
                        >
                          {isCurrent && (
                            <span
                              aria-hidden="true"
                              className="absolute left-0 top-2.5 bottom-2.5 w-1 bg-primary-600 rounded-r-full"
                            />
                          )}
                          <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                            <div
                              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                                isCurrent
                                  ? "bg-primary-50 text-primary-600 border-primary-100"
                                  : "bg-neutral-100 text-neutral-500 border-neutral-200/80"
                              }`}
                            >
                              <DeviceIcon kind={kind} />
                            </div>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2 mb-0.5">
                                <h3 className="text-sm font-medium text-neutral-900 truncate">
                                  {name}
                                </h3>
                                {isCurrent && (
                                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-[11px] font-medium">
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                                    Current session
                                  </span>
                                )}
                                {needsAuthCode && !isCurrent && (
                                  <span
                                    title="This device hasn't verified its Auth Code in the last 7 days."
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-medium"
                                  >
                                    <Lock size={11} strokeWidth={2} aria-hidden="true" />
                                    Needs Auth Code
                                  </span>
                                )}
                                {s.isMobile && !isCurrent && !needsAuthCode && (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-primary-50 text-primary-700 border border-primary-100 text-[11px] font-medium">
                                    Mobile
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-500">
                                {locationLabel(s.location) && (
                                  <span className="inline-flex items-center gap-1">
                                    <MapPin size={12} strokeWidth={1.75} aria-hidden="true" />
                                    {locationLabel(s.location)}
                                  </span>
                                )}
                                {(s.lastSeenIp || s.ipAddress) && (
                                  <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                                    <Globe size={12} strokeWidth={1.75} aria-hidden="true" />
                                    {s.lastSeenIp || s.ipAddress}
                                  </span>
                                )}
                                <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                                  <Clock size={12} strokeWidth={1.75} aria-hidden="true" />
                                  {last}
                                </span>
                              </div>
                            </div>
                          </div>
                          {!isCurrent && id && (
                            <button
                              type="button"
                              onClick={() => void revokeOne(id)}
                              disabled={revoking === id}
                              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-medium text-neutral-600 hover:text-danger hover:bg-danger/5 border border-neutral-200 hover:border-danger/25 active:scale-[0.98] transition-[background-color,color,border-color,transform] duration-150 disabled:opacity-50 disabled:cursor-not-allowed self-start sm:self-auto shrink-0"
                            >
                              {revoking === id ? (
                                <>
                                  <Spinner variant="heartbeat" size="xs" />
                                  <span>Revoking…</span>
                                </>
                              ) : (
                                <>
                                  <Trash2 size={13} strokeWidth={1.75} aria-hidden="true" />
                                  <span>Revoke</span>
                                </>
                              )}
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>
          </div>
        )}

        {/* ── TAB 2: CHANGE PASSWORD ──────────────────────────────────────── */}
        {activeTab === "password" && (
          <div className="space-y-5 animate-fade-in motion-reduce:animate-none">
            {pwError && (
              <ErrorMessage
                message={pwError}
                type="error"
                onClose={() => setPwError(null)}
              />
            )}
            {pwSuccess && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-xs text-emerald-900">
                <div className="flex items-center gap-2.5">
                  <Check size={16} strokeWidth={2} className="text-emerald-700 shrink-0" aria-hidden="true" />
                  <span className="font-medium">{pwSuccess}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setPwSuccess(null)}
                  aria-label="Dismiss"
                  className="text-emerald-700/70 hover:text-emerald-900 transition-colors shrink-0"
                >
                  <X size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left: Change Password Form */}
              <form
                onSubmit={submitPassword}
                className="lg:col-span-8 bg-surface-white rounded-2xl shadow-card border border-neutral-200 overflow-hidden"
              >
                <div className="p-6 space-y-5">
                  <div className="flex items-center gap-2">
                    <Lock
                      size={16}
                      strokeWidth={1.75}
                      className="text-primary-600 shrink-0"
                      aria-hidden="true"
                    />
                    <h2 className="text-sm font-semibold text-neutral-900">
                      Update Password
                    </h2>
                  </div>

                  <PasswordField
                    id="current"
                    label="Current Password"
                    value={currentPw}
                    onChange={setCurrentPw}
                    placeholder="Enter current password"
                    autoFocus
                  />

                  <div className="border-t border-neutral-100" />

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <PasswordField
                        id="new"
                        label="New Password"
                        value={newPw}
                        onChange={setNewPw}
                        placeholder="Enter new password"
                        mono
                      />
                      {sameAsCurrent && (
                        <p className="text-xs text-danger flex items-center gap-1.5 mt-1.5">
                          <AlertCircle size={13} strokeWidth={1.75} aria-hidden="true" />
                          <span>New password must be different from your current password.</span>
                        </p>
                      )}
                    </div>
                    <div>
                      <PasswordField
                        id="confirm"
                        label="Confirm Password"
                        value={confirmPw}
                        onChange={setConfirmPw}
                        placeholder="Confirm new password"
                        mono
                      />
                      {confirmMismatch && (
                        <p className="text-xs text-danger flex items-center gap-1.5 mt-1.5">
                          <AlertCircle size={13} strokeWidth={1.75} aria-hidden="true" />
                          <span>Passwords do not match.</span>
                        </p>
                      )}
                      {confirmMatches && (
                        <p className="text-xs text-emerald-700 flex items-center gap-1.5 mt-1.5">
                          <Check size={13} strokeWidth={2} aria-hidden="true" />
                          <span>Passwords match.</span>
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-start gap-2.5 bg-primary-50/60 border border-primary-100 rounded-xl px-3.5 py-2.5 text-xs text-neutral-700">
                    <Info
                      size={15}
                      strokeWidth={1.75}
                      className="text-primary-600 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span className="leading-relaxed">
                      Updating your password automatically signs out every other
                      browser and Android session.
                    </span>
                  </div>
                </div>

                <div className="bg-neutral-50/70 px-6 py-4 flex items-center justify-end gap-2.5 border-t border-neutral-100">
                  <button
                    type="button"
                    onClick={resetPasswordForm}
                    disabled={pwLoading}
                    className="h-9 px-4 rounded-full text-xs font-medium text-neutral-700 bg-surface-white border border-neutral-200 hover:bg-neutral-50 active:scale-[0.98] transition-[background-color,transform] duration-150 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={
                      pwLoading ||
                      !currentPw ||
                      satisfiedCount < RULES.length ||
                      sameAsCurrent ||
                      !confirmMatches
                    }
                    className="h-9 px-5 inline-flex items-center gap-1.5 rounded-full text-xs font-medium text-white bg-primary-600 hover:bg-primary-700 active:scale-[0.98] transition-[background-color,transform,opacity] duration-150 disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    {pwLoading ? (
                      <>
                        <Spinner variant="heartbeat" size="sm" />
                        <span>Updating…</span>
                      </>
                    ) : (
                      <>
                        <ShieldCheck size={14} strokeWidth={1.75} aria-hidden="true" />
                        <span>Update Password</span>
                      </>
                    )}
                  </button>
                </div>
              </form>

              {/* Right: Illustration + Live Password Strength & Policy */}
              <aside className="lg:col-span-4 bg-surface-white rounded-2xl shadow-card border border-neutral-200 overflow-hidden">
                <div className="bg-surface-bg/60 border-b border-neutral-100 px-6 pt-5 pb-4 flex items-center justify-center">
                  <OptimizedImage
                    asset={FORGOT_BG_ASSETS[1]}
                    alt="Password security"
                    sizes="160px"
                    priority
                    className="w-40 h-28 rounded-lg"
                    imgClassName="w-full h-full object-contain mix-blend-multiply"
                  />
                </div>

                <div className="p-6">
                  <h3 className="text-sm font-semibold text-neutral-900 mb-4">
                    Password Requirements
                  </h3>

                  <div className="mb-5">
                    <div className="flex justify-between text-xs mb-2">
                      <span className="text-neutral-500">Strength</span>
                      <span
                        className={`font-semibold ${STRENGTH_LABELS[strengthIdx].tone}`}
                      >
                        {newPw ? STRENGTH_LABELS[strengthIdx].label : "—"}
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
                  </div>

                  <ul className="space-y-2.5 text-xs">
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
                              : "bg-neutral-100 text-neutral-400 scale-95"
                          }`}
                        >
                          <Check size={10} strokeWidth={2.5} />
                        </span>
                        <span>{r.label}</span>
                      </li>
                    ))}
                    <li
                      className={`flex items-center gap-2 transition-colors duration-150 ${
                        sameAsCurrent
                          ? "text-danger font-medium"
                          : newPw && currentPw
                            ? "text-emerald-700 font-medium"
                            : "text-neutral-500"
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`w-4 h-4 rounded-full flex items-center justify-center transition-[background-color,transform] duration-200 ${
                          sameAsCurrent
                            ? "bg-danger/10 text-danger scale-100"
                            : newPw && currentPw
                              ? "bg-emerald-100 text-emerald-700 scale-100"
                              : "bg-neutral-100 text-neutral-400 scale-95"
                        }`}
                      >
                        {sameAsCurrent ? (
                          <X size={10} strokeWidth={2.5} />
                        ) : (
                          <Check size={10} strokeWidth={2.5} />
                        )}
                      </span>
                      <span>Different from current password</span>
                    </li>
                  </ul>
                </div>
              </aside>
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmBulkOpen}
        title="Sign out all other devices?"
        message="This will sign out every other browser and mobile session. Your current session will stay signed in."
        confirmLabel="Yes, sign out others"
        variant="danger"
        loading={bulkRevoking}
        onConfirm={revokeAll}
        onCancel={() => setConfirmBulkOpen(false)}
      />
    </div>
  );
};

export default Security;
