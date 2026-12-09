# Per-Hospital Mobile Device Limit — Implementation Plan & Edge Cases

## 1. Goal

Replace the single global mobile session limit (`config.MOBILE_SESSION_LIMIT`, currently `2`) with a **per-hospital configurable limit** (`mobileSessionLimit`) that:
- Can be set by a super-admin during **Hospital Registration** (`POST /api/auth/register-hospital`).
- Can be edited later by a super-admin in the **Hospitals directory** (`PUT /api/hospitals/:id`).
- Falls back to `config.MOBILE_SESSION_LIMIT` (`2` in production) when unset (`null` / `undefined`).

---

## 2. How Per-Hospital Tracking & Eviction Works

Mobile sessions are already scoped by `hospitalId` in the `Session` collection (`backend/src/models/Session.js`), with a compound unique index on `(hospitalId, deviceId)`.

When a mobile client logs in (`x-client-type` includes `"Android"` or biometric login), `createSession()` in `backend/src/services/token.service.js` enforces the limit in two steps:

1. **Query active mobile sessions for that hospital only** (oldest first):
   ```js
   const activeMobile = await Session.find({
     hospitalId,
     isMobile: true,
     isActive: true,
     expiresAt: { $gt: new Date() },
   })
     .sort({ createdAt: 1, _id: 1 })
     .select("_id userAgent")
     .lean();
   ```
2. **Evict oldest session(s) if at or above the hospital's `limit`:**
   ```js
   const toRevokeCount = Math.max(0, activeMobile.length - (limit - 1));
   ```
   - **Hospital A (`limit = 3`):**
     - Devices 1, 2, 3 log in → `toRevokeCount = 0` → all 3 remain active.
     - Device 4 logs in → `activeMobile.length = 3`, `3 - (3 - 1) = 1` → **Device 1 (oldest)** is marked `isActive: false`, `revokedReason: "SESSION_LIMIT_EXCEEDED"`, and receives a push notification + email. Devices 2, 3, 4 remain active.
   - **Hospital B (`limit = 2`):**
     - Device 3 logs in → `2 - (2 - 1) = 1` → **Device 1 (oldest)** is logged out. Devices 2, 3 remain active.

---

## 3. Proposed Changes

### 3.1 Data Model (`backend/src/models/Hospital.js`)
Add an optional `mobileSessionLimit` field:
```js
// Per-hospital concurrent mobile device limit. null = use global config.MOBILE_SESSION_LIMIT.
mobileSessionLimit: {
  type: Number,
  min: 1,
  max: 50,
  default: null,
},
```
Add a small shared helper (e.g. in `token.service.js` or `utils/sessionLimit.js`):
```js
export const resolveMobileSessionLimit = (hospital) => {
  const raw = hospital?.mobileSessionLimit;
  if (Number.isInteger(raw) && raw >= 1) return raw;
  return config.MOBILE_SESSION_LIMIT;
};
```

### 3.2 Backend Endpoints & Services

| File | Change |
| :--- | :--- |
| `backend/src/routes/auth.routes.js` | Validate optional `mobileSessionLimit` on `POST /api/auth/register-hospital` (integer `1..50`, or empty/`null`). |
| `backend/src/controllers/auth.controller.js` (`registerHospital`) | Parse `mobileSessionLimit` from `req.body`; store `null` if omitted/empty, or the validated integer. |
| `backend/src/controllers/auth.controller.js` (`registerSelfService`) | Keep `mobileSessionLimit: null` (self-registered hospitals should not choose their own limit; they use the global default). |
| `backend/src/controllers/hospitals.controller.js` (`updateHospital`) | Allow **admin only** (`!req.isSelf`) to update `hospital.mobileSessionLimit`. Include `mobileSessionLimit` in `preChange` snapshot and audit log diff (`PROFILE_PATCHED`). |
| `backend/src/controllers/hospitals.controller.js` (`updateMyProfile`) | **Do not** accept `mobileSessionLimit` on `PATCH /api/hospitals/me` (hospitals cannot raise their own limit). |
| `backend/src/services/token.service.js` (`createSession`) | When `isMobile` is `true`, fetch `Hospital.findById(hospitalId).select("mobileSessionLimit").lean()` and use `resolveMobileSessionLimit(hospital)` for both pre-create eviction and the post-create race-safety sweep. Pass `limit` to `sendSessionRevokedEmail`. |
| `backend/src/controllers/auth.controller.js` (`checkSessionConflict`) | Replace `config.MOBILE_SESSION_LIMIT` with `resolveMobileSessionLimit(hospital)` so `conflict`, `sessionCount`, and `sessionLimit` match `createSession`. |
| `backend/src/services/mail.service.js` (`sendSessionRevokedEmail`) | Read `const limit = parsed.limit || config.MOBILE_SESSION_LIMIT;` so the eviction email states the hospital's actual limit. |

### 3.3 Web Frontend Changes

| File | Change |
| :--- | :--- |
| `frontend/src/pages/HospitalRegistration.tsx` | Add a **Mobile Device Limit** numeric input (`min={1}`, `max={50}`, default `"2"`). Append `mobileSessionLimit` to the `FormData` sent to `POST /api/auth/register-hospital`. |
| `frontend/src/pages/HospitalsList.tsx` | Add an editable **Mobile Device Limit** numeric input inside the `editingHospital` modal, pre-filled with `editingHospital.mobileSessionLimit ?? 2`, and include it in the `PUT /api/hospitals/:id` payload. Optionally show the limit badge/column in the hospital list. |
| `frontend/src/types/...` | Add `mobileSessionLimit?: number \| null` to the `Hospital` TypeScript interface. |

---

## 4. Edge Cases & Mitigations

### 4.1 Lowering the Limit While Devices Are Already Logged In
- **Scenario:** Hospital has `limit = 5` with 5 active mobile devices. Admin edits the limit down to `2`.
- **Behavior:**
  - *Default (recommended):* Do **not** force-logout existing devices immediately on save (avoids surprising clinicians mid-shift). On the **next** mobile login, `toRevokeCount = 5 - (2 - 1) = 4`, so the 4 oldest sessions are evicted, leaving 1 previous + 1 new = 2 active sessions.
  - *Alternative (if strict immediate enforcement is wanted):* In `updateHospital`, if `newLimit < oldLimit`, revoke the oldest `activeCount - newLimit` sessions immediately. Decide before implementing; lazy enforcement on next login is safer for hospital workflows.

### 4.2 Raising the Limit
- **Scenario:** Hospital has `limit = 2` with 2 active devices. Admin raises it to `3`.
- **Behavior:** Takes effect immediately—the 3rd mobile login sees `2 - (3 - 1) = 0` revocations and succeeds without evicting anyone.

### 4.3 Same Device Re-Logging In
- **Scenario:** A hospital has `limit = 2` with Devices A and B active. Device A's token expires or the user logs in again on Device A.
- **Edge case:** Because `Session` has a unique index on `(hospitalId, deviceId)`, `createSession` should not treat a re-login from an **already-active** `deviceId` as adding a 3rd device and accidentally evict Device B.
- **Check during implementation:** Verify in `token.service.js` whether `activeMobile` excludes the current `deviceId` when computing `toRevokeCount`. If `activeMobile` includes the current `deviceId`, `2 - (2 - 1) = 1` would evict Device B even though Device A is just refreshing its own session. Excluding `deviceId` from the eviction candidates (or checking if `deviceId` is already active) prevents false evictions.

### 4.4 Admin Role Discrepancy (`checkSessionConflict` vs `createSession`)
- **Current codebase behavior:**
  - `checkSessionConflict` (`backend/src/controllers/auth.controller.js:1498`) has:
    ```js
    if (hospital.role === "admin") {
      return res.status(200).json({ success: true, conflict: false });
    }
    ```
  - `createSession` (`backend/src/services/token.service.js`) has **no** `role === "admin"` exemption—it enforces `MOBILE_SESSION_LIMIT` for admins too.
- **Risk:** An admin logging in on mobile gets `conflict: false` from `check-conflict` (no warning dialog), and then `createSession` silently evicts their oldest mobile session anyway.
- **Decision needed:** Either remove the `role === "admin"` bypass in `checkSessionConflict` so the warning matches reality, or explicitly exempt admins in `createSession` if admins should have unlimited mobile devices.

### 4.5 `multipart/form-data` Type Coercion & Validation
- Both `POST /api/auth/register-hospital` and `PUT /api/hospitals/:id` use `multer` (`uploadSingle("logo")`) and receive `FormData` where all fields arrive as **strings** (e.g., `"3"`, `""`, `"2.5"`, `"-1"`, `"abc"`).
- **Rules:**
  - `""`, `undefined`, or `null` → treat as `null` (use global default).
  - Non-empty string → must parse as a base-10 integer (`/^\d+$/`) within `1..50`; otherwise return `400 Bad Request`. Never silently coerce `"0"` or `"abc"` to `2` on an explicit invalid input from the form.

### 4.6 Privilege Escalation (`PUT /api/hospitals/:id` & `PATCH /api/hospitals/me`)
- `PUT /api/hospitals/:id` uses `verifyAdminOrSelf`, meaning a hospital can call it on its own ID.
- **Rule:** Gate `mobileSessionLimit` updates behind `if (!req.isSelf && ...)`—identical to `isActive`—and ignore/reject it on `PATCH /api/hospitals/me`. If a non-admin sends `mobileSessionLimit`, ignore it (or return `403`).

### 4.7 Concurrent Mobile Logins (Race Condition)
- Two devices logging in at the exact same millisecond both pass the pre-create check.
- **Mitigation:** The post-create race-safety sweep in `token.service.js:122-156` must also use the resolved per-hospital `limit` (not `config.MOBILE_SESSION_LIMIT`) and never evict the newly created `session._id`.

### 4.8 Existing Hospitals & Zero-Downtime Rollout
- Existing `Hospital` documents in MongoDB do not have `mobileSessionLimit` (`undefined`).
- `resolveMobileSessionLimit(hospital)` falls back to `config.MOBILE_SESSION_LIMIT` (`2`), so **no database migration is required** and existing hospitals continue working unchanged.

### 4.9 Eviction Notifications (Email + Push + Audit)
- `sendSessionRevokedEmail` (`mail.service.js:358`) currently hardcodes `config.MOBILE_SESSION_LIMIT` in the email body (`"exceeded your 2-device mobile limit"`).
- Pass `limit` into `sendSessionRevokedEmail` from both the pre-create eviction and race-safety sweep in `token.service.js` so a hospital with a 3-device limit doesn't receive an email claiming a "2-device mobile limit".

### 4.10 Android App Compatibility
- `POST /api/auth/session/check-conflict` already returns `sessionCount` and `sessionLimit` in its JSON response.
- Verify the Android client reads `sessionLimit` from the response rather than hardcoding `2` in any conflict dialog copy.

---

## 5. Verification Checklist

- [ ] Unit/integration test: Hospital A (`mobileSessionLimit: 3`) allows 3 concurrent mobile sessions; 4th login evicts the 1st (oldest) with `revokedReason: "SESSION_LIMIT_EXCEEDED"`.
- [ ] Unit/integration test: Hospital B (`mobileSessionLimit: null`) falls back to `config.MOBILE_SESSION_LIMIT` (`2`); 3rd login evicts the 1st.
- [ ] Validation test: `mobileSessionLimit` of `0`, `-1`, `"abc"`, or `1.5` returns `400`.
- [ ] Security test: Hospital user (`req.isSelf === true`) cannot modify `mobileSessionLimit` via `PUT /api/hospitals/:id` or `PATCH /api/hospitals/me`.
- [ ] Email test: Eviction email text reflects the hospital's configured limit (`3-device mobile limit`).
- [ ] UI test: Registering a hospital with limit `3` persists `3`; editing it in `HospitalsList` updates the value and records a `PROFILE_PATCHED` audit entry.
