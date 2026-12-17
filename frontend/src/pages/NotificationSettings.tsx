/**
 * Notification Settings — grouped preferences with optimistic auto-save.
 *
 * Behavior preserved:
 *   • 3 toggles backed by `notificationPrefs` on the Hospital doc
 *   • Each toggle auto-saves via PUT /me/notification-preferences
 *   • Optimistic UI with rollback on failure + transient "Saved" confirmation
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, Megaphone, ShieldCheck } from "lucide-react";
import { ErrorMessage } from "../components/ErrorMessage";
import PageLoader from "../components/PageLoader";
import { useAuth } from "../hooks/useAuth";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import {
  getNotificationPrefs,
  updateNotificationPrefs,
  type NotificationPrefs,
} from "../services/hospitalService";

const DEFAULT_PREFS: NotificationPrefs = {
  newLoginAlert: true,
  securityAlerts: true,
  marketing: false,
};

type Row = {
  key: keyof NotificationPrefs;
  label: string;
  desc: string;
};

type Group = {
  id: string;
  title: string;
  description: string;
  tone: "primary" | "neutral";
  icon: React.ReactNode;
  rows: Row[];
};

const GROUPS: Group[] = [
  {
    id: "security",
    title: "Security Alerts",
    description:
      "Critical updates regarding account access and data integrity. Clinical alerts are always delivered.",
    tone: "primary",
    icon: <ShieldCheck size={16} strokeWidth={1.75} aria-hidden="true" />,
    rows: [
      {
        key: "newLoginAlert",
        label: "New login alerts",
        desc: "Email you immediately when a new device signs in to your account.",
      },
      {
        key: "securityAlerts",
        label: "Security alerts",
        desc: "Password changes, session revocations, and account-security events.",
      },
    ],
  },
  {
    id: "news",
    title: "News & Updates",
    description: "Product releases and tips for getting the most out of MyMediVault.",
    tone: "neutral",
    icon: <Megaphone size={16} strokeWidth={1.75} aria-hidden="true" />,
    rows: [
      {
        key: "marketing",
        label: "Product updates",
        desc: "Occasional news, tips, and feature announcements.",
      },
    ],
  },
];

// ── Toggle ──────────────────────────────────────────────────────────────────

const Toggle: React.FC<{
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
  label: string;
}> = ({ checked, disabled, onChange, label }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={onChange}
    className={`relative inline-flex h-6 w-11 flex-shrink-0 rounded-full transition-colors duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 ${
      checked ? "bg-primary-600" : "bg-neutral-200"
    }`}
  >
    <span
      aria-hidden="true"
      className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-card ring-1 ring-black/5 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none absolute top-0.5 ${
        checked ? "translate-x-[22px]" : "translate-x-0.5"
      }`}
    />
  </button>
);

// ── Page ───────────────────────────────────────────────────────────────────

const NotificationSettings: React.FC = () => {
  const navigate = useNavigate();
  const { state } = useAuth();

  useDocumentTitle("Notifications — MyMediVault");

  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULT_PREFS);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] =
    useState<keyof NotificationPrefs | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState<string | null>(null);
  const flashTimer = useRef<number | null>(null);

  useEffect(() => {
    if (!state.isAuthenticated && !state.loading) navigate("/login");
  }, [state.isAuthenticated, state.loading, navigate]);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await getNotificationPrefs();
      setPrefs({ ...DEFAULT_PREFS, ...data });
    } catch (e: any) {
      setError(e.message || "Failed to load preferences");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(
    () => () => {
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
    },
    [],
  );

  const showSaved = (msg: string) => {
    setSavedFlash(msg);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setSavedFlash(null), 1800);
  };

  const togglePref = async (k: keyof NotificationPrefs, label: string) => {
    const previous = prefs;
    const next = { ...prefs, [k]: !prefs[k] };
    setPrefs(next); // optimistic
    setSavingKey(k);
    setError(null);
    try {
      const res = await updateNotificationPrefs({ [k]: next[k] });
      setPrefs({ ...DEFAULT_PREFS, ...res });
      showSaved(`${label} ${next[k] ? "enabled" : "disabled"}`);
    } catch (e: any) {
      setPrefs(previous);
      setError(e.message || "Failed to save. Please try again.");
    } finally {
      setSavingKey(null);
    }
  };

  if (loading) return <PageLoader label="Loading notification settings…" />;

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-surface-bg">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {/* Header */}
        <header className="pb-5 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
          <div>
            <h1 className="font-heading text-2xl font-semibold tracking-tight text-neutral-900">
              Notification Preferences
            </h1>
            <p className="text-xs text-neutral-500 mt-0.5">
              Manage how we contact you. Critical clinical alerts are always
              delivered regardless of these settings.
            </p>
          </div>

          {/* Saved flash */}
          <div
            aria-live="polite"
            className={`self-start sm:self-auto transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
              savedFlash
                ? "opacity-100 translate-y-0"
                : "opacity-0 -translate-y-1 pointer-events-none"
            }`}
          >
            {savedFlash && (
              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-3 py-1.5">
                <Check size={13} strokeWidth={2.25} aria-hidden="true" />
                <span>{savedFlash}</span>
              </div>
            )}
          </div>
        </header>

        {error && (
          <div className="mb-5">
            <ErrorMessage
              message={error}
              type="error"
              onClose={() => setError(null)}
            />
          </div>
        )}

        {/* Grouped cards */}
        <div className="space-y-5 animate-fade-in motion-reduce:animate-none">
          {GROUPS.map((group) => (
            <section
              key={group.id}
              className="bg-surface-white rounded-2xl shadow-card border border-neutral-200 overflow-hidden"
            >
              {/* Group header */}
              <div className="px-6 py-4 border-b border-neutral-100 flex items-start gap-3">
                <span
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                    group.tone === "primary"
                      ? "bg-primary-50 text-primary-600 border-primary-100"
                      : "bg-neutral-100 text-neutral-600 border-neutral-200/80"
                  }`}
                >
                  {group.icon}
                </span>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-neutral-900">
                    {group.title}
                  </h2>
                  <p className="text-xs text-neutral-500 mt-0.5 leading-relaxed">
                    {group.description}
                  </p>
                </div>
              </div>

              {/* Rows */}
              <div className="divide-y divide-neutral-100">
                {group.rows.map(({ key, label, desc }) => (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-5 px-6 py-4 hover:bg-neutral-50/50 transition-colors duration-150"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-neutral-900">
                        {label}
                      </p>
                      <p className="text-xs text-neutral-500 mt-0.5 leading-relaxed">
                        {desc}
                      </p>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      {savingKey === key && (
                        <span
                          aria-hidden="true"
                          className="w-3.5 h-3.5 rounded-full border-2 border-primary-200 border-t-primary-600 animate-spin"
                        />
                      )}
                      <Toggle
                        checked={!!prefs[key]}
                        disabled={savingKey !== null}
                        onChange={() => togglePref(key, label)}
                        label={label}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        <p className="text-xs text-neutral-500 mt-5 text-center">
          Delivered by email and Android push when signed in. Changes save automatically.
        </p>
      </div>
    </div>
  );
};

export default NotificationSettings;
