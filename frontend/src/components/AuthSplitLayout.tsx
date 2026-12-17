/**
 * AuthSplitLayout — shared full-page 50/50 split layout for public auth flows
 * (Login, ForgotPassword, VerifyAuthCode).
 *
 * Left  (md+): rotating medical-record photography with frosted glass card.
 * Right      : full-height sign-in/verification column with header and legal footer.
 */

import React, { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import appLogo from "../assets/logo.png";
import authBg1 from "../assets/auth/auth-bg-1.jpg";
import authBg2 from "../assets/auth/auth-bg-2.jpg";
import authBg3 from "../assets/auth/auth-bg-3.jpg";
import authBg4 from "../assets/auth/auth-bg-4.jpg";
import authBg5 from "../assets/auth/auth-bg-5.jpg";

export interface AuthPanelMessage {
  headline: string;
  description: string;
}

const AUTH_PANEL_IMAGES = [
  authBg1,
  authBg2,
  authBg3,
  authBg4,
  authBg5,
] as const;

const pageLoadSelectionCache = new Map<string, number>();

/**
 * Advances sequentially through items on each full page refresh while caching
 * the chosen index for the current page load (immune to React StrictMode
 * double-renders).
 */
function pickNonRepeatingIndex(storageKey: string, length: number): number {
  if (length <= 1) return 0;
  const cached = pageLoadSelectionCache.get(storageKey);
  if (cached !== undefined) return cached;

  let nextIdx: number;
  try {
    const prevRaw = sessionStorage.getItem(storageKey);
    if (prevRaw === null) {
      nextIdx = Math.floor(Math.random() * length);
    } else {
      const prevIdx = Number(prevRaw);
      nextIdx = Number.isInteger(prevIdx) ? (prevIdx + 1) % length : 0;
    }
    sessionStorage.setItem(storageKey, String(nextIdx));
  } catch {
    nextIdx = Math.floor(Math.random() * length);
  }

  pageLoadSelectionCache.set(storageKey, nextIdx);
  return nextIdx;
}

export const pickAuthPanelMessage = (
  storageKey: string,
  messages: readonly AuthPanelMessage[],
): AuthPanelMessage => {
  const idx = pickNonRepeatingIndex(storageKey, messages.length);
  return messages[idx];
};

export const pickAuthPanelImage = (
  storageKey: string,
  images: readonly string[],
): string => {
  const idx = pickNonRepeatingIndex(storageKey, images.length);
  return images[idx];
};

interface AuthSplitLayoutProps {
  panelHeadline: string;
  panelDescription: string;
  panelIllustration?: string;
  onLogoClick?: () => void;
  children: React.ReactNode;
}

export const AuthSplitLayout: React.FC<AuthSplitLayoutProps> = ({
  panelHeadline,
  panelDescription,
  panelIllustration,
  onLogoClick,
  children,
}) => {
  const navigate = useNavigate();

  const panelImage = useMemo(() => {
    const idx = pickNonRepeatingIndex("mmv_auth_panel_img_idx", AUTH_PANEL_IMAGES.length);
    return AUTH_PANEL_IMAGES[idx];
  }, []);

  return (
    <main className="min-h-screen w-full bg-white grid grid-cols-1 md:grid-cols-2 font-sans text-neutral-900 antialiased selection:bg-primary-100 selection:text-primary-700">
      {/* Left: Full-height editorial panel */}
      {panelIllustration ? (
        <div className="relative hidden md:flex flex-col items-center justify-center p-8 lg:p-12 bg-[#F4F6FB] border-r border-neutral-200/70 min-h-screen text-center">
          <img
            src={panelIllustration}
            alt="Password recovery illustration"
            className="w-full max-w-[300px] lg:max-w-[360px] h-auto object-contain mix-blend-multiply mb-8"
          />
          <div className="w-full max-w-md flex flex-col items-center">
            <img
              src={appLogo}
              alt="MyMediVault"
              className="w-14 h-14 lg:w-16 lg:h-16 rounded-2xl object-cover mb-4 shadow-card border border-neutral-200/80"
            />
            <h2 className="font-heading text-2xl lg:text-3xl font-medium leading-snug tracking-tight text-neutral-900">
              {panelHeadline}
            </h2>
            <p className="text-sm text-neutral-600 mt-3 leading-relaxed">
              {panelDescription}
            </p>
          </div>
        </div>
      ) : (
        <div className="relative hidden md:flex items-end justify-start p-8 lg:p-12 bg-neutral-900 overflow-hidden min-h-screen">
          <img
            src={panelImage}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 w-full h-full object-cover"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-neutral-950/85 via-neutral-950/40 to-neutral-950/15"
          />

          <div className="relative z-10 w-full max-w-md text-white">
            <img
              src={appLogo}
              alt="MyMediVault"
              className="w-14 h-14 lg:w-16 lg:h-16 rounded-2xl object-cover mb-5 shadow-lg ring-1 ring-white/25"
            />
            <h2 className="font-heading text-2xl lg:text-3xl font-medium leading-snug tracking-tight">
              {panelHeadline}
            </h2>
            <p className="text-sm text-white/85 mt-3 leading-relaxed">
              {panelDescription}
            </p>
          </div>
        </div>
      )}

      {/* Right: Full-height form column */}
      <div className="min-h-screen md:min-h-0 flex flex-col justify-between px-5 py-6 sm:px-10 sm:py-8 lg:px-14 lg:py-10 bg-white">
        {/* Top bar */}
        <header className="flex items-center justify-between gap-4">
          {onLogoClick ? (
            <button
              type="button"
              onClick={onLogoClick}
              className="flex items-center gap-2.5 min-w-0 hover:opacity-85 transition-opacity"
            >
              <img
                src={appLogo}
                alt="MyMediVault"
                className="h-7 w-7 rounded-lg object-cover shrink-0"
              />
              <span className="font-heading text-base font-semibold tracking-tight text-neutral-900 truncate">
                MyMediVault
              </span>
            </button>
          ) : (
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src={appLogo}
                alt="MyMediVault"
                className="h-7 w-7 rounded-lg object-cover shrink-0"
              />
              <span className="font-heading text-base font-semibold tracking-tight text-neutral-900 truncate">
                MyMediVault
              </span>
            </div>
          )}
          <span className="text-xs font-medium text-neutral-500 shrink-0">
            Clinical Portal
          </span>
        </header>

        {/* Center content */}
        <div className="w-full max-w-sm mx-auto my-auto py-8">{children}</div>

        {/* Bottom legal links */}
        <footer className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-neutral-400">
          <button
            type="button"
            onClick={() => navigate("/privacy")}
            className="hover:text-neutral-700 transition-colors duration-150"
          >
            Privacy Policy
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => navigate("/terms")}
            className="hover:text-neutral-700 transition-colors duration-150"
          >
            Terms of Service
          </button>
        </footer>
      </div>
    </main>
  );
};
