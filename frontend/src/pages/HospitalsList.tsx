/**
 * Hospitals List — admin-only directory of every registered hospital.
 *
 * Features preserved (unchanged from prior implementation):
 *   • Search across name / email / phone / auth code
 *   • Stat cards (total, active, added this week)
 *   • Card grid with status pill + per-card actions (resend / edit / delete)
 *   • Inline edit modal (multipart PUT /hospitals/:id with optional logo)
 *   • Resend-welcome confirmation (handles both new temp pw + Auth Code modes)
 *   • Admin force-delete modal (password + reason + DELETE confirm)
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  Image as ImageIcon,
  KeyRound,
  Lock,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  // Users,
  X,
} from "lucide-react";
import { ErrorMessage } from "../components/ErrorMessage";
import Spinner from "../components/Spinner";
import { useAuth } from "../hooks/useAuth";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import api from "../services/api";
import { adminForceDeleteHospital } from "../services/hospitalService";
import { useDownload } from "../hooks/useDownload";
import { getInitials, isPlaceholderLogo } from "../utils/avatar";

interface Hospital {
  _id: string;
  hospitalName: string;
  email: string;
  phone: string;
  authCode?: string;
  address?: string;
  logoUrl?: string;
  isActive: boolean;
  mobileSessionLimit?: number | null;
  subscriptionType?: "trial" | "subscription";
  subscriptionExpiresAt?: string | null;
  gracePeriodEndsAt?: string | null;
  subscriptionNotes?: string;
  subscriptionStatus?: "active" | "trialing" | "grace_period" | "expired";
  daysRemaining?: number | null;
  createdAt: string;
  role?: "admin" | "hospital";
  mustChangePassword?: boolean;
  patientCount?: number;
}

const toDateInputValue = (iso?: string | null): string => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
};

const formatShortDate = (iso?: string | null): string => {
  if (!iso) return "No expiry";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "No expiry";
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
};

// Shared input styling (focus ring matches Profile / HospitalRegistration)
const INPUT_BASE =
  "w-full px-4 py-2.5 bg-surface-white border rounded-xl text-sm text-neutral-900 placeholder:text-neutral-400 transition-all focus:outline-none focus:ring-4";
const inputClass = (hasError: boolean, danger = false) =>
  `${INPUT_BASE} ${hasError || danger
    ? "border-danger focus:border-danger focus:ring-danger/10"
    : "border-neutral-200 focus:border-primary-400 focus:ring-primary-100"
  }`;

export const HospitalsList: React.FC = () => {
  useDocumentTitle("Hospitals — MyMediVault");
  const navigate = useNavigate();
  const { state, updateHospital } = useAuth();
  const { startDownload, updateDownload, endDownload } = useDownload();
  const { hospital } = state;
  const isAdmin = hospital?.role === "admin";

  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  // Server-side pagination state (TD-005).
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [totals, setTotals] = useState<{ total: number; active: number; recentWeek: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Edit modal
  const [editingHospital, setEditingHospital] = useState<Hospital | null>(null);
  const [editForm, setEditForm] = useState({
    hospitalName: "",
    email: "",
    phone: "",
    address: "",
    isActive: true,
    mobileSessionLimit: "2",
    subscriptionType: "subscription" as "trial" | "subscription",
    subscriptionExpiresAt: "",
    gracePeriodEndsAt: "",
    subscriptionNotes: "",
  });
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [editLoading, setEditLoading] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editSuccess, setEditSuccess] = useState<string | null>(null);

  // Resend
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [resendMessage, setResendMessage] = useState<{
    id: string;
    text: string;
    ok: boolean;
  } | null>(null);
  const [resendTarget, setResendTarget] = useState<Hospital | null>(null);

  // Admin force-delete
  const [deletingHospital, setDeletingHospital] = useState<Hospital | null>(
    null,
  );
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // 120ms debounce — matches Dashboard patient search; fast enough to feel instant.
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchTerm.trim()), 120);
    return () => clearTimeout(t);
  }, [searchTerm]);

  // First-page fetch whenever the debounced search changes. AbortController
  // cancels stragglers so out-of-order responses can't overwrite fresher ones.
  useEffect(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const fetchHospitals = async () => {
      try {
        setSearching(true);
        setError(null);

        const params = new URLSearchParams();
        params.set("limit", "50");
        if (debouncedSearch) params.set("search", debouncedSearch);

        const response = await api.get<{
          data: Hospital[];
          nextCursor: string | null;
          totals?: { total: number; active: number; recentWeek: number };
        }>(`/hospitals?${params.toString()}`, { signal: controller.signal });

        if (controller.signal.aborted) return;
        const rows = response.data.data || [];
        setHospitals(rows);
        setNextCursor(response.data.nextCursor || null);
        if (response.data.totals) setTotals(response.data.totals);
      } catch (err: any) {
        const name = err?.name;
        const code = err?.code;
        if (name === "CanceledError" || name === "AbortError" || code === "ERR_CANCELED") {
          return;
        }
        setError(
          err.response?.data?.message || err.message || "Failed to load hospitals",
        );
      } finally {
        if (!controller.signal.aborted) {
          setSearching(false);
          setInitialLoading(false);
        }
      }
    };

    fetchHospitals();
    return () => controller.abort();
  }, [debouncedSearch]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    try {
      setLoadingMore(true);
      setError(null);

      const params = new URLSearchParams();
      params.set("limit", "50");
      if (debouncedSearch) params.set("search", debouncedSearch);
      params.set("cursor", nextCursor);

      const response = await api.get<{
        data: Hospital[];
        nextCursor: string | null;
      }>(`/hospitals?${params.toString()}`);

      const rows = response.data.data || [];
      setHospitals((prev) => [...prev, ...rows]);
      setNextCursor(response.data.nextCursor || null);
    } catch (err: any) {
      setError(
        err.response?.data?.message || err.message || "Failed to load hospitals",
      );
    } finally {
      setLoadingMore(false);
    }
  };

  const handleLoadMore = () => {
    loadMore();
  };

  // ── Derived ──────────────────────────────────────────────────────────────

  // Server returns already-filtered results — no client-side filter anymore.
  const filteredHospitals = hospitals;

  // Stat cards prefer server-computed global totals (first-page response).
  // Fall back to currently-loaded rows while totals are in flight.
  const stats = useMemo(() => {
    if (totals) {
      return {
        activeCount: totals.active,
        inactiveCount: totals.total - totals.active,
        recentCount: totals.recentWeek,
        totalCount: totals.total,
      };
    }
    const activeCount = hospitals.filter((h) => h.isActive).length;
    const inactiveCount = hospitals.length - activeCount;
    const now = Date.now();
    const weekAgo = now - 7 * 24 * 60 * 60 * 1000;
    const recentCount = hospitals.filter(
      (h) => new Date(h.createdAt).getTime() >= weekAgo,
    ).length;
    return {
      activeCount,
      inactiveCount,
      recentCount,
      totalCount: hospitals.length,
    };
  }, [hospitals, totals]);

  // ── Actions ──────────────────────────────────────────────────────────────

  const handleEditClick = (h: Hospital) => {
    setEditingHospital(h);
    const barePhone = h.phone.startsWith("+91") ? h.phone.slice(3) : h.phone;
    setEditForm({
      hospitalName: h.hospitalName,
      email: h.email,
      phone: barePhone,
      address: h.address || "",
      isActive: h.isActive,
      mobileSessionLimit: String(h.mobileSessionLimit ?? 2),
      subscriptionType: h.subscriptionType === "trial" ? "trial" : "subscription",
      subscriptionExpiresAt: toDateInputValue(h.subscriptionExpiresAt),
      gracePeriodEndsAt: toDateInputValue(h.gracePeriodEndsAt),
      subscriptionNotes: h.subscriptionNotes || "",
    });
    setLogoFile(null);
    setLogoPreview(
      h.logoUrl && !isPlaceholderLogo(h.logoUrl) ? h.logoUrl : null,
    );
    setEditError(null);
    setEditSuccess(null);
  };

  const handleLogoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const allowedTypes = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
    if (!allowedTypes.has(file.type) || !/\.(jpe?g|png|gif|webp)$/i.test(file.name)) {
      setEditError("Only JPEG, PNG, GIF, or WebP images are allowed");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setEditError("Logo size must be less than 2MB");
      return;
    }
    setLogoFile(file);
    const reader = new FileReader();
    reader.onloadend = () => setLogoPreview(reader.result as string);
    reader.readAsDataURL(file);
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingHospital) return;

    const limitStr = editForm.mobileSessionLimit.trim();
    const parsedLimit = limitStr === "" ? null : Number(limitStr);
    if (
      limitStr !== "" &&
      (!/^\d+$/.test(limitStr) || parsedLimit === null || parsedLimit < 1 || parsedLimit > 50)
    ) {
      setEditError("Mobile device limit must be a whole number between 1 and 50");
      return;
    }

    if (editingHospital.role !== "admin") {
      if (editingHospital.subscriptionType !== "trial" && editForm.subscriptionType === "trial") {
        setEditError("A hospital on an existing subscription plan cannot be switched back to trial");
        return;
      }
      if (
        editForm.subscriptionExpiresAt &&
        editForm.gracePeriodEndsAt &&
        editForm.gracePeriodEndsAt < editForm.subscriptionExpiresAt
      ) {
        setEditError("Grace period end date cannot be earlier than the expiry date");
        return;
      }
    }

    setEditLoading(true);
    let taskId: string | null = null;
    if (logoFile) {
      taskId = startDownload({ 
        status: "uploading", 
        message: `Updating ${editingHospital.hospitalName}...` 
      });
    }

    try {
      const body = new FormData();
      body.append("hospitalName", editForm.hospitalName);
      body.append("email", editForm.email);
      body.append("phone", editForm.phone.replace(/[^\d]/g, ""));
      body.append("address", editForm.address || "");
      body.append("isActive", editForm.isActive.toString());
      body.append("mobileSessionLimit", limitStr);
      if (editingHospital.role !== "admin") {
        body.append("subscriptionType", editForm.subscriptionType);
        body.append("subscriptionExpiresAt", editForm.subscriptionExpiresAt);
        body.append("gracePeriodEndsAt", editForm.gracePeriodEndsAt);
        body.append("subscriptionNotes", editForm.subscriptionNotes);
      }
      if (logoFile) body.append("logo", logoFile);

      const response = await api.put<{ data: Hospital }>(
        `/hospitals/${editingHospital._id}`,
        body,
        { 
          headers: { "Content-Type": "multipart/form-data" },
          onUploadProgress: (e: any) => {
            if (e.total && taskId) {
              updateDownload(taskId, { status: "uploading", progress: Math.round((e.loaded * 100) / e.total) });
            }
          }
        },
      );

      setEditSuccess("Hospital updated successfully!");

      const serverHospital = response.data.data;
      const updated = {
        ...editForm,
        ...serverHospital,
        mobileSessionLimit: parsedLimit,
      };
      setHospitals(
        hospitals.map((h) =>
          h._id === editingHospital._id ? { ...h, ...updated } : h,
        ),
      );

      if (editingHospital._id === state.hospital?._id) {
        updateHospital({ ...state.hospital, ...updated });
      }

      setTimeout(() => {
        setEditingHospital(null);
        setEditSuccess(null);
        setLogoFile(null);
        setLogoPreview(null);
      }, 1500);
    } catch (err: any) {
      setEditError(
        err.response?.data?.message || err.message || "Failed to update hospital",
      );
    } finally {
      setEditLoading(false);
      if (taskId) endDownload(taskId);
    }
  };

  const handleResendWelcome = async (h: Hospital) => {
    setResendTarget(null);
    setResendingId(h._id);
    setResendMessage(null);
    try {
      const res = await api.post<{ message?: string }>(
        `/hospitals/${h._id}/resend-welcome`,
      );
      const msg =
        res.data?.message ||
        (h.mustChangePassword
          ? "Welcome email resent successfully."
          : "Auth Code email resent successfully.");
      setResendMessage({ id: h._id, text: msg, ok: true });
    } catch (err: any) {
      setResendMessage({
        id: h._id,
        text:
          err.response?.data?.message ||
          err.message ||
          "Failed to resend welcome email",
        ok: false,
      });
    } finally {
      setResendingId(null);
      setTimeout(
        () => setResendMessage((m) => (m && m.id === h._id ? null : m)),
        4000,
      );
    }
  };

  const openDeleteModal = (h: Hospital) => {
    setDeletingHospital(h);
    setDeletePassword("");
    setDeleteReason("");
    setDeleteConfirmText("");
    setDeleteError(null);
  };

  const closeDeleteModal = () => {
    if (deleteLoading) return;
    setDeletingHospital(null);
    setDeletePassword("");
    setDeleteReason("");
    setDeleteConfirmText("");
    setDeleteError(null);
  };

  const handleForceDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deletingHospital) return;
    if (deleteConfirmText.trim() !== "DELETE") {
      setDeleteError("Please type DELETE to confirm");
      return;
    }
    if (deleteReason.trim().length < 10) {
      setDeleteError("Reason must be at least 10 characters");
      return;
    }
    if (!deletePassword) {
      setDeleteError("Your admin password is required");
      return;
    }
    setDeleteLoading(true);
    setDeleteError(null);
    try {
      await adminForceDeleteHospital(
        deletingHospital._id,
        deletePassword,
        deleteReason.trim(),
      );
      setHospitals((prev) =>
        prev.filter((h) => h._id !== deletingHospital._id),
      );
      // Keep server-computed totals in sync after delete.
      setTotals((prev) =>
        prev
          ? {
            ...prev,
            total: Math.max(0, prev.total - 1),
            active: deletingHospital.isActive
              ? Math.max(0, prev.active - 1)
              : prev.active,
          }
          : prev,
      );
      setDeletingHospital(null);
      setDeletePassword("");
      setDeleteReason("");
      setDeleteConfirmText("");
    } catch (err: any) {
      setDeleteError(err?.message || "Failed to delete hospital");
    } finally {
      setDeleteLoading(false);
    }
  };

  // ── Render ───────────────────────────────────────────────────────────────

  // First mount: show skeleton cards (matches Dashboard's pattern). Subsequent
  // searches keep the grid rendered and dim it instead.
  if (initialLoading) {
    return (
      <div className="relative min-h-[calc(100vh-4rem)] bg-surface-bg overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-16 w-96 h-96 rounded-full bg-primary-100/50 blur-3xl"
        />
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
          {/* Header — real heading + subtitle, not skeletonized */}
          <div className="mb-8 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
            <div>
              <h1 className="font-heading text-3xl sm:text-4xl font-bold tracking-tight text-neutral-900">
                Registered{" "}
                <span className="bg-gradient-primary bg-clip-text text-transparent">
                  Hospitals
                </span>
              </h1>
              <p className="mt-2 text-sm text-neutral-500 leading-relaxed">
                Manage and monitor every hospital in the system.
              </p>
            </div>
            {isAdmin && (
              <div className="h-11 w-44 bg-neutral-100 rounded-xl animate-pulse" />
            )}
          </div>

          {/* Stat cards skeleton */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="bg-surface-white rounded-2xl shadow-card border border-neutral-200 p-5 animate-pulse"
              >
                <div className="flex items-start justify-between mb-4">
                  <div className="h-4 w-20 bg-neutral-100 rounded" />
                  <div className="h-10 w-10 bg-neutral-100 rounded-xl" />
                </div>
                <div className="h-8 w-16 bg-neutral-100 rounded" />
              </div>
            ))}
          </div>

          {/* Search bar skeleton */}
          <div className="bg-surface-white rounded-2xl shadow-card border border-neutral-200 p-5 mb-6 animate-pulse">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="h-4 w-40 bg-neutral-100 rounded" />
              <div className="h-11 w-full sm:w-80 bg-neutral-100 rounded-xl" />
            </div>
          </div>

          {/* Card grid skeleton */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="bg-surface-white rounded-2xl border border-neutral-200 shadow-card overflow-hidden animate-pulse"
              >
                <div className="h-32 bg-neutral-100" />
                <div className="p-5 space-y-3">
                  <div className="h-5 w-3/4 bg-neutral-100 rounded" />
                  <div className="h-4 w-1/2 bg-neutral-100 rounded" />
                  <div className="h-4 w-2/3 bg-neutral-100 rounded" />
                  <div className="flex gap-2 pt-3 border-t border-neutral-100">
                    <div className="h-8 flex-1 bg-neutral-100 rounded-lg" />
                    <div className="h-8 flex-1 bg-neutral-100 rounded-lg" />
                    <div className="h-8 flex-1 bg-neutral-100 rounded-lg" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-surface-bg">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
        {/* Header */}
        <div className="mb-7 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
          <div>
            <h1 className="font-heading text-2xl sm:text-3xl font-semibold tracking-tight text-neutral-900">
              Registered Hospitals
            </h1>
            <p className="mt-1.5 text-sm text-neutral-500 leading-relaxed">
              Manage hospital accounts, access plans, and onboarding credentials.
            </p>
          </div>
          {isAdmin && (
            <button
              type="button"
              onClick={() => navigate("/register")}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-primary-600 hover:bg-primary-700 active:bg-primary-800 text-white text-sm font-medium rounded-xl transition-colors duration-150 motion-reduce:transition-none shrink-0"
            >
              <Plus className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
              Register Hospital
            </button>
          )}
        </div>

        {/* Stats */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
          <StatCard
            label="Total Hospitals"
            value={stats.totalCount}
            tone="primary"
            icon={<Building2 className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />}
          />
          <StatCard
            label="Active"
            value={stats.activeCount}
            tone="success"
            icon={<Check className="w-5 h-5" strokeWidth={2} aria-hidden="true" />}
          />
          <StatCard
            label="Added This Week"
            value={stats.recentCount}
            tone="primary"
            icon={<Clock className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />}
          />
        </div>

        {/* Search + count */}
        <div className="bg-surface-white rounded-xl border border-neutral-200 px-4 py-3.5 mb-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <p className="text-sm text-neutral-600 tabular-nums">
              Showing{" "}
              <span className="font-semibold text-neutral-900">
                {filteredHospitals.length}
              </span>{" "}
              of{" "}
              <span className="font-semibold text-neutral-900">
                {debouncedSearch ? filteredHospitals.length : stats.totalCount}
              </span>{" "}
              hospital{stats.totalCount !== 1 ? "s" : ""}
              {debouncedSearch && (
                <span className="text-neutral-500"> (matching “{debouncedSearch}”)</span>
              )}
            </p>
            <div className="relative">
              <Search
                className="w-4 h-4 text-neutral-400 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <input
                type="text"
                placeholder="Search by name, email, or phone…"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className={`${inputClass(false)} sm:w-80 pl-9 pr-10`}
              />
              {searching ? (
                <span
                  aria-label="Searching"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-primary-600 pointer-events-none"
                >
                  <Spinner variant="tri-ring" size="sm" />
                </span>
              ) : searchTerm ? (
                <button
                  type="button"
                  onClick={() => setSearchTerm("")}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md text-neutral-400 hover:text-neutral-600 hover:bg-neutral-100 flex items-center justify-center transition-colors duration-150"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>
        </div>

        {error && (
          <div className="mb-6">
            <ErrorMessage
              message={error}
              type="error"
              onClose={() => setError(null)}
            />
          </div>
        )}

        {/* Grid / empty */}
        {filteredHospitals.length === 0 ? (
          <div className="bg-surface-white rounded-2xl border border-neutral-200 px-6 py-14 text-center">
            <div className="w-12 h-12 rounded-xl bg-primary-50 border border-primary-100 text-primary-600 flex items-center justify-center mx-auto mb-4">
              <Building2 className="w-6 h-6" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <p className="font-heading text-base font-semibold text-neutral-900">
              No hospitals found
            </p>
            <p className="text-sm text-neutral-500 mt-1">
              {searchTerm
                ? "Try adjusting your search terms or clearing the filter."
                : "No hospitals registered yet."}
            </p>
            {isAdmin && !searchTerm && (
              <button
                type="button"
                onClick={() => navigate("/register")}
                className="mt-5 inline-flex items-center gap-2 px-4 py-2.5 bg-primary-600 hover:bg-primary-700 text-white text-sm font-medium rounded-xl transition-colors duration-150"
              >
                <Plus className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
                Register First Hospital
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredHospitals.map((h) => {
              const isOwn = h._id === hospital?._id;
              return (
                <div
                  key={h._id}
                  className="bg-surface-white rounded-2xl border border-neutral-200/90 shadow-card hover:shadow-card-hover hover:border-primary-300 transition-[border-color,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none flex flex-col justify-between overflow-hidden"
                >
                  <div>
                    {/* Identity header */}
                    <div className="p-5 pb-4 border-b border-neutral-100">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3.5 min-w-0">
                          <div className="w-12 h-12 rounded-xl bg-primary-50 border border-primary-100 flex items-center justify-center shrink-0 overflow-hidden">
                            {h.logoUrl && !isPlaceholderLogo(h.logoUrl) ? (
                              <img
                                src={h.logoUrl}
                                alt={h.hospitalName}
                                className="w-full h-full object-contain p-1"
                              />
                            ) : (
                              <span className="font-heading text-base font-semibold text-primary-700">
                                {getInitials(h.hospitalName) || "H"}
                              </span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <h3
                                className="font-heading text-base font-semibold text-neutral-900 truncate leading-tight"
                                title={h.hospitalName}
                              >
                                {h.hospitalName}
                              </h3>
                              {isOwn && (
                                <span className="shrink-0 px-1.5 py-0.5 text-[10px] font-semibold bg-primary-50 text-primary-700 border border-primary-100 rounded-md">
                                  You
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-xs text-neutral-500 tabular-nums">
                              Registered {formatShortDate(h.createdAt)}
                            </p>
                          </div>
                        </div>

                        <span
                          className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium ${
                            h.isActive
                              ? "bg-success/10 text-success"
                              : "bg-danger/10 text-danger"
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              h.isActive ? "bg-success" : "bg-danger"
                            }`}
                            aria-hidden="true"
                          />
                          {h.isActive ? "Active" : "Inactive"}
                        </span>
                      </div>

                      {/* Subscription / Access status */}
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        {h.role === "admin" ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-xs font-medium bg-primary-50 text-primary-700 border border-primary-100">
                            <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                            Admin · Unlimited Access
                          </span>
                        ) : h.subscriptionExpiresAt ? (
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 text-xs font-medium rounded-md border tabular-nums ${
                              h.subscriptionStatus === "expired"
                                ? "bg-danger/10 text-danger border-danger/20"
                                : h.subscriptionStatus === "grace_period" ||
                                    (h.daysRemaining !== null &&
                                      h.daysRemaining !== undefined &&
                                      h.daysRemaining <= 7)
                                  ? "bg-amber-50 text-amber-800 border-amber-200"
                                  : h.subscriptionType === "trial"
                                    ? "bg-primary-50 text-primary-700 border-primary-100"
                                    : "bg-neutral-100 text-neutral-700 border-neutral-200"
                            }`}
                          >
                            {h.subscriptionType === "trial" ? "Trial" : "Plan"} ·{" "}
                            {h.subscriptionStatus === "expired"
                              ? `Expired ${formatShortDate(h.subscriptionExpiresAt)}`
                              : h.subscriptionStatus === "grace_period"
                                ? "Grace Period"
                                : `Exp ${formatShortDate(h.subscriptionExpiresAt)}`}
                          </span>
                        ) : null}

                        {h.mustChangePassword && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-warning/10 text-warning border border-warning/25">
                            Pending first sign-in
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Details */}
                    <div className="p-5 py-4 space-y-2.5">
                      {h.authCode && (
                        <Detail
                          tone="primary"
                          icon={
                            <KeyRound
                              className="w-3.5 h-3.5 text-primary-600"
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                          }
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs text-neutral-500">Auth Code</span>
                            <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold tracking-[0.18em] tabular-nums text-primary-700 bg-primary-50 px-2 py-0.5 rounded">
                              {h.authCode}
                              <span
                                title="Permanent — never expires"
                                className="text-primary-600/80"
                              >
                                <Lock className="w-3 h-3" strokeWidth={2} aria-hidden="true" />
                              </span>
                            </span>
                          </div>
                        </Detail>
                      )}

                      {/* Total Patients hidden on frontend
                      <Detail
                        icon={
                          <Users
                            className="w-3.5 h-3.5 text-neutral-500"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                        }
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs text-neutral-500">Total Patients</span>
                          <span className="text-xs font-semibold tabular-nums text-neutral-900">
                            {(h.patientCount ?? 0).toLocaleString()}
                          </span>
                        </div>
                      </Detail>
                      */}

                      <Detail
                        icon={
                          <Mail
                            className="w-3.5 h-3.5 text-neutral-500"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                        }
                      >
                        <span className="block truncate text-neutral-700" title={h.email}>
                          {h.email}
                        </span>
                      </Detail>

                      <Detail
                        icon={
                          <Phone
                            className="w-3.5 h-3.5 text-neutral-500"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                        }
                      >
                        <span className="font-mono text-xs tabular-nums text-neutral-700">
                          {h.phone}
                        </span>
                      </Detail>

                      <Detail
                        align="start"
                        icon={
                          <MapPin
                            className="w-3.5 h-3.5 text-neutral-500"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                        }
                      >
                        <span className="line-clamp-2 text-neutral-600">
                          {h.address || "—"}
                        </span>
                      </Detail>

                      {/* Resend status */}
                      {resendMessage?.id === h._id && (
                        <div
                          className={`mt-2 text-xs px-3 py-2 rounded-lg border flex items-center gap-2 ${
                            resendMessage.ok
                              ? "bg-success/10 text-success border-success/20"
                              : "bg-danger/10 text-danger border-danger/20"
                          }`}
                        >
                          {resendMessage.ok ? (
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                          )}
                          <span>{resendMessage.text}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Footer */}
                  <div className="px-5 py-3 bg-neutral-50/70 border-t border-neutral-100 flex items-center justify-between gap-2">
                    <span className="text-xs text-neutral-500 tabular-nums">
                      Max {h.mobileSessionLimit ?? 2} device{(h.mobileSessionLimit ?? 2) !== 1 ? "s" : ""}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {isAdmin && (
                        <ActionButton
                          title={
                            h.mustChangePassword
                              ? "Resend welcome email with new temp password"
                              : "Re-deliver Auth Code email (password unchanged)"
                          }
                          onClick={() => setResendTarget(h)}
                          disabled={resendingId === h._id}
                          tone="warning"
                          loading={resendingId === h._id}
                          icon={<Mail className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />}
                        />
                      )}
                      <ActionButton
                        title="Edit hospital"
                        onClick={() => handleEditClick(h)}
                        tone="primary"
                        icon={<Pencil className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />}
                      />
                      {isAdmin && h.role !== "admin" && !isOwn && (
                        <ActionButton
                          title="Delete hospital (requires admin password)"
                          onClick={() => openDeleteModal(h)}
                          tone="danger"
                          icon={<Trash2 className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />}
                        />
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Load-more: server-side cursor pagination (TD-005) */}
        {nextCursor && (
          <div className="mt-6 flex justify-center">
            <button
              type="button"
              onClick={handleLoadMore}
              disabled={loadingMore}
              className="px-5 py-2.5 rounded-xl border border-neutral-200 bg-surface-white text-sm font-medium text-neutral-700 hover:border-primary-300 hover:bg-primary-50 transition-colors disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
            >
              {loadingMore ? (
                <>
                  <Spinner variant="heartbeat" size="sm" />
                  Loading…
                </>
              ) : (
                "Load more"
              )}
            </button>
          </div>
        )}

        {/* ── Resend confirmation ──────────────────────────────────── */}
        {resendTarget && (
          <ModalShell onClose={() => setResendTarget(null)}>
            <div className="px-6 pt-5 pb-4 border-b border-neutral-100 flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    resendTarget.mustChangePassword
                      ? "bg-warning/10 text-warning"
                      : "bg-primary-50 text-primary-600"
                  }`}
                >
                  <Mail className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                </div>
                <div>
                  <h3 className="font-heading text-base font-semibold text-neutral-900">
                    {resendTarget.mustChangePassword
                      ? "Resend Welcome Email?"
                      : "Resend Auth Code Email?"}
                  </h3>
                  <p className="text-xs text-neutral-500 mt-0.5 break-all">
                    To {resendTarget.email}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setResendTarget(null)}
                aria-label="Close"
                className="w-8 h-8 rounded-lg bg-neutral-100 hover:bg-neutral-200 flex items-center justify-center text-neutral-500 transition-colors duration-150 shrink-0"
              >
                <X className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
              </button>
            </div>

            <div className="p-6">
              <div
                className={`rounded-xl p-3.5 text-sm border ${
                  resendTarget.mustChangePassword
                    ? "bg-warning/10 border-warning/30 text-warning"
                    : "bg-primary-50 border-primary-100 text-primary-700"
                }`}
              >
                {resendTarget.mustChangePassword ? (
                  <div className="flex gap-2.5">
                    <AlertTriangle
                      className="w-4 h-4 mt-0.5 shrink-0"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                    <div>
                      A <strong>new temporary password</strong> will be
                      generated and the current one overwritten. The Auth Code
                      stays the same.
                    </div>
                  </div>
                ) : (
                  <div className="flex gap-2.5">
                    <ShieldCheck
                      className="w-4 h-4 mt-0.5 shrink-0"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                    <div>
                      The existing <strong>Auth Code</strong> will be
                      re-emailed. The hospital's password will{" "}
                      <strong>not</strong> be changed.
                    </div>
                  </div>
                )}
              </div>

              <div className="mt-5 flex gap-2.5">
                <button
                  type="button"
                  onClick={() => setResendTarget(null)}
                  className="flex-1 px-4 py-2.5 text-sm font-medium text-neutral-700 bg-surface-white border border-neutral-200 hover:bg-neutral-50 rounded-xl transition-colors duration-150"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleResendWelcome(resendTarget)}
                  className="flex-1 px-4 py-2.5 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 rounded-xl transition-colors duration-150"
                >
                  Yes, Resend
                </button>
              </div>
            </div>
          </ModalShell>
        )}

        {/* ── Edit modal ───────────────────────────────────────────── */}
        {editingHospital && (
          <ModalShell
            onClose={() => setEditingHospital(null)}
            maxWidthClass="sm:max-w-4xl"
          >
            {/* Sticky Header */}
            <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-neutral-100 bg-surface-white">
              <div>
                <h2 className="font-heading text-lg font-semibold text-neutral-900">
                  Edit Hospital
                </h2>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Update hospital identity, access plan, device quota, and logo.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingHospital(null)}
                aria-label="Close"
                className="w-8 h-8 rounded-lg text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 flex items-center justify-center transition-colors duration-150 shrink-0"
              >
                <X size={16} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>

            <form
              id="edit-hospital-form"
              onSubmit={handleEditSubmit}
              encType="multipart/form-data"
              className="flex flex-col"
            >
              {/* Scrollable Body */}
              <div className="px-6 py-5 bg-surface-bg/50 space-y-5 max-h-[calc(100vh-12rem)] overflow-y-auto">
                {editError && (
                  <ErrorMessage
                    message={editError}
                    type="error"
                    onClose={() => setEditError(null)}
                  />
                )}
                {editSuccess && (
                  <ErrorMessage
                    message={editSuccess}
                    type="success"
                    onClose={() => setEditSuccess(null)}
                  />
                )}

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                  {/* Top Left (span-8): Hospital Identity & Contact */}
                  <section className="lg:col-span-8 bg-surface-white rounded-2xl border border-neutral-200 shadow-card p-5 space-y-4">
                    <div className="flex items-center gap-2">
                      <Building2
                        size={16}
                        strokeWidth={1.75}
                        className="text-primary-600 shrink-0"
                        aria-hidden="true"
                      />
                      <h3 className="text-sm font-semibold text-neutral-900">
                        Hospital Identity &amp; Contact
                      </h3>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-neutral-700 mb-1.5">
                        Hospital Name <span className="text-danger">*</span>
                      </label>
                      <input
                        type="text"
                        value={editForm.hospitalName}
                        onChange={(e) =>
                          setEditForm({
                            ...editForm,
                            hospitalName: e.target.value,
                          })
                        }
                        className={inputClass(false)}
                        required
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-neutral-700 mb-1.5">
                          Email Address <span className="text-danger">*</span>
                        </label>
                        <input
                          type="email"
                          value={editForm.email}
                          onChange={(e) =>
                            setEditForm({ ...editForm, email: e.target.value })
                          }
                          className={inputClass(false)}
                          required
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-neutral-700 mb-1.5">
                          Phone Number <span className="text-danger">*</span>
                        </label>
                        <div className="flex">
                          <span className="inline-flex items-center px-3 rounded-l-xl border border-r-0 border-neutral-200 bg-surface-bg text-neutral-500 text-xs font-mono tabular-nums select-none">
                            +91
                          </span>
                          <input
                            type="tel"
                            inputMode="numeric"
                            value={editForm.phone}
                            onChange={(e) =>
                              setEditForm({
                                ...editForm,
                                phone: e.target.value
                                  .replace(/[^\d]/g, "")
                                  .slice(0, 10),
                              })
                            }
                            className={`${inputClass(false)} rounded-l-none font-mono tabular-nums`}
                            required
                            maxLength={10}
                          />
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-neutral-700 mb-1.5">
                        Address{" "}
                        <span className="text-neutral-500 font-normal">
                          (optional)
                        </span>
                      </label>
                      <input
                        type="text"
                        value={editForm.address}
                        onChange={(e) =>
                          setEditForm({ ...editForm, address: e.target.value })
                        }
                        placeholder="Street, city, state, PIN"
                        className={inputClass(false)}
                      />
                    </div>
                  </section>

                  {/* Top Right (span-4): Hospital Logo */}
                  <section className="lg:col-span-4 bg-surface-white rounded-2xl border border-neutral-200 shadow-card p-5 flex flex-col">
                    <div className="flex items-center gap-2 mb-4">
                      <ImageIcon
                        size={16}
                        strokeWidth={1.75}
                        className="text-primary-600 shrink-0"
                        aria-hidden="true"
                      />
                      <h3 className="text-sm font-semibold text-neutral-900">
                        Hospital Logo
                      </h3>
                      <span className="text-xs text-neutral-500 font-normal ml-auto">
                        Optional
                      </span>
                    </div>

                    <div className="flex-1 flex flex-col items-center justify-center p-5 bg-neutral-50/70 border border-neutral-200 rounded-xl text-center">
                      <div className="w-20 h-20 rounded-xl overflow-hidden border border-primary-100 bg-primary-50 flex items-center justify-center mb-3">
                        {logoPreview && !isPlaceholderLogo(logoPreview) ? (
                          <img
                            src={logoPreview}
                            alt="Logo Preview"
                            className="w-full h-full object-contain bg-surface-white p-1"
                          />
                        ) : (
                          <span className="font-heading text-xl font-semibold text-primary-700">
                            {getInitials(
                              editForm.hospitalName ||
                                editingHospital.hospitalName,
                            ) || "H"}
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-medium text-neutral-900 truncate max-w-full">
                        {logoFile
                          ? logoFile.name
                          : logoPreview && !isPlaceholderLogo(logoPreview)
                            ? "Current logo"
                            : "No logo uploaded"}
                      </p>
                      <p className="text-[11px] text-neutral-500 mt-0.5 mb-3 leading-relaxed">
                        PNG, JPG, GIF, or WebP up to 2 MB.
                      </p>
                      <div className="flex items-center gap-2">
                        <label className="cursor-pointer inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-primary-700 bg-primary-50 border border-primary-100 rounded-lg hover:bg-primary-100 active:scale-[0.98] transition-[background-color,transform] duration-150">
                          <Upload size={13} strokeWidth={1.75} aria-hidden="true" />
                          <span>
                            {logoPreview && !isPlaceholderLogo(logoPreview)
                              ? "Change Logo"
                              : "Upload Logo"}
                          </span>
                          <input
                            type="file"
                            onChange={handleLogoChange}
                            accept="image/jpeg,image/png,image/gif,image/webp"
                            className="sr-only"
                          />
                        </label>
                        {logoFile && (
                          <button
                            type="button"
                            onClick={() => {
                              setLogoFile(null);
                              setLogoPreview(
                                editingHospital.logoUrl &&
                                  !isPlaceholderLogo(editingHospital.logoUrl)
                                  ? editingHospital.logoUrl
                                  : null,
                              );
                            }}
                            className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-neutral-500 hover:text-danger rounded-lg hover:bg-white transition-colors duration-150"
                          >
                            <Trash2 size={13} strokeWidth={1.5} aria-hidden="true" />
                            <span>Reset</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </section>

                  {/* Full Width Bottom Row: Access Plan & Device Quota */}
                  <section className="lg:col-span-12 bg-surface-white rounded-2xl border border-neutral-200 shadow-card p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <CreditCard
                          size={16}
                          strokeWidth={1.75}
                          className="text-primary-600 shrink-0"
                          aria-hidden="true"
                        />
                        <h3 className="text-sm font-semibold text-neutral-900">
                          Access Plan &amp; Device Quota
                        </h3>
                      </div>

                      {editingHospital.role !== "admin" && (
                        <div className="flex flex-wrap gap-1.5">
                          {[
                            { label: "+15 Days", days: 15 },
                            { label: "+1 Month", months: 1 },
                            { label: "+1 Year", years: 1 },
                          ].map((preset) => (
                            <button
                              key={preset.label}
                              type="button"
                              onClick={() => {
                                const today = new Date();
                                const current = editForm.subscriptionExpiresAt
                                  ? new Date(`${editForm.subscriptionExpiresAt}T00:00:00+05:30`)
                                  : today;
                                const base = current > today ? current : today;
                                if (preset.days) base.setDate(base.getDate() + preset.days);
                                if (preset.months) base.setMonth(base.getMonth() + preset.months);
                                if (preset.years) base.setFullYear(base.getFullYear() + preset.years);
                                const nextExpiry = base.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
                                setEditForm({
                                  ...editForm,
                                  subscriptionExpiresAt: nextExpiry,
                                  gracePeriodEndsAt:
                                    editForm.gracePeriodEndsAt && editForm.gracePeriodEndsAt < nextExpiry
                                      ? ""
                                      : editForm.gracePeriodEndsAt,
                                });
                              }}
                              className="px-2.5 py-1 text-[11px] font-medium rounded-lg bg-surface-bg border border-neutral-200 text-primary-700 hover:bg-primary-50 active:scale-[0.98] transition-[background-color,transform] duration-150"
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {editingHospital.role === "admin" ? (
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                        <div className="sm:col-span-8 bg-primary-50/60 border border-primary-100 rounded-xl p-3.5 flex items-center justify-between gap-3">
                          <div>
                            <span className="text-xs font-semibold text-neutral-900 block">
                              Admin Account · Unlimited Access
                            </span>
                            <p className="text-xs text-neutral-600 mt-0.5">
                              System administrators have lifetime access and are exempt from subscriptions.
                            </p>
                          </div>
                          <span className="shrink-0 inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-surface-white text-primary-700 border border-primary-200">
                            No Expiry
                          </span>
                        </div>
                        <div className="sm:col-span-4">
                          <label className="block text-xs font-medium text-neutral-700 mb-1.5">
                            Mobile Device Limit{" "}
                            <span className="text-neutral-500 font-normal">
                              (1–50, default 2)
                            </span>
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={50}
                            step={1}
                            value={editForm.mobileSessionLimit}
                            onChange={(e) =>
                              setEditForm({
                                ...editForm,
                                mobileSessionLimit: e.target.value,
                              })
                            }
                            className={`${inputClass(false)} font-mono tabular-nums`}
                            placeholder="2"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-start">
                          <div>
                            <span className="block text-xs font-medium text-neutral-700 mb-1.5">
                              Plan Type
                            </span>
                            <div
                              role="group"
                              aria-label="Plan type"
                              className="grid grid-cols-2 gap-1 p-1 bg-primary-50/70 rounded-xl border border-primary-100"
                            >
                              {(
                                [
                                  { value: "subscription", label: "Plan" },
                                  { value: "trial", label: "Trial" },
                                ] as const
                              ).map((opt) => {
                                const isAlreadyOnPlan = editingHospital.subscriptionType !== "trial";
                                const disabled = opt.value === "trial" && isAlreadyOnPlan;
                                const active = editForm.subscriptionType === opt.value;
                                return (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    aria-pressed={active}
                                    disabled={disabled}
                                    title={
                                      disabled
                                        ? "Hospitals on a subscription plan cannot revert to trial"
                                        : undefined
                                    }
                                    onClick={() => {
                                      if (disabled) return;
                                      setEditForm({
                                        ...editForm,
                                        subscriptionType: opt.value,
                                      });
                                    }}
                                    className={`h-8 rounded-lg text-xs font-medium transition-[background-color,color,box-shadow] duration-150 ${
                                      disabled
                                        ? "text-neutral-400 opacity-50 cursor-not-allowed"
                                        : active
                                          ? "bg-surface-white text-primary-700 shadow-card"
                                          : "text-neutral-500 hover:text-primary-700"
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                );
                              })}
                            </div>
                            {editingHospital.subscriptionType !== "trial" && (
                              <p className="mt-1.5 text-[11px] text-neutral-500 leading-tight">
                                Active plans cannot revert to trial.
                              </p>
                            )}
                          </div>

                          <div>
                            <label className="block text-xs font-medium text-neutral-700 mb-1.5">
                              Mobile Device Limit{" "}
                              <span className="text-neutral-500 font-normal">
                                (1–50)
                              </span>
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={50}
                              step={1}
                              value={editForm.mobileSessionLimit}
                              onChange={(e) =>
                                setEditForm({
                                  ...editForm,
                                  mobileSessionLimit: e.target.value,
                                })
                              }
                              className={`${inputClass(false)} font-mono tabular-nums`}
                              placeholder="2"
                            />
                          </div>

                          <div>
                            <label className="block text-xs font-medium text-neutral-700 mb-1.5">
                              Expiry Date
                            </label>
                            <input
                              type="date"
                              value={editForm.subscriptionExpiresAt}
                              onChange={(e) => {
                                const nextExpiry = e.target.value;
                                setEditForm({
                                  ...editForm,
                                  subscriptionExpiresAt: nextExpiry,
                                  gracePeriodEndsAt:
                                    editForm.gracePeriodEndsAt &&
                                    nextExpiry &&
                                    editForm.gracePeriodEndsAt < nextExpiry
                                      ? ""
                                      : editForm.gracePeriodEndsAt,
                                });
                              }}
                              className={`${inputClass(false)} font-mono tabular-nums`}
                            />
                          </div>

                          <div>
                            <label className="block text-xs font-medium text-neutral-700 mb-1.5">
                              Grace Period End
                            </label>
                            <input
                              type="date"
                              min={editForm.subscriptionExpiresAt || undefined}
                              value={editForm.gracePeriodEndsAt}
                              onChange={(e) =>
                                setEditForm({ ...editForm, gracePeriodEndsAt: e.target.value })
                              }
                              className={`${inputClass(false)} font-mono tabular-nums`}
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-neutral-700 mb-1.5">
                            Payment / Renewal Notes
                          </label>
                          <input
                            type="text"
                            maxLength={500}
                            placeholder="e.g., Bank transfer ref #12345 - 1 year renewal"
                            value={editForm.subscriptionNotes}
                            onChange={(e) =>
                              setEditForm({ ...editForm, subscriptionNotes: e.target.value })
                            }
                            className={inputClass(false)}
                          />
                        </div>
                      </div>
                    )}
                  </section>
                </div>
              </div>

              {/* Sticky Footer: Account Status + Actions */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-6 py-4 bg-surface-white border-t border-neutral-100">
                <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    id="isActive"
                    checked={editForm.isActive}
                    onChange={(e) =>
                      setEditForm({ ...editForm, isActive: e.target.checked })
                    }
                    className="w-4 h-4 text-primary-600 border-neutral-300 rounded focus:ring-2 focus:ring-primary-100"
                  />
                  <span className="text-xs text-neutral-600">
                    <span className="font-semibold text-neutral-900">
                      Account active
                    </span>{" "}
                    — allow web &amp; mobile sign-in
                  </span>
                </label>

                <div className="flex items-center justify-end gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setEditingHospital(null)}
                  disabled={editLoading}
                  className="h-9 px-4 text-xs font-medium text-neutral-700 bg-surface-white border border-neutral-200 rounded-full hover:bg-neutral-50 active:scale-[0.98] transition-[background-color,transform] duration-150 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editLoading}
                  className="h-9 px-5 inline-flex items-center justify-center gap-1.5 text-xs font-medium text-white bg-primary-600 hover:bg-primary-700 active:scale-[0.98] rounded-full transition-[background-color,transform,opacity] duration-150 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {editLoading ? (
                    <>
                      <Spinner variant="heartbeat" size="sm" />
                      <span>Updating…</span>
                    </>
                  ) : (
                    <>
                      <Check size={14} strokeWidth={2} aria-hidden="true" />
                      <span>Update Hospital</span>
                    </>
                  )}
                </button>
                </div>
              </div>
            </form>
          </ModalShell>
        )}

        {/* ── Admin Force-Delete modal ─────────────────────────────── */}
        {deletingHospital && (
          <ModalShell onClose={closeDeleteModal}>
            <div className="p-6">
              <div className="flex items-start justify-between mb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-danger/10 text-danger flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-5 h-5" strokeWidth={2} aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="font-heading text-lg font-semibold text-neutral-900">
                      Permanently Delete Hospital?
                    </h2>
                    <p className="text-xs text-neutral-500 mt-0.5">
                      This action cannot be undone
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeDeleteModal}
                  disabled={deleteLoading}
                  aria-label="Close"
                  className="w-8 h-8 rounded-lg bg-neutral-100 hover:bg-neutral-200 flex items-center justify-center text-neutral-500 transition-colors duration-150 disabled:opacity-50"
                >
                  <X className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
                </button>
              </div>

              <div className="bg-danger/10 border border-danger/20 rounded-xl p-3 mb-4 text-sm text-danger">
                You are about to delete{" "}
                <span className="font-semibold">
                  {deletingHospital.hospitalName}
                </span>{" "}
                ({deletingHospital.email}). All sessions will be revoked and
                personal data scrubbed. The audit log is preserved.
              </div>

              {deleteError && (
                <div className="mb-3">
                  <ErrorMessage
                    message={deleteError}
                    type="error"
                    onClose={() => setDeleteError(null)}
                  />
                </div>
              )}

              <form onSubmit={handleForceDelete} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-neutral-700 mb-1.5">
                    Reason <span className="text-danger">*</span>
                  </label>
                  <textarea
                    value={deleteReason}
                    onChange={(e) => setDeleteReason(e.target.value)}
                    rows={3}
                    maxLength={1000}
                    placeholder="Why is this hospital being force-deleted? (min 10 chars; written to audit log)"
                    className={`${inputClass(false, true)} resize-none`}
                    required
                    disabled={deleteLoading}
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-neutral-700 mb-1.5">
                    Your Admin Password <span className="text-danger">*</span>
                  </label>
                  <input
                    type="password"
                    value={deletePassword}
                    onChange={(e) => setDeletePassword(e.target.value)}
                    autoComplete="current-password"
                    placeholder="Re-enter your password"
                    className={inputClass(false, true)}
                    required
                    disabled={deleteLoading}
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-neutral-700 mb-1.5">
                    Type{" "}
                    <span className="font-mono font-bold text-danger">
                      DELETE
                    </span>{" "}
                    to confirm
                  </label>
                  <input
                    type="text"
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    className={`${inputClass(false, true)} font-mono tracking-[0.25em]`}
                    required
                    disabled={deleteLoading}
                  />
                </div>

                <div className="flex gap-3 pt-2">
                  <button
                    type="button"
                    onClick={closeDeleteModal}
                    disabled={deleteLoading}
                    className="flex-1 px-4 py-2.5 text-sm font-semibold text-neutral-700 bg-surface-bg border border-neutral-200 rounded-xl hover:bg-neutral-100 transition-colors disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={
                      deleteLoading || deleteConfirmText.trim() !== "DELETE"
                    }
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-danger rounded-xl hover:bg-danger/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed shadow-[0_6px_16px_-4px_rgba(239,68,68,0.35)]"
                  >
                    {deleteLoading ? (
                      <>
                        <Spinner variant="heartbeat" size="sm" />
                        Deleting…
                      </>
                    ) : (
                      "Permanently Delete"
                    )}
                  </button>
                </div>
              </form>
            </div>
          </ModalShell>
        )}
      </div>
    </div>
  );
};

// ── Helpers ────────────────────────────────────────────────────────────────

const StatCard: React.FC<{
  label: string;
  value: number;
  tone: "primary" | "success";
  icon: React.ReactNode;
}> = ({ label, value, tone, icon }) => (
  <div className="bg-surface-white rounded-xl border border-neutral-200 px-5 py-4 shadow-card">
    <div className="flex items-center gap-3.5">
      <div
        className={`shrink-0 flex items-center justify-center w-10 h-10 rounded-lg border ${
          tone === "success"
            ? "bg-success/10 text-success border-success/20"
            : "bg-primary-50 text-primary-600 border-primary-100"
        }`}
      >
        {icon}
      </div>
      <div>
        <p className="text-xs font-medium text-neutral-500">{label}</p>
        <p className="mt-0.5 text-2xl font-heading font-semibold text-neutral-900 tabular-nums">
          {value}
        </p>
      </div>
    </div>
  </div>
);

const Detail: React.FC<{
  icon: React.ReactNode;
  tone?: "neutral" | "primary";
  align?: "center" | "start";
  children: React.ReactNode;
}> = ({ icon, tone = "neutral", align = "center", children }) => (
  <div
    className={`flex gap-2.5 text-sm text-neutral-600 ${
      align === "start" ? "items-start" : "items-center"
    }`}
  >
    <div
      className={`shrink-0 w-7 h-7 rounded-md flex items-center justify-center ${
        tone === "primary" ? "bg-primary-50" : "bg-neutral-100"
      } ${align === "start" ? "mt-0.5" : ""}`}
    >
      {icon}
    </div>
    <div className="min-w-0 flex-1">{children}</div>
  </div>
);

const ActionButton: React.FC<{
  title: string;
  onClick: () => void;
  disabled?: boolean;
  tone: "primary" | "warning" | "danger";
  icon: React.ReactNode;
  loading?: boolean;
}> = ({ title, onClick, disabled, tone, icon, loading }) => {
  const tones: Record<string, string> = {
    primary: "text-primary-700 bg-primary-50 hover:bg-primary-100",
    warning: "text-warning bg-warning/10 hover:bg-warning/20",
    danger: "text-danger bg-danger/10 hover:bg-danger/20",
  };
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center justify-center w-9 h-9 rounded-lg transition-colors disabled:opacity-60 disabled:cursor-wait ${tones[tone]}`}
    >
      {loading ? <Spinner variant="heartbeat" size="xs" /> : icon}
    </button>
  );
};

const ModalShell: React.FC<{
  onClose: () => void;
  maxWidthClass?: string;
  children: React.ReactNode;
}> = ({ onClose, maxWidthClass = "sm:max-w-md", children }) =>
    // Portal to body so the backdrop can't be trapped by a page-level stacking
    // context (CLAUDE.md §8 — same rule HospitalProfileModal and ConfirmDialog follow).
    createPortal(
      <div
        className="fixed inset-0 z-[100] overflow-y-auto"
        role="dialog"
        aria-modal="true"
      >
        <div
          className="fixed inset-0 bg-neutral-900/60 backdrop-blur-sm"
          onClick={onClose}
        />
        <div className="flex min-h-full items-end justify-center p-4 sm:items-center sm:p-6">
          <div
            className={`relative w-full ${maxWidthClass} bg-surface-white rounded-2xl shadow-modal ring-1 ring-neutral-200 overflow-hidden animate-scale-in`}
            onClick={(e) => e.stopPropagation()}
          >
            {children}
          </div>
        </div>
      </div>,
      document.body,
    );

export default HospitalsList;
