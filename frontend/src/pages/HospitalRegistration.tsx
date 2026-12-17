/**
 * Hospital Registration — admin-only, two-step flow.
 *
 * Step 1: two-column card workspace (Hospital Information + Access Plan on left;
 *         Hospital Logo drag-and-drop + Credentials & Readiness on right) with
 *         top-bar actions.
 * Step 2: confirmation screen with email delivery status and onboarding steps.
 *
 * This route lives OUTSIDE MainLayout (see AppRoutes — only /register mounts
 * AdminRoute without MainLayout), so the page renders its own <Navbar />.
 */

import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  Camera,
  Check,
  Copy,
  Image as ImageIcon,
  Mail,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
} from "lucide-react";
import { ErrorMessage } from "../components/ErrorMessage";
import { Navbar } from "../components/Navbar";
import Spinner from "../components/Spinner";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import api from "../services/api";
import { getInitials } from "../utils/avatar";
import { getEmailError } from "../utils/validator";

const computeDefaultExpiryDateInput = (
  subscriptionType: "subscription" | "trial",
  trialDays = 15,
): string => {
  const target = new Date();
  if (subscriptionType === "trial") {
    target.setDate(target.getDate() + trialDays);
  } else {
    target.setFullYear(target.getFullYear() + 1);
  }
  return target.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
};

export const HospitalRegistration: React.FC = () => {
  useDocumentTitle("Register Hospital — MyMediVault");
  const navigate = useNavigate();

  const [step, setStep] = useState<1 | 2>(1);

  const [formData, setFormData] = useState({
    hospitalName: "",
    email: "",
    phoneNumber: "",
    address: "",
    mobileSessionLimit: "2",
    subscriptionType: "subscription" as "subscription" | "trial",
    trialDays: "15",
    subscriptionExpiresAt: computeDefaultExpiryDateInput("subscription", 15),
  });

  const [errors, setErrors] = useState({
    hospitalName: "",
    email: "",
    phoneNumber: "",
    address: "",
    mobileSessionLimit: "",
    logo: "",
  });

  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [isDraggingLogo, setIsDraggingLogo] = useState(false);

  const [invitationSent, setInvitationSent] = useState<boolean>(false);
  const [registeredEmail, setRegisteredEmail] = useState<string>("");
  const [copiedEmail, setCopiedEmail] = useState<boolean>(false);

  const [submitted, setSubmitted] = useState(false);
  const [displayError, setDisplayError] = useState<string | null>(null);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [loading, setLoading] = useState(false);

  // ── Validation ───────────────────────────────────────────────────────────

  const validateForm = (): boolean => {
    const phoneDigits = formData.phoneNumber.replace(/[^\d]/g, "");
    const limitVal = formData.mobileSessionLimit.trim();
    const limitNum = Number(limitVal);
    const limitError =
      limitVal === ""
        ? ""
        : !/^\d+$/.test(limitVal) || limitNum < 1 || limitNum > 50
          ? "Mobile device limit must be between 1 and 50"
          : "";
    const newErrors = {
      hospitalName: !formData.hospitalName ? "Hospital name is required" : "",
      email: getEmailError(formData.email) || "",
      phoneNumber: !formData.phoneNumber
        ? "Phone number is required"
        : phoneDigits.length !== 10
          ? "Phone number must be 10 digits"
          : "",
      address: "",
      mobileSessionLimit: limitError,
      logo: "",
    };
    setErrors(newErrors);
    return Object.values(newErrors).every((e) => !e);
  };

  const handleChange = (field: keyof typeof formData, value: string) => {
    setFormData((p) => ({ ...p, [field]: value }));
    setDisplayError(null);

    if (submitted) {
      let error = "";
      switch (field) {
        case "hospitalName":
          error = !value ? "Hospital name is required" : "";
          break;
        case "email":
          error = getEmailError(value) || "";
          break;
        case "phoneNumber": {
          const digits = value.replace(/[^\d]/g, "");
          error = !value
            ? "Phone number is required"
            : digits.length !== 10
              ? "Phone number must be 10 digits"
              : "";
          break;
        }
        case "mobileSessionLimit": {
          const trimmed = value.trim();
          const num = Number(trimmed);
          error =
            trimmed === ""
              ? ""
              : !/^\d+$/.test(trimmed) || num < 1 || num > 50
                ? "Mobile device limit must be between 1 and 50"
                : "";
          break;
        }
      }
      setErrors((p) => ({ ...p, [field]: error }));
    }
  };

  const processLogoFile = (file: File | undefined) => {
    if (!file) return;
    const allowedTypes = new Set([
      "image/jpeg",
      "image/png",
      "image/gif",
      "image/webp",
    ]);
    if (
      !allowedTypes.has(file.type) ||
      !/\.(jpe?g|png|gif|webp)$/i.test(file.name)
    ) {
      setErrors((p) => ({
        ...p,
        logo: "Only JPEG, PNG, GIF, or WebP images are allowed",
      }));
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setErrors((p) => ({ ...p, logo: "Logo size must be less than 2 MB" }));
      return;
    }
    setLogoFile(file);
    setErrors((p) => ({ ...p, logo: "" }));
    const reader = new FileReader();
    reader.onloadend = () => setLogoPreview(reader.result as string);
    reader.readAsDataURL(file);
  };

  const handleLogoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Allow the same file to be re-picked after removing
    e.target.value = "";
    processLogoFile(file);
  };

  const handleLogoDrop = (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDraggingLogo(false);
    processLogoFile(e.dataTransfer.files?.[0]);
  };

  const handleInitialSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    setDisplayError(null);
    if (!validateForm()) return;

    setLoading(true);
    try {
      const body = new FormData();
      body.append("hospitalName", formData.hospitalName);
      body.append("email", formData.email);
      body.append("phoneNumber", formData.phoneNumber.replace(/[^\d]/g, ""));
      body.append("address", formData.address);
      if (formData.mobileSessionLimit.trim()) {
        body.append("mobileSessionLimit", formData.mobileSessionLimit.trim());
      }
      body.append("subscriptionType", formData.subscriptionType);
      if (formData.subscriptionType === "trial") {
        body.append("trialDays", formData.trialDays);
      }
      if (formData.subscriptionExpiresAt) {
        body.append("subscriptionExpiresAt", formData.subscriptionExpiresAt);
      }
      body.append("tcAccepted", "true");
      body.append("tcVersion", "1.0");
      if (logoFile) body.append("logo", logoFile);

      const response = await api.post("/auth/register-hospital", body, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const data = (response.data as any)?.data || response.data;

      setInvitationSent(data.invitationSent || false);
      setRegisteredEmail(formData.email);
      setStep(2);
    } catch (err: any) {
      setDisplayError(
        err.response?.data?.message || err.message || "Registration failed",
      );
    } finally {
      setLoading(false);
    }
  };

  const handleResetForAnother = () => {
    setStep(1);
    setCopiedEmail(false);
    setFormData({
      hospitalName: "",
      email: "",
      phoneNumber: "",
      address: "",
      mobileSessionLimit: "2",
      subscriptionType: "subscription",
      trialDays: "15",
      subscriptionExpiresAt: computeDefaultExpiryDateInput("subscription", 15),
    });
    setErrors({
      hospitalName: "",
      email: "",
      phoneNumber: "",
      address: "",
      mobileSessionLimit: "",
      logo: "",
    });
    setLogoFile(null);
    setLogoPreview(null);
    setSubmitted(false);
    setDisplayError(null);
    setTermsAccepted(false);
  };

  // ── Live readiness checks ────────────────────────────────────────────────

  const readiness = useMemo(() => {
    const hasName = formData.hospitalName.trim().length > 0;
    const hasContact =
      !getEmailError(formData.email) &&
      formData.phoneNumber.replace(/[^\d]/g, "").length === 10;
    return [
      { label: "Hospital name", done: hasName },
      { label: "Valid email & 10-digit phone", done: hasContact },
      { label: "Terms & privacy confirmed", done: termsAccepted },
    ];
  }, [formData.hospitalName, formData.email, formData.phoneNumber, termsAccepted]);

  // ── Shared input styling ─────────────────────────────────────────────────

  const inputBase =
    "w-full h-10 px-3.5 bg-surface-white border rounded-xl text-sm text-neutral-900 placeholder:text-neutral-400 transition-[background-color,border-color,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none focus:outline-none focus:ring-2";
  const inputClass = (hasError: boolean) =>
    `${inputBase} ${
      hasError
        ? "border-danger focus:border-danger focus:ring-danger/15"
        : "border-neutral-200 focus:border-primary-500 focus:ring-primary-100"
    }`;

  // ── Step 1 ───────────────────────────────────────────────────────────────

  const renderStep1 = () => (
    <form
      id="hospital-registration-form"
      onSubmit={handleInitialSubmit}
      noValidate
      className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start animate-fade-in motion-reduce:animate-none"
    >
      {/* Left Column (span-8): Hospital Information + Access Plan */}
      <div className="lg:col-span-8 space-y-5">
        {/* Card 1: Hospital Information */}
        <section
          aria-labelledby="section-hospital-info"
          className="bg-white rounded-2xl border border-neutral-200 shadow-card p-6"
        >
          <div className="flex items-center gap-2 mb-5">
            <Building2
              size={16}
              strokeWidth={1.75}
              className="text-primary-600 shrink-0"
              aria-hidden="true"
            />
            <h2
              id="section-hospital-info"
              className="text-sm font-semibold text-neutral-900"
            >
              Hospital Information
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label
                htmlFor="hospitalName"
                className="block text-xs font-medium text-neutral-700 mb-1.5"
              >
                Hospital Name <span className="text-danger">*</span>
              </label>
              <input
                id="hospitalName"
                type="text"
                placeholder="e.g. City General Hospital"
                value={formData.hospitalName}
                onChange={(e) => handleChange("hospitalName", e.target.value)}
                aria-invalid={!!errors.hospitalName}
                aria-describedby={errors.hospitalName ? "hospitalName-error" : undefined}
                className={inputClass(!!errors.hospitalName)}
                autoFocus
              />
              {errors.hospitalName && (
                <p id="hospitalName-error" className="text-xs text-danger mt-1.5">
                  {errors.hospitalName}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="email"
                className="block text-xs font-medium text-neutral-700 mb-1.5"
              >
                Email Address <span className="text-danger">*</span>
              </label>
              <input
                id="email"
                type="email"
                placeholder="admin@hospital.org"
                value={formData.email}
                onChange={(e) => handleChange("email", e.target.value)}
                aria-invalid={!!errors.email}
                aria-describedby={errors.email ? "email-error" : undefined}
                className={inputClass(!!errors.email)}
                autoComplete="email"
              />
              {errors.email && (
                <p id="email-error" className="text-xs text-danger mt-1.5">
                  {errors.email}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="phone"
                className="block text-xs font-medium text-neutral-700 mb-1.5"
              >
                Phone Number <span className="text-danger">*</span>
              </label>
              <div className="flex">
                <span className="inline-flex items-center px-3 h-10 rounded-l-xl border border-r-0 border-neutral-200 bg-neutral-100/70 text-neutral-500 text-xs font-mono tabular-nums select-none">
                  +91
                </span>
                <input
                  id="phone"
                  type="tel"
                  inputMode="numeric"
                  placeholder="9876543210"
                  value={formData.phoneNumber}
                  onChange={(e) =>
                    handleChange(
                      "phoneNumber",
                      e.target.value.replace(/[^\d]/g, "").slice(0, 10),
                    )
                  }
                  aria-invalid={!!errors.phoneNumber}
                  aria-describedby={errors.phoneNumber ? "phone-error" : undefined}
                  className={`${inputClass(!!errors.phoneNumber)} rounded-l-none font-mono tabular-nums`}
                  maxLength={10}
                  autoComplete="tel"
                />
              </div>
              {errors.phoneNumber && (
                <p id="phone-error" className="text-xs text-danger mt-1.5">
                  {errors.phoneNumber}
                </p>
              )}
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="address"
                className="block text-xs font-medium text-neutral-700 mb-1.5"
              >
                Address{" "}
                <span className="text-neutral-500 font-normal">(optional)</span>
              </label>
              <input
                id="address"
                type="text"
                placeholder="Street, city, state, PIN"
                value={formData.address}
                onChange={(e) => handleChange("address", e.target.value)}
                className={inputClass(false)}
                autoComplete="street-address"
              />
            </div>
          </div>
        </section>

        {/* Card 2: Access Plan & Device Quota */}
        <section
          aria-labelledby="section-plan"
          className="bg-white rounded-2xl border border-neutral-200 shadow-card p-6"
        >
          <div className="flex items-center gap-2 mb-5">
            <SlidersHorizontal
              size={16}
              strokeWidth={1.75}
              className="text-primary-600 shrink-0"
              aria-hidden="true"
            />
            <h2
              id="section-plan"
              className="text-sm font-semibold text-neutral-900"
            >
              Access Plan &amp; Device Quota
            </h2>
          </div>

          <div className="space-y-4">
            {/* Segmented Access Plan + conditional Trial Duration */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <span className="block text-xs font-medium text-neutral-700 mb-1.5">
                  Access Plan
                </span>
                <div
                  role="group"
                  aria-label="Access plan"
                  className="grid grid-cols-2 gap-1 p-1 bg-primary-50/70 rounded-xl border border-primary-100"
                >
                  {(
                    [
                      { value: "subscription", label: "1-Year Plan" },
                      { value: "trial", label: "Trial Access" },
                    ] as const
                  ).map((opt) => {
                    const active = formData.subscriptionType === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          const days = Number(formData.trialDays) || 15;
                          setFormData((p) => ({
                            ...p,
                            subscriptionType: opt.value,
                            subscriptionExpiresAt: computeDefaultExpiryDateInput(
                              opt.value,
                              days,
                            ),
                          }));
                        }}
                        className={`h-8 rounded-lg text-xs font-medium transition-[background-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none active:scale-[0.98] ${
                          active
                            ? "bg-surface-white text-primary-700 shadow-card"
                            : "text-neutral-500 hover:text-primary-700"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {formData.subscriptionType === "trial" && (
                <div>
                  <span className="block text-xs font-medium text-neutral-700 mb-1.5">
                    Trial Duration
                  </span>
                  <div
                    role="group"
                    aria-label="Trial duration"
                    className="grid grid-cols-2 gap-1 p-1 bg-primary-50/70 rounded-xl border border-primary-100"
                  >
                    {(["15", "30"] as const).map((days) => {
                      const active = formData.trialDays === days;
                      return (
                        <button
                          key={days}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            setFormData((p) => ({
                              ...p,
                              trialDays: days,
                              subscriptionExpiresAt: computeDefaultExpiryDateInput(
                                "trial",
                                Number(days),
                              ),
                            }));
                          }}
                          className={`h-8 rounded-lg text-xs font-medium font-mono tabular-nums transition-[background-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none active:scale-[0.98] ${
                            active
                              ? "bg-surface-white text-primary-700 shadow-card"
                              : "text-neutral-500 hover:text-primary-700"
                          }`}
                        >
                          {days} days
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Device limit + Expiry date */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="mobileSessionLimit"
                  className="block text-xs font-medium text-neutral-700 mb-1.5"
                >
                  Mobile Device Limit{" "}
                  <span className="text-neutral-500 font-normal">
                    (1–50, default 2)
                  </span>
                </label>
                <input
                  id="mobileSessionLimit"
                  type="number"
                  min={1}
                  max={50}
                  step={1}
                  placeholder="2"
                  value={formData.mobileSessionLimit}
                  onChange={(e) =>
                    handleChange("mobileSessionLimit", e.target.value)
                  }
                  aria-invalid={!!errors.mobileSessionLimit}
                  aria-describedby={
                    errors.mobileSessionLimit
                      ? "mobileSessionLimit-error"
                      : "plan-hint"
                  }
                  className={`${inputClass(!!errors.mobileSessionLimit)} font-mono tabular-nums`}
                />
              </div>

              <div>
                <label
                  htmlFor="subscriptionExpiresAt"
                  className="block text-xs font-medium text-neutral-700 mb-1.5"
                >
                  Expiry / Due Date
                </label>
                <input
                  id="subscriptionExpiresAt"
                  type="date"
                  value={formData.subscriptionExpiresAt}
                  onChange={(e) =>
                    handleChange("subscriptionExpiresAt", e.target.value)
                  }
                  className={`${inputClass(false)} font-mono tabular-nums`}
                />
              </div>
            </div>
          </div>

          {errors.mobileSessionLimit ? (
            <p id="mobileSessionLimit-error" className="text-xs text-danger mt-3">
              {errors.mobileSessionLimit}
            </p>
          ) : (
            <p id="plan-hint" className="text-xs text-neutral-500 mt-3 leading-relaxed">
              Max concurrent Android logins (exceeding logs out the oldest
              device). Expiry auto-sets from today; hospital enters read-only
              mode if not extended.
            </p>
          )}
        </section>
      </div>

      {/* Right Column (span-4): Hospital Logo + Credentials & Confirmation */}
      <div className="lg:col-span-4 space-y-5">
        {/* Card 3: Hospital Logo (drag-and-drop + click) */}
        <section
          aria-labelledby="section-logo"
          className="bg-white rounded-2xl border border-neutral-200 shadow-card p-6"
        >
          <div className="flex items-center gap-2 mb-4">
            <ImageIcon
              size={16}
              strokeWidth={1.75}
              className="text-primary-600 shrink-0"
              aria-hidden="true"
            />
            <h2
              id="section-logo"
              className="text-sm font-semibold text-neutral-900"
            >
              Hospital Logo
            </h2>
            <span className="text-xs text-neutral-500 font-normal ml-auto">
              Optional
            </span>
          </div>

          {logoPreview ? (
            <div className="flex flex-col items-center justify-center p-5 bg-neutral-50/70 border border-neutral-200 rounded-xl text-center">
              <div className="w-20 h-20 rounded-xl overflow-hidden border border-neutral-200 bg-white mb-3">
                <img
                  src={logoPreview}
                  alt="Selected hospital logo"
                  className="w-full h-full object-cover"
                />
              </div>
              <p className="text-xs font-medium text-neutral-900 truncate max-w-full">
                {logoFile?.name}
              </p>
              <p className="text-xs text-neutral-500 font-mono tabular-nums mt-0.5 mb-3">
                {logoFile ? `${(logoFile.size / 1024).toFixed(0)} KB` : ""}
              </p>
              <div className="flex items-center gap-2">
                <label className="cursor-pointer inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-neutral-700 bg-white border border-neutral-200 rounded-lg hover:bg-neutral-50 active:scale-[0.98] transition-[background-color,transform] duration-150">
                  <Upload size={13} strokeWidth={1.5} aria-hidden="true" />
                  <span>Change</span>
                  <input
                    type="file"
                    className="sr-only"
                    accept="image/jpeg,image/png,image/gif,image/webp"
                    onChange={handleLogoChange}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setLogoFile(null);
                    setLogoPreview(null);
                  }}
                  className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-neutral-500 hover:text-danger rounded-lg hover:bg-white active:scale-[0.98] transition-[background-color,color,transform] duration-150"
                >
                  <Trash2 size={13} strokeWidth={1.5} aria-hidden="true" />
                  <span>Remove</span>
                </button>
              </div>
            </div>
          ) : (
            <label
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingLogo(true);
              }}
              onDragLeave={() => setIsDraggingLogo(false)}
              onDrop={handleLogoDrop}
              className={`group flex flex-col items-center justify-center p-6 border border-dashed rounded-xl cursor-pointer transition-[background-color,border-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none text-center ${
                isDraggingLogo
                  ? "bg-primary-50 border-primary-500 scale-[0.99]"
                  : "bg-surface-bg/50 border-neutral-200 hover:border-primary-400 hover:bg-primary-50/40"
              }`}
            >
              <div className="w-11 h-11 rounded-full bg-primary-50 text-primary-600 flex items-center justify-center mb-3 transition-colors duration-150">
                <Camera size={18} strokeWidth={1.5} aria-hidden="true" />
              </div>
              <span className="text-xs font-semibold text-neutral-900">
                {isDraggingLogo ? "Drop logo to upload" : "Upload or drop logo"}
              </span>
              <span className="text-xs text-neutral-500 mt-1 leading-relaxed">
                PNG, JPG, GIF or WebP.
                <br />
                Max size of 2 MB.
              </span>
              <input
                type="file"
                className="sr-only"
                accept="image/jpeg,image/png,image/gif,image/webp"
                onChange={handleLogoChange}
              />
            </label>
          )}

          {errors.logo && (
            <p className="text-xs text-danger mt-2">{errors.logo}</p>
          )}
        </section>

        {/* Card 4: Credentials & Confirmation */}
        <section
          aria-labelledby="section-confirm"
          className="bg-white rounded-2xl border border-neutral-200 shadow-card p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <ShieldCheck
              size={16}
              strokeWidth={1.75}
              className="text-primary-600 shrink-0"
              aria-hidden="true"
            />
            <h2
              id="section-confirm"
              className="text-sm font-semibold text-neutral-900"
            >
              Credentials &amp; Confirmation
            </h2>
          </div>

          <p className="text-xs text-neutral-600 leading-relaxed">
            A temporary password and 6-digit Auth Code will be generated and
            emailed to the hospital. They will be prompted to set a new password
            on first sign-in.
          </p>

          {/* Live readiness checklist */}
          <ul className="space-y-2 pt-2 border-t border-neutral-100">
            {readiness.map((item) => (
              <li
                key={item.label}
                className="flex items-center gap-2 text-xs transition-colors duration-150"
              >
                <span
                  aria-hidden="true"
                  className={`w-4 h-4 rounded-full flex items-center justify-center transition-[background-color,border-color,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    item.done
                      ? "bg-emerald-100 text-emerald-700 scale-100"
                      : "bg-neutral-100 text-neutral-400 scale-95"
                  }`}
                >
                  <Check size={10} strokeWidth={2.5} />
                </span>
                <span className={item.done ? "text-neutral-900 font-medium" : "text-neutral-500"}>
                  {item.label}
                </span>
              </li>
            ))}
          </ul>

          <div className="pt-3 border-t border-neutral-100">
            <label className="flex items-start gap-2.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={termsAccepted}
                onChange={(e) => setTermsAccepted(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-neutral-300 text-primary-600 focus:ring-2 focus:ring-primary-100"
              />
              <span className="text-neutral-700 leading-relaxed">
                I confirm the hospital accepts our{" "}
                <a
                  href="/terms"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary-600 font-medium hover:underline"
                >
                  Terms &amp; Conditions
                </a>{" "}
                and{" "}
                <a
                  href="/privacy"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary-600 font-medium hover:underline"
                >
                  Privacy Policy
                </a>
                .
              </span>
            </label>
          </div>
        </section>

        <p className="text-xs text-neutral-500 px-1">
          Only system administrators can register new hospitals.
        </p>
      </div>
    </form>
  );

  // ── Step 2 (success) ─────────────────────────────────────────────────────

  const handleCopyEmail = async () => {
    if (!registeredEmail) return;
    try {
      await navigator.clipboard.writeText(registeredEmail);
      setCopiedEmail(true);
      setTimeout(() => setCopiedEmail(false), 2000);
    } catch {
      // Clipboard API unavailable; ignore silently
    }
  };

  const formattedExpiry = useMemo(() => {
    if (!formData.subscriptionExpiresAt) return "Not set";
    const parsed = new Date(`${formData.subscriptionExpiresAt}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) return formData.subscriptionExpiresAt;
    return parsed.toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  }, [formData.subscriptionExpiresAt]);

  const planBadge =
    formData.subscriptionType === "trial"
      ? `${formData.trialDays}-day trial`
      : "1-year plan";

  const renderSuccess = () => (
    <div className="space-y-5 animate-fade-in motion-reduce:animate-none">
      {/* Status Banner: Registration + Email Delivery */}
      <div className="bg-surface-white rounded-2xl border border-neutral-200 shadow-card p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
            <Check size={20} strokeWidth={2} aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-neutral-900">
              {formData.hospitalName || "Hospital"} registered
            </h2>
            <p className="text-xs text-neutral-500 mt-0.5">
              Account provisioned and ready for first-time sign-in.
            </p>
          </div>
        </div>

        {invitationSent ? (
          <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-primary-50/70 border border-primary-100 text-xs">
            <Mail
              size={15}
              strokeWidth={1.75}
              className="text-primary-600 shrink-0"
              aria-hidden="true"
            />
            <span className="text-neutral-700">
              Credentials sent to{" "}
              <span className="font-semibold text-neutral-900">
                {registeredEmail}
              </span>
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs">
            <AlertTriangle
              size={15}
              strokeWidth={1.75}
              className="text-amber-700 shrink-0"
              aria-hidden="true"
            />
            <span className="text-amber-900">
              Welcome email failed — share credentials manually with{" "}
              <span className="font-semibold">{registeredEmail}</span>
            </span>
          </div>
        )}
      </div>

      {/* Equal-height 2-column cards */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-stretch">
        {/* Left: Registered Details Receipt */}
        <section
          aria-labelledby="section-registered-details"
          className="md:col-span-6 bg-surface-white rounded-2xl border border-neutral-200 shadow-card p-6 flex flex-col justify-between"
        >
          <div>
            <div className="flex items-center justify-between gap-2 pb-4 border-b border-neutral-100">
              <h3
                id="section-registered-details"
                className="text-sm font-semibold text-neutral-900"
              >
                Registered Details
              </h3>
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-primary-50 text-primary-700 border border-primary-100">
                {planBadge}
              </span>
            </div>

            <div className="flex items-center gap-3.5 py-4 border-b border-neutral-100">
              {logoPreview ? (
                <img
                  src={logoPreview}
                  alt={formData.hospitalName || "Hospital logo"}
                  className="w-11 h-11 rounded-xl object-cover border border-neutral-200 shrink-0"
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="w-11 h-11 rounded-xl bg-primary-50 border border-primary-100 text-primary-700 flex items-center justify-center font-heading font-semibold text-sm shrink-0"
                >
                  {getInitials(formData.hospitalName)}
                </div>
              )}
              <div className="min-w-0">
                <p className="text-sm font-semibold text-neutral-900 truncate">
                  {formData.hospitalName}
                </p>
                <p className="text-xs text-neutral-500 truncate mt-0.5">
                  {formData.address.trim() || "No address provided"}
                </p>
              </div>
            </div>

            <dl className="pt-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-neutral-500 shrink-0">Email</dt>
                <dd className="flex items-center gap-1.5 min-w-0">
                  <span className="text-neutral-900 font-medium truncate">
                    {registeredEmail}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyEmail}
                    title="Copy email"
                    aria-label="Copy registered email"
                    className="p-1 rounded-md text-neutral-400 hover:text-primary-600 hover:bg-primary-50 transition-colors duration-150 shrink-0"
                  >
                    {copiedEmail ? (
                      <Check size={13} strokeWidth={2} className="text-emerald-600" />
                    ) : (
                      <Copy size={13} strokeWidth={1.5} />
                    )}
                  </button>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-neutral-500">Phone</dt>
                <dd className="text-neutral-900 font-mono tabular-nums">
                  +91 {formData.phoneNumber}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-neutral-500">Mobile device limit</dt>
                <dd className="text-neutral-900 font-mono tabular-nums">
                  {formData.mobileSessionLimit || "2"}{" "}
                  {Number(formData.mobileSessionLimit || "2") === 1
                    ? "device"
                    : "devices"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-neutral-500">Access expires</dt>
                <dd className="text-neutral-900 font-mono tabular-nums">
                  {formattedExpiry}
                </dd>
              </div>
            </dl>
          </div>
        </section>

        {/* Right: Hospital Onboarding Steps */}
        <section
          aria-labelledby="section-onboarding"
          className="md:col-span-6 bg-surface-white rounded-2xl border border-neutral-200 shadow-card p-6 flex flex-col justify-between"
        >
          <div>
            <div className="flex items-center gap-2 pb-4 border-b border-neutral-100">
              <ShieldCheck
                size={16}
                strokeWidth={1.75}
                className="text-primary-600 shrink-0"
                aria-hidden="true"
              />
              <h3
                id="section-onboarding"
                className="text-sm font-semibold text-neutral-900"
              >
                Hospital Onboarding Steps
              </h3>
            </div>

            <ol className="pt-4 space-y-4">
              {[
                {
                  title: "Sign in with temporary password",
                  desc: "Use the temporary password sent to the hospital email.",
                },
                {
                  title: "Set a permanent password",
                  desc: "The hospital will be prompted to update it on first login.",
                },
                {
                  title: "Verify 6-digit Auth Code",
                  desc: "Enter the Auth Code from the welcome email on every sign-in.",
                },
              ].map((item, i) => (
                <li key={i} className="flex items-start gap-3">
                  <span className="w-6 h-6 rounded-lg bg-primary-50 border border-primary-100 text-primary-700 flex items-center justify-center font-mono tabular-nums font-semibold text-xs shrink-0 mt-0.5">
                    {i + 1}
                  </span>
                  <div>
                    <p className="text-xs font-semibold text-neutral-900">
                      {item.title}
                    </p>
                    <p className="text-xs text-neutral-500 mt-0.5 leading-relaxed">
                      {item.desc}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>
      </div>
    </div>
  );

  // ── Page shell ───────────────────────────────────────────────────────────

  return (
    <div className="min-h-screen bg-surface-bg pt-16">
      <Navbar />

      <main className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5">
          <div>
            <button
              type="button"
              onClick={() => navigate("/hospitals")}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-primary-600 hover:text-primary-700 transition-colors duration-150 mb-1.5"
            >
              <ArrowLeft size={13} strokeWidth={1.5} aria-hidden="true" />
              <span>Back to Hospitals</span>
            </button>
            <h1 className="font-heading text-2xl font-semibold tracking-tight text-neutral-900">
              {step === 1 ? "Register Hospital" : "Registration Complete"}
            </h1>
            <p className="text-xs text-neutral-500 mt-0.5">
              {step === 1
                ? "Enter details to register a new hospital in MyMediVault."
                : "Account created and ready for hospital sign-in."}
            </p>
          </div>

          {step === 1 ? (
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => navigate("/hospitals")}
                className="h-9 px-4 text-xs font-medium text-neutral-700 bg-surface-white border border-neutral-200 rounded-full hover:bg-neutral-50 active:scale-[0.98] transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none inline-flex items-center justify-center"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="hospital-registration-form"
                disabled={loading || !termsAccepted}
                className="h-9 px-5 bg-primary-600 hover:bg-primary-700 active:scale-[0.98] text-white text-xs font-medium rounded-full transition-[background-color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none disabled:opacity-45 disabled:cursor-not-allowed disabled:active:scale-100 inline-flex items-center justify-center gap-1.5"
              >
                {loading ? (
                  <>
                    <Spinner variant="heartbeat" size="sm" />
                    <span>Registering…</span>
                  </>
                ) : (
                  <>
                    <Check size={14} strokeWidth={2} aria-hidden="true" />
                    <span>Register Hospital</span>
                  </>
                )}
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handleResetForAnother}
                className="h-9 px-4 text-xs font-medium text-neutral-700 bg-surface-white border border-neutral-200 rounded-full hover:bg-neutral-50 active:scale-[0.98] transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none inline-flex items-center justify-center gap-1.5"
              >
                <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>Register Another</span>
              </button>
              <button
                type="button"
                onClick={() => navigate("/hospitals")}
                className="h-9 px-5 bg-primary-600 hover:bg-primary-700 active:scale-[0.98] text-white text-xs font-medium rounded-full transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none inline-flex items-center justify-center gap-1.5"
              >
                <ArrowLeft size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>Back to Hospitals</span>
              </button>
            </div>
          )}
        </header>

        {displayError && (
          <div className="mb-5">
            <ErrorMessage
              message={displayError}
              type="error"
              onClose={() => setDisplayError(null)}
            />
          </div>
        )}

        {step === 1 ? renderStep1() : renderSuccess()}
      </main>
    </div>
  );
};

export default HospitalRegistration;
