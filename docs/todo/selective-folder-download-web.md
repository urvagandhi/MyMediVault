# Selective Folder Download (Web) — Implementation Plan & Edge Cases

## 1. Goal

Allow hospital users on the **web** (mobile will be updated separately later) to **choose which folders to include** when downloading a patient's records, for both:
- **Download as PDF** (`One merged PDF` or `One PDF per folder` as ZIP)
- **Download All ZIP** (original files bundled in a ZIP)

Instead of blindly downloading every folder (or only prompting for folder selection when a ZIP exceeds 10 MB), the user is always presented with a clean folder-selection UI where:
1. All folders that contain at least one document (`files.length > 0`) are **pre-selected** by default.
2. Folders with **0 documents** (`files.length === 0`) are **disabled** (unchecked, unclickable, visually muted).
3. A **Select All / Deselect All** button lets the user toggle all non-empty folders in one click.
4. Folders are displayed in a **2-column grid** (`2 folders per row`, so the 10 default folders render as `5 | 5` rows).
5. Any **custom / user-created folders** in `patient.folders` appear dynamically alongside the default 10 folders.

---

## 2. Current State vs. Target Flow

### Current State
- **PDF (`PatientDetails.tsx` → `PdfModeModal.tsx` → `POST /api/patients/:patientId/download/pdf`):**
  - `PdfModeModal` only asks for `mode` (`"merged"` | `"per-folder"`).
  - `downloadAllPdf` in `backend/src/controllers/patient.controller.js` always processes all `patient.folders.filter((f) => f.files.length > 0)`.
- **ZIP (`PatientDetails.tsx` → `POST /api/patients/:patientId/download/zip`):**
  - `handleDownloadAllZip` currently triggers `triggerZipDownload()` directly with `{}` (all folders).
  - The old `zipSizeCheck` + `ZipSizeModal` flow is commented out in `PatientDetails.tsx`.
  - `downloadAllZip` on the backend **already accepts** `selectedFolders` (or `folders`) in `req.body`.

### Target Flow
1. **User clicks "Download All PDF":**
   - Opens `PdfModeModal` containing:
     - **Folder Selection Grid** (2 columns, Select All / Deselect All, non-empty pre-selected, empty disabled).
     - **PDF Mode Selector** (`One merged PDF` vs `One PDF per folder`).
   - Clicking **Download** sends `{ mode, selectedFolders }` to `POST /api/patients/:patientId/download/pdf`.
2. **User clicks "Download All ZIP":**
   - Opens the ZIP folder-selection modal (reusing the same folder-selection grid) so the user can uncheck any folders they don't need.
   - Clicking **Download** sends `{ selectedFolders }` to `POST /api/patients/:patientId/download/zip`.

---

## 3. Proposed Changes

### 3.1 Frontend

#### A. Shared Folder Selection Grid (Recommended)
Extract a reusable `FolderSelectionGrid` component (or place inside `frontend/src/components/FolderSelectionGrid.tsx`) used by both the PDF modal and the ZIP modal so selection logic, styling, and empty-folder handling stay identical:

- **Props:**
  - `folders: Folder[]` (directly from `patient.folders`)
  - `selectedFolders: string[]`
  - `onChange: (selected: string[]) => void`
- **Derived values:**
  - `nonEmptyFolders = folders.filter((f) => f.files.length > 0)`
  - `allSelected = nonEmptyFolders.length > 0 && selectedFolders.length === nonEmptyFolders.length`
- **Header bar:**
  - Left: Label showing selection count, e.g., `Folders (${selectedFolders.length} of ${nonEmptyFolders.length} selected)`.
  - Right: **Select All** / **Deselect All** button (`type="button"`):
    - When `allSelected` is `true` → sets `selectedFolders` to `[]` (label: `"Deselect All"`).
    - Otherwise → sets `selectedFolders` to `nonEmptyFolders.map((f) => f.name)` (label: `"Select All"`).
    - Disabled if `nonEmptyFolders.length === 0`.
- **2-Column Grid (`grid grid-cols-2 gap-2.5 max-h-60 overflow-y-auto pr-1`):**
  - Renders `folders.map(...)` dynamically (covers the 10 default folders in `5 | 5` layout + any custom folders created by the user).
  - Each folder tile:
    - `<label>` with checkbox (`checked={isSelected}`, `disabled={isEmpty}`).
    - Folder name (`capitalize`, `truncate` with `title={folder.name}` for long custom names).
    - File count (`${folder.files.length} file(s)` or `"No files"` when empty).
    - Visual states:
      - **Selected:** highlighted border/background (e.g. `border-blue-500 bg-blue-50/60`).
      - **Unselected (non-empty):** neutral border (`border-gray-200 hover:border-gray-300`).
      - **Empty (`files.length === 0`):** `opacity-50 cursor-not-allowed bg-gray-50 border-gray-200`.

#### B. Update `frontend/src/components/PdfModeModal.tsx`
- **New Props:**
  - `folders: Folder[]`
  - `onConfirm: (mode: PdfMode, selectedFolders: string[]) => void`
- **Pre-selection on Open:**
  - `useEffect` watching `[isOpen, folders]`: whenever `isOpen` becomes `true`, initialize `selectedFolders` to `folders.filter((f) => f.files.length > 0).map((f) => f.name)`.
- **Layout:**
  - Widen modal container from `max-w-md` to `max-w-lg` (or `max-w-xl`) so 2 columns of folders fit cleanly without cramped text.
  - Render `FolderSelectionGrid` first, followed by the `One merged PDF` / `One PDF per folder` option cards.
  - Disable the **Download** button when `loading || selectedFolders.length === 0`.
  - Pass `(selectedMode, selectedFolders)` to `onConfirm`.

#### C. ZIP Folder Selection Modal (`ZipSizeModal.tsx` or `ZipDownloadModal.tsx`)
- Either update `ZipSizeModal.tsx` or add a dedicated `ZipDownloadModal.tsx` using `FolderSelectionGrid`:
  - Title: `"Download as ZIP"` (with subtitle `"Select the folders you want to include in the archive."`).
  - Pre-selects all non-empty folders on open (`useEffect` on `[isOpen, folders]`).
  - Disables empty folders and disables **Download** when `selectedFolders.length === 0`.
  - On confirm, calls `triggerZipDownload(selectedFolders)`.

#### D. Update `frontend/src/pages/PatientDetails.tsx`
- Add `zipDownloadModal` boolean state (or reuse `zipModal` state).
- **`handleDownloadAllZip`:** Open the ZIP folder-selection modal instead of immediately calling `triggerZipDownload()`.
- **`triggerPdfDownload(mode, selectedFolders)`:**
  - Send `{ mode, selectedFolders }` in `api.postBlob(`/patients/${patientId}/download/pdf`, { mode, selectedFolders }, ...)`.
- **Pass `folders={patient.folders}`** to both `PdfModeModal` and the ZIP modal.

---

### 3.2 Backend

#### A. `backend/src/controllers/patient.controller.js` — `downloadAllPdf`
1. **Parse `selectedFolders` from `req.body` (and `req.query` for `GET` alias):**
   ```js
   const { mode, selectedFolders, folders } = req.body || {};
   const rawSelection =
     Array.isArray(selectedFolders) && selectedFolders.length > 0
       ? selectedFolders
       : Array.isArray(folders) && folders.length > 0
         ? folders
         : typeof req.query?.selectedFolders === "string" && req.query.selectedFolders.trim()
           ? req.query.selectedFolders.split(",").map((s) => s.trim()).filter(Boolean)
           : null;
   ```
   *(If `selectedFolders` is explicitly sent as an empty array `[]`, return `400` immediately rather than falling back to all folders.)*

2. **Filter `foldersWithFiles`:**
   ```js
   const selectedSet = rawSelection
     ? new Set(rawSelection.map((name) => String(name).toLowerCase()))
     : null;

   const foldersWithFiles = patient.folders.filter(
     (f) => f.files.length > 0 && (!selectedSet || selectedSet.has(f.name.toLowerCase())),
   );

   if (foldersWithFiles.length === 0) {
     return res.status(400).json({
       success: false,
       message: "No non-empty folders selected for PDF download.",
     });
   }
   ```

3. **Audit Logging:**
   - Update `logAudit(hospitalId, "PATIENT_EXPORT_PDF", req, { patientId, mode: mode || "merged", selectedFolders: rawSelection || "all" })`.

4. **Compression Service (`USE_COMPRESSION=true`):**
   - Both `per-folder` (`mapWithConcurrency(foldersWithFiles, ...)`) and `merged` (`folderMap = foldersWithFiles.map(...)`) already derive their payloads from `foldersWithFiles`, so no changes are required inside `compression-service`.

#### B. `backend/src/controllers/patient.controller.js` — `downloadAllZip`
- `downloadAllZip` already filters `patient.folders` using `selectedFolders` / `folders`.
- **Guardrail to add:**
  - If `req.body?.selectedFolders` is explicitly an empty array `[]`, return `400` instead of treating it as "all folders".
  - After filtering `foldersToInclude.filter((f) => f.files.length > 0)`, if `zipFolders.length === 0`, return `400` (`"No non-empty folders selected for ZIP download."`) before calling `compressionService.downloadPatientZip`.

#### C. `backend/src/services/pdf.service.js` — Fallback Path (`USE_COMPRESSION=false`)
- Update `generatePatientPdfMerged(patient, res, selectedFolders = null)` and `generatePatientPdfPerFolder(patient, res, selectedFolders = null)` to filter `patient.folders` by `selectedFolders` (case-insensitive) when provided, matching `zipService.generatePatientZip(patient, res, selectedFolders = null)`.
- Pass `rawSelection` from `downloadAllPdf` when `USE_COMPRESSION` is `false`.

---

## 4. Edge Cases Checklist

1. **Empty Folders (`files.length === 0`):**
   - Rendered in the grid so the user sees the full folder structure, but checkbox is `disabled`, unchecked, and excluded from `Select All`.
   - Even if a stale client sends an empty folder name in `selectedFolders`, the backend filters `f.files.length > 0` so empty folders are never processed.

2. **Custom / User-Created Folders:**
   - Rendered dynamically from `patient.folders` (never from a hardcoded 10-folder list).
   - If a user creates a new folder and uploads files to it, it appears in the grid and is pre-selected; if they create an empty folder, it appears disabled.
   - Long custom folder names should use `truncate` + `title={folder.name}` so the 2-column grid stays aligned.

3. **Zero Folders Selected:**
   - If the user clicks **Deselect All** (or unchecks every folder), the **Download** button is disabled (`selectedFolders.length === 0`).
   - Backend also rejects an explicit `selectedFolders: []` or a selection that matches 0 non-empty folders with HTTP `400`.

4. **All Patient Folders Empty:**
   - Both **Download All PDF** and **Download All ZIP** buttons on `PatientDetails.tsx` are already disabled when `hasNoFiles` is true.

5. **Stale State Between Opens / Uploads / Deletions:**
   - The modal must reset `selectedFolders` via `useEffect` every time `isOpen` transitions to `true` (using the latest `patient.folders`), so newly uploaded files or newly created/deleted folders are accurately reflected.

6. **Single Folder Selected in `per-folder` PDF Mode:**
   - Selecting 1 folder with `"One PDF per folder"` still returns a `.zip` containing that 1 folder's PDF (matching the UI description *"downloaded together as a ZIP"* and `PatientDetails.tsx` filename logic `const ext = mode === "per-folder" ? "zip" : "pdf"`).

7. **Case-Insensitive Matching & Special Characters:**
   - Backend compares `f.name.toLowerCase()` against `selectedFolders` (matching `downloadAllZip` behavior) so casing differences never cause missed folders.

8. **Backward Compatibility (Mobile / Direct API):**
   - When `selectedFolders` is omitted (`undefined` / `null`), `downloadAllPdf` and `downloadAllZip` default to **all non-empty folders**, so the existing Android app continues working untouched until mobile UI is updated later.

9. **Folder-Level Failure Reporting:**
   - In `per-folder` PDF mode, if compression fails on one of the selected folders, `downloadAllPdf` already attaches `error.folderName`, and `PatientDetails.tsx` displays `"Download failed for folder \"<name>\""` via `getDownloadErrorContext`.

---

## 5. Verification Plan (When Implementing)

1. **Web UI:**
   - Patient with mix of non-empty and empty default folders → open PDF & ZIP modals → verify 2-column `5 | 5` layout, non-empty pre-selected, empty disabled.
   - Click **Deselect All** → verify all checkboxes clear and **Download** is disabled; click **Select All** → verify only non-empty folders are checked.
   - Create a custom folder (both empty and with a file) → verify it appears in the modal grid with correct enabled/disabled state.
   - Uncheck some folders and download:
     - PDF `merged` → verify resulting PDF only contains section headers/pages for selected folders.
     - PDF `per-folder` → verify resulting ZIP only contains PDFs for selected folders.
     - ZIP → verify resulting ZIP only contains selected folders.
2. **Backend / API:**
   - `POST /api/patients/:id/download/pdf` with `{ mode: "merged", selectedFolders: [...] }`, `{ mode: "per-folder", selectedFolders: [...] }`, `{ selectedFolders: [] }` (expect `400`), and `{}` (omitted, expect all non-empty folders).
   - `POST /api/patients/:id/download/zip` with `{ selectedFolders: [] }` (expect `400`) and subset of folders.
