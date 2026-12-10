/**
 * Patient Controller
 * Handles all patient-related operations
 */

import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import config from "../config/env.js";
import AuditLog from "../models/AuditLog.js";
import * as compressionService from "../services/compression.service.js";
import * as patientService from "../services/patient.service.js";
import * as pdfService from "../services/pdf.service.js";
import { setUploadIdempotentResponse } from "../services/redis.service.js";
import {
  buildSignedUrl,
  buildThumbnailUrl,
  cloudinary,
  deleteFile as cloudinaryDeleteFile,
  deleteFromSpaces,
  DO_SPACES_CONFIGURED,
  generateSignedUploadParams,
  generateSignedUploadParamsForSpaces,
  uploadToSpaces,
  USE_DIGITALOCEAN_AS_PRIMARY,
} from "../services/storage.service.js";
import * as zipService from "../services/zip.service.js";
import getClientIp from "../utils/clientIp.js";
import logger from "../utils/logger.js";

const USE_COMPRESSION = config.USE_COMPRESSION_SERVICE;
const PER_FOLDER_COMPRESSION_CONCURRENCY = 2;
const PER_FOLDER_BUSY_RETRIES = 2;

/** Fire-and-forget audit log — never blocks the response */
function logAudit(userId, action, req, details) {
  AuditLog.create({
    userId,
    action,
    status: "SUCCESS",
    ipAddress: getClientIp(req),
    userAgent: req.headers?.["user-agent"],
    details,
  }).catch((e) => logger.error({ event: "audit_log_failed", err: e }, "[Audit] log failed"));
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function mapWithConcurrency(items, limit, mapper) {
  const results = new Array(items.length);
  const workerCount = Math.min(limit, items.length);
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const currentIndex = nextIndex;
      if (currentIndex >= items.length) {
        return;
      }
      nextIndex += 1;
      results[currentIndex] = await mapper(items[currentIndex], currentIndex);
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

async function compressFolderWithRetry(payload) {
  for (let attempt = 0; attempt <= PER_FOLDER_BUSY_RETRIES; attempt += 1) {
    try {
      return await compressionService.compressFolder(payload);
    } catch (error) {
      if (
        error instanceof compressionService.ServiceBusyError &&
        attempt < PER_FOLDER_BUSY_RETRIES
      ) {
        const waitSeconds = Math.max(error.retryAfterSeconds || 30, 1);
        logger.warn(
          {
            event: "folder_compression_busy_retry",
            folderId: payload.folderId,
            attempt: attempt + 1,
            wait_seconds: waitSeconds,
          },
          "[Patient Controller] Folder compression busy, retrying",
        );
        await delay(waitSeconds * 1000);
        continue;
      }

      throw error;
    }
  }

  throw new Error("Folder compression retry loop exited unexpectedly");
}

/**
 * POST /api/patients
 * Create new patient with auto-generated folders
 */
export const createPatient = async (req, res) => {
  try {
    const hospitalId = req.hospital?.id;
    const { patientName, remarks } = req.body;

    req.log.info({ event: "patient_create_attempt", patientName }, "[Patient Controller] Creating patient");

    const patient = await patientService.createPatient(hospitalId, {
      patientName,
      remarks,
    });

    logAudit(hospitalId, "PATIENT_CREATED", req, {
      patientMongoId: String(patient._id),
      patientId: patient.patientId,
      patientName: patient.patientName,
      hasRemarks: Boolean(patient.remarks),
    });

    return res.status(201).json({
      success: true,
      data: patient,
      message: "Patient created successfully",
    });
  } catch (error) {
    req.log.error({ event: "patient_create_error", err: error }, "[Patient Controller] Create error");
    return res.status(500).json({
      success: false,
      message: "Failed to create patient",
    });
  }
};

/**
 * GET /api/patients
 * Get all patients for logged-in hospital with pagination and search
 */
export const getPatients = async (req, res) => {
  try {
    const hospitalId = req.hospital?.id;
    const {
      limit: rawLimit = 20,
      skip: rawSkip = 0,
      cursor: rawCursor,
      search,
      createdFrom: rawCreatedFrom,
      createdTo: rawCreatedTo,
      hasRemarks: rawHasRemarks,
    } = req.query;

    // Clamp limit to 1-100 and skip to >= 0, default on NaN
    const parsedLimit = parseInt(rawLimit);
    const parsedSkip = parseInt(rawSkip);
    const limit = Number.isNaN(parsedLimit) ? 20 : Math.min(Math.max(parsedLimit, 1), 100);
    const skip = Number.isNaN(parsedSkip) ? 0 : Math.max(parsedSkip, 0);

    // Parse date range (ignore unparseable values silently; do not 400)
    const parseDate = (raw) => {
      if (!raw) return undefined;
      const d = new Date(raw);
      return Number.isNaN(d.getTime()) ? undefined : d;
    };
    const createdFrom = parseDate(rawCreatedFrom);
    const createdTo = parseDate(rawCreatedTo);

    // Clamp hasRemarks to a safe enum
    const hasRemarks =
      rawHasRemarks === "yes" || rawHasRemarks === "no" ? rawHasRemarks : undefined;

    const cursor = typeof rawCursor === "string" && rawCursor.trim() ? rawCursor.trim() : undefined;

    const { patients, total, hasMore, nextCursor } = await patientService.getPatients(hospitalId, {
      limit,
      skip,
      cursor,
      search,
      createdFrom,
      createdTo,
      hasRemarks,
    });

    return res.status(200).json({
      success: true,
      data: {
        patients,
        total,
        limit,
        skip,
        hasMore,
        nextCursor,
        cursor: cursor || null,
      },
    });
  } catch (error) {
    req.log.error({ event: "patients_list_error", err: error }, "[Patient Controller] Error");
    return res.status(500).json({
      success: false,
      message: "Failed to fetch patients",
    });
  }
};

/**
 * GET /api/patients/:patientId
 * Get patient details with folder structure
 */
export const getPatientById = async (req, res) => {
  try {
    const { patientId } = req.params;
    const hospitalId = req.hospital?.id;

    req.log.info({ event: "patient_fetch", patientId }, "[Patient Controller] Fetching patient");

    const patient = await patientService.getPatientById(hospitalId, patientId);

    logAudit(hospitalId, "PATIENT_VIEW", req, { patientId });

    return res.status(200).json({
      success: true,
      data: patient,
    });
  } catch (error) {
    req.log.error({ event: "patient_fetch_error", err: error }, "[Patient Controller] Error");
    return res.status(error.message === "Patient not found" ? 404 : 500).json({
      success: false,
      message: error.message === "Patient not found" ? error.message : "Failed to fetch patient",
    });
  }
};

/**
 * PUT /api/patients/:patientId
 * Update patient details
 */
export const updatePatient = async (req, res) => {
  try {
    const { patientId } = req.params;
    const hospitalId = req.hospital?.id;
    const { patientName, remarks } = req.body;

    req.log.info({ event: "patient_update_attempt", patientId }, "[Patient Controller] Updating patient");

    const patient = await patientService.updatePatient(hospitalId, patientId, {
      patientName,
      remarks,
    });

    const changedFields = [];
    if (patientName !== undefined) changedFields.push("patientName");
    if (remarks !== undefined) changedFields.push("remarks");

    logAudit(hospitalId, "PATIENT_UPDATED", req, {
      patientId,
      patientMongoId: String(patient._id),
      humanPatientId: patient.patientId,
      changedFields,
    });

    return res.status(200).json({
      success: true,
      data: patient,
      message: "Patient updated successfully",
    });
  } catch (error) {
    req.log.error({ event: "patient_update_error", err: error }, "[Patient Controller] Update error");
    return res.status(error.message === "Patient not found" ? 404 : 500).json({
      success: false,
      message: error.message === "Patient not found" ? error.message : "Failed to update patient",
    });
  }
};

/**
 * POST /api/patients/:patientId/folders
 * Create a new folder for patient
 */
export const createFolder = async (req, res) => {
  try {
    const { patientId } = req.params;
    const { folderName } = req.body;
    const hospitalId = req.hospital?.id;

    if (!folderName || !folderName.trim()) {
      return res.status(400).json({
        success: false,
        message: "Folder name is required",
      });
    }

    req.log.info({ event: "folder_create_attempt", folderName, patientId }, "[Patient Controller] Creating folder");

    const patient = await patientService.createFolder(hospitalId, patientId, folderName.trim());

    logAudit(hospitalId, "FOLDER_CREATED", req, {
      patientId,
      patientMongoId: String(patient._id),
      humanPatientId: patient.patientId,
      folderName: folderName.trim(),
    });

    return res.status(201).json({
      success: true,
      data: patient,
      message: "Folder created successfully",
    });
  } catch (error) {
    req.log.error({ event: "folder_create_error", err: error }, "[Patient Controller] Create folder error");
    return res.status(error.message === "Patient not found" ? 404 : 500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * GET /api/patients/:patientId/files/:folderName
 * Get files in specific folder
 */
export const getFolderFiles = async (req, res) => {
  try {
    const { patientId, folderName } = req.params;
    const hospitalId = req.hospital?.id;

    req.log.info({ event: "folder_files_fetch", folderName }, "[Patient Controller] Fetching files for folder");

    const folder = await patientService.getFolderFiles(hospitalId, patientId, folderName);

    return res.status(200).json({
      success: true,
      data: folder,
    });
  } catch (error) {
    req.log.error({ event: "folder_files_fetch_error", err: error }, "[Patient Controller] Error");
    const isNotFound = error.message.includes("not found");
    return res.status(isNotFound ? 404 : 500).json({
      success: false,
      message: isNotFound ? error.message : "Failed to fetch folder files",
    });
  }
};

/**
 * POST /api/patients/:patientId/files/:folderName
 * Upload file to patient folder
 */
export const uploadFile = async (req, res) => {
  try {
    const { patientId, folderName } = req.params;
    const hospitalId = req.hospital?.id;
    const file = req.file;

    if (!file) {
      return res.status(400).json({
        success: false,
        message: "No file uploaded",
      });
    }

    // Sanitize folderName — allow alphanumeric, hyphens, underscores, spaces, dots, commas, parentheses
    if (!/^[a-zA-Z0-9_\-\.\s,()\/]+$/.test(folderName)) {
      return res.status(400).json({
        success: false,
        message: "Invalid folder name. Use only letters, numbers, hyphens, underscores, dots, and commas.",
      });
    }

    const isImage = (file.mimetype || "").startsWith("image/");
    const resourceType = isImage ? "image" : "raw";
    let fileUrl, filePublicId, storageProvider, thumbnailUrl;

    // ─────────────────────────────────────────────────────────────────────
    // PRIORITY 1: Upload to DigitalOcean if primary and configured
    // ─────────────────────────────────────────────────────────────────────
    if (USE_DIGITALOCEAN_AS_PRIMARY && DO_SPACES_CONFIGURED) {
      const patientMongoId = req.params?.patientId || String(patientId);
      const folderSlug = (folderName || 'others')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .trim()
        .replace(/\s+/g, '_');
      const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const hash = Math.random().toString(36).slice(2, 6);
      const key = `MyMediVault/h_${hospitalId}/p_${patientMongoId}/${folderSlug}/${dateStr}_${hash}`;

      const uploadResult = await uploadToSpaces(file.buffer, key, file.mimetype);
      if (!uploadResult.success) {
        return res.status(500).json({
          success: false,
          message: "Failed to upload to DigitalOcean Spaces: " + uploadResult.error,
        });
      }

      fileUrl = uploadResult.url;
      filePublicId = uploadResult.key;
      storageProvider = "digitalocean";
      // DO Spaces doesn't support server-side transformations. Use the
      // uploaded image URL as a pragmatic thumbnail until we generate
      // resized thumbs server-side.
      thumbnailUrl = isImage ? uploadResult.url : null;
      req.log.info({ event: "file_uploaded_do", fileUrl }, "[Patient Controller] File uploaded to DigitalOcean Spaces");
    }
    // ─────────────────────────────────────────────────────────────────────
    // PRIORITY 2: Fallback to Cloudinary (multer-storage-cloudinary already uploaded)
    // ─────────────────────────────────────────────────────────────────────
    else {
      fileUrl = file.secure_url || file.path;
      filePublicId = file.public_id || file.filename;
      storageProvider = "cloudinary";
      thumbnailUrl = isImage
        ? buildThumbnailUrl({ publicId: filePublicId, resourceType, accessMode: "public" })
        : null;
      req.log.info({ event: "file_uploaded_cloudinary", fileUrl }, "[Patient Controller] File uploaded to Cloudinary");
    }

    // Fail-closed if no storage key was captured. Without this the file
    // record would land in Mongo with `storageKey = undefined`, which makes
    // every later compression / signed-URL request 400 forever (the bug
    // that produced "File has no cloud storage ID" on the Android client).
    if (!filePublicId) {
      req.log.error(
        { event: "upload_missing_key", storageProvider, fileUrl },
        "[Patient Controller] Refusing to record file with empty storage key",
      );
      return res.status(500).json({
        success: false,
        message: "Internal error: storage key missing after upload",
      });
    }

    // Add file to patient record with storageProvider stamped
    const patient = await patientService.addFileToFolder(hospitalId, patientId, folderName, {
      fileName: file.originalname,
      fileUrl,
      storageKey: filePublicId,
      storageProvider,
      thumbnailUrl,
      resourceType,
      accessMode: "signed",
      size: file.size || file.bytes,
      mimeType: file.mimetype,
    });

    // Fire-and-forget thumbnail generation for PDFs
    if (!isImage && USE_COMPRESSION && file.mimetype === "application/pdf") {
      const addedFolder = patient.folders.find(f => f.name === folderName);
      const addedFile = addedFolder?.files[addedFolder.files.length - 1];
      if (addedFile && addedFile.storageKey) {
        compressionService.generateThumbnail({
          userId: hospitalId,
          patientId: patientId,
          sourcePdf: {
            public_id: addedFile.storageKey,
            uploaded_at: addedFile.uploadedAt || new Date().toISOString(),
            resource_type: resourceType,
            access_mode: "signed",
            storage_provider: storageProvider
          }
        }).then(async (result) => {
          if (result && result.thumbnail_url) {
            await patientService.updateFileThumbnail(hospitalId, patientId, folderName, addedFile._id, result.thumbnail_url);
            req.log.info({ event: "thumbnail_generated_bg", thumbnail: result.thumbnail_url }, "[Patient Controller] Background thumbnail generated");
          }
        }).catch(e => {
          req.log.error({ event: "thumbnail_generation_failed", err: e.message }, "[Patient Controller] Background thumbnail failed");
        });
      }
    }

    const responseBody = {
      success: true,
      data: patient,
      message: "File uploaded successfully",
    };

    logAudit(hospitalId, "FILE_UPLOADED", req, {
      patientId,
      patientMongoId: String(patient._id),
      humanPatientId: patient.patientId,
      folderName,
      fileName: file.originalname,
      size: file.size || file.bytes,
      mimeType: file.mimetype,
      storageProvider,
      resourceType,
    });

    // Idempotency caching
    const idemKey = req.header("Idempotency-Key");
    if (idemKey) {
      setUploadIdempotentResponse(hospitalId, idemKey, { status: 200, body: responseBody })
        .catch((e) => req.log.error({ event: "upload_idem_cache_failed", err: e }, "[Patient Controller] idem cache failed"));
    }

    return res.status(200).json(responseBody);
  } catch (error) {
    req.log.error({ event: "file_upload_error", err: error }, "[Patient Controller] Upload error");
    return res.status(error.message === "Patient not found" || error.message === "Folder not found" ? 404 : 500).json({
      success: false,
      message: error.message === "Patient not found" || error.message === "Folder not found" ? error.message : "Failed to upload file",
    });
  }
};

/**
 * POST /api/patients/:patientId/files/:folderName/sign
 * Mint signed Cloudinary upload params so the client can upload directly
 * to Cloudinary, bypassing the Express/Render proxy entirely.
 *
 * Response: { success, params: { uploadUrl, apiKey, signature, timestamp, publicId, ... } }
 */
export const signUpload = async (req, res) => {
  try {
    const { patientId, folderName } = req.params;
    const hospitalId = req.hospital?.id;
    const { fileName } = req.body;

    req.log.info(
      { event: "sign_upload_attempt", patientId, folderName, fileName },
      "[Patient Controller] Generating signed upload params"
    );

    // Validate folder name — same regex as the proxy upload route
    if (!/^[a-zA-Z0-9_\-\.\s,()\/]+$/.test(folderName)) {
      return res.status(400).json({
        success: false,
        message: "Invalid folder name.",
      });
    }

    // Verify patient exists and belongs to this hospital
    const patient = await patientService.getPatientById(hospitalId, patientId);
    if (!patient) {
      return res.status(404).json({ success: false, message: "Patient not found" });
    }

    const params = generateSignedUploadParams(hospitalId, patientId, folderName, fileName);

    req.log.info(
      { event: "sign_upload_success", publicId: params.publicId },
      "[Patient Controller] Signed upload params generated"
    );

    return res.status(200).json({ success: true, params });
  } catch (error) {
    req.log.error({ event: "sign_upload_error", err: error }, "[Patient Controller] Sign error");
    const isNotFound = error.message?.includes("not found");
    return res.status(isNotFound ? 404 : 500).json({
      success: false,
      message: isNotFound ? error.message : "Failed to generate upload params",
    });
  }
};

/**
 * POST /api/patients/:patientId/files/:folderName/sign-spaces
 * Generate presigned PutObject URL for direct-to-DO uploads.
 * Only available if DO Spaces is configured.
 *
 * Response: { success, presignedUrl, key, endpoint, bucket, expires }
 */
export const signUploadForSpaces = async (req, res) => {
  try {
    if (!DO_SPACES_CONFIGURED) {
      return res.status(400).json({
        success: false,
        message: "DigitalOcean Spaces is not configured",
      });
    }

    const { patientId, folderName } = req.params;
    const hospitalId = req.hospital?.id;
    const { fileName } = req.body;

    req.log.info(
      { event: "sign_spaces_upload_attempt", patientId, folderName, fileName },
      "[Patient Controller] Generating DO Spaces presigned URL"
    );

    if (!/^[a-zA-Z0-9_\-\.\s,()\/]+$/.test(folderName)) {
      return res.status(400).json({
        success: false,
        message: "Invalid folder name.",
      });
    }

    const patient = await patientService.getPatientById(hospitalId, patientId);
    if (!patient) {
      return res.status(404).json({ success: false, message: "Patient not found" });
    }

    const result = await generateSignedUploadParamsForSpaces(hospitalId, patientId, folderName, fileName);
    if (!result.success) {
      return res.status(500).json({ success: false, message: result.error });
    }

    req.log.info(
      { event: "sign_spaces_upload_success", key: result.key },
      "[Patient Controller] DO Spaces presigned URL generated"
    );

    return res.status(200).json({
      success: true,
      presignedUrl: result.presignedUrl,
      key: result.key,
      endpoint: result.endpoint,
      bucket: result.bucket,
      expires: result.expires,
    });
  } catch (error) {
    req.log.error({ event: "sign_spaces_upload_error", err: error }, "[Patient Controller] Sign Spaces error");
    const isNotFound = error.message?.includes("not found");
    return res.status(isNotFound ? 404 : 500).json({
      success: false,
      message: isNotFound ? error.message : "Failed to generate presigned URL",
    });
  }
};

/**
 * POST /api/patients/:patientId/files/:folderName/confirm
 * After the client uploads directly to Cloudinary, it calls this endpoint
 * with the Cloudinary response so we can persist the file metadata on the
 * patient record — same DB write as the old proxy uploadFile handler.
 *
 * Body: { publicId, secureUrl, originalFileName, size, mimeType }
 */
export const confirmDirectUpload = async (req, res) => {
  try {
    const { patientId, folderName } = req.params;
    const hospitalId = req.hospital?.id;
    const { publicId, secureUrl, originalFileName, size, mimeType, storageProvider = "cloudinary" } = req.body;

    req.log.info(
      { event: "confirm_direct_upload", patientId, folderName, publicId, originalFileName, size, storageProvider },
      "[Patient Controller] Confirming direct upload"
    );

    if (!publicId || !secureUrl) {
      return res.status(400).json({
        success: false,
        message: "publicId and secureUrl are required",
      });
    }

    const expectedPrefixes = [
      `MyMediVault/h_${hospitalId}/p_${patientId}/`,
    ];
    if (!expectedPrefixes.some((prefix) => publicId.startsWith(prefix))) {
      return res.status(400).json({
        success: false,
        message: "publicId does not belong to this patient",
      });
    }

    // Validate folder name
    if (!/^[a-zA-Z0-9_\-\.\s,()\/]+$/.test(folderName)) {
      return res.status(400).json({
        success: false,
        message: "Invalid folder name.",
      });
    }

    let resolvedSecureUrl = secureUrl;
    let resourceType = "raw";
    let accessMode = config.SIGNED_UPLOADS_ENABLED ? "signed" : "public";

    // ─────────────────────────────────────────────────────────────────────
    // Provider-specific verification
    // ─────────────────────────────────────────────────────────────────────
    if (storageProvider === "digitalocean") {
      // For DO, we assume the client successfully PUT the file to the presigned URL.
      // We'll trust the provided secureUrl for now.
      // accessMode is always 'signed' for DO in our current architecture.
      accessMode = "signed";
      req.log.debug({ event: "confirm_do_upload", publicId }, "[Patient Controller] DigitalOcean upload confirmed via client");
    } else {
      // Cloudinary-specific verification
      const cloudinaryType = accessMode === "signed" ? "authenticated" : "upload";
      try {
        const cloudinaryAsset = await cloudinary.api.resource(publicId, {
          resource_type: "raw",
          type: cloudinaryType,
        });
        resolvedSecureUrl = cloudinaryAsset?.secure_url || secureUrl;
        if (cloudinaryAsset?.resource_type && cloudinaryAsset.resource_type !== "raw") {
          return res.status(400).json({
            success: false,
            message: "Cloudinary asset must be a raw resource",
          });
        }
      } catch (error) {
        const isMissingAsset = error?.http_code === 404 || error?.message?.includes("Not Found");
        if (isMissingAsset) {
          return res.status(404).json({
            success: false,
            message: "Cloudinary asset not found",
          });
        }
        throw error;
      }
    }

    if (!publicId) {
      req.log.error({ event: "direct_upload_missing_key", storageProvider }, "[Patient Controller] Direct upload registration missing storage key");
      return res.status(400).json({ success: false, message: "publicId/storageKey is required" });
    }

    const patient = await patientService.addFileToFolder(hospitalId, patientId, folderName, {
      fileName: originalFileName || "document.pdf",
      fileUrl: resolvedSecureUrl,
      storageKey: publicId,
      storageProvider,
      thumbnailUrl: null,
      resourceType,
      accessMode,
      size: size || 0,
      mimeType: mimeType || "application/pdf",
    });

    const isPdf = (mimeType || "application/pdf") === "application/pdf";
    if (isPdf && USE_COMPRESSION) {
      const addedFolder = patient.folders.find(f => f.name === folderName);
      const addedFile = addedFolder?.files[addedFolder.files.length - 1];
      if (addedFile && addedFile.storageKey) {
        compressionService.generateThumbnail({
          userId: hospitalId,
          patientId: patientId,
          sourcePdf: {
            public_id: addedFile.storageKey,
            uploaded_at: addedFile.uploadedAt || new Date().toISOString(),
            resource_type: resourceType,
            access_mode: accessMode,
            storage_provider: storageProvider
          }
        }).then(async (result) => {
          if (result && result.thumbnail_url) {
            await patientService.updateFileThumbnail(hospitalId, patientId, folderName, addedFile._id, result.thumbnail_url);
            req.log.info({ event: "thumbnail_generated_bg_direct", thumbnail: result.thumbnail_url }, "[Patient Controller] Background thumbnail generated for direct upload");
          }
        }).catch(e => {
          req.log.error({ event: "thumbnail_generation_failed_direct", err: e.message }, "[Patient Controller] Background thumbnail failed for direct upload");
        });
      }
    }

    const responseBody = {
      success: true,
      data: patient,
      message: "File uploaded successfully",
    };

    logAudit(hospitalId, "FILE_UPLOADED", req, {
      patientId,
      patientMongoId: String(patient._id),
      humanPatientId: patient.patientId,
      folderName,
      fileName: originalFileName,
      size,
      mimeType,
      accessMode,
      resourceType,
      uploadMethod: "direct-to-cloudinary",
    });

    // Cache idempotent response
    const idemKey = req.header("Idempotency-Key");
    if (idemKey) {
      setUploadIdempotentResponse(hospitalId, idemKey, { status: 200, body: responseBody })
        .catch((e) => req.log.error({ event: "upload_idem_cache_failed", err: e }, "[Patient Controller] idem cache failed"));
    }

    req.log.info(
      { event: "confirm_direct_upload_success", patientId, folderName, publicId },
      "[Patient Controller] Direct upload confirmed and saved"
    );

    return res.status(200).json(responseBody);
  } catch (error) {
    req.log.error({ event: "confirm_direct_upload_error", err: error }, "[Patient Controller] Confirm error");
    const isNotFound = error.message === "Patient not found" || error.message === "Folder not found";
    return res.status(isNotFound ? 404 : 500).json({
      success: false,
      message: isNotFound ? error.message : "Failed to confirm upload",
    });
  }
};

/**
 * PATCH /api/patients/:patientId/files/:folderName/:fileId/rename
 * Rename a file in a patient folder
 */
export const renameFile = async (req, res) => {
  try {
    const { patientId, folderName, fileId } = req.params;
    const { newFileName } = req.body;
    const hospitalId = req.hospital?.id;

    if (!newFileName || !newFileName.trim()) {
      return res.status(400).json({
        success: false,
        message: "New file name is required",
      });
    }

    const patient = await patientService.renameFile(hospitalId, patientId, folderName, fileId, newFileName.trim());

    logAudit(hospitalId, "FILE_RENAMED", req, {
      patientId,
      patientMongoId: String(patient._id),
      humanPatientId: patient.patientId,
      folderName,
      fileId,
      newFileName: newFileName.trim(),
    });

    return res.status(200).json({
      success: true,
      data: patient,
      message: "File renamed successfully",
    });
  } catch (error) {
    req.log.error({ event: "file_rename_error", err: error }, "[Patient Controller] Rename error");
    const isNotFound = error.message.includes("not found");
    return res.status(isNotFound ? 404 : 500).json({
      success: false,
      message: isNotFound ? error.message : "Failed to rename file",
    });
  }
};

/**
 * DELETE /api/patients/:patientId/files/:folderName/:fileId
 * Delete a file in a patient folder
 */
export const deleteFile = async (req, res) => {
  try {
    const { patientId, folderName, fileId } = req.params;
    const hospitalId = req.hospital?.id;

    const { patient, deletedFile } = await patientService.deleteFileFromFolder(hospitalId, patientId, folderName, fileId);

    // Best effort remote cleanup; don't fail the API if storage cleanup fails.
    if (deletedFile?.storageKey) {
      let remoteDeleteResult;
      const fileKey = deletedFile.storageKey;

      // Route deletion based on file's storage provider
      if (deletedFile.storageProvider === "digitalocean") {
        remoteDeleteResult = await deleteFromSpaces(fileKey);
        if (!remoteDeleteResult.success) {
          req.log.warn(
            { event: "do_spaces_cleanup_failed", cleanup_error: remoteDeleteResult.error },
            "[Patient Controller] DO Spaces cleanup failed",
          );
        }
      } else {
        const resourceType = deletedFile.resourceType || "image";
        remoteDeleteResult = await cloudinaryDeleteFile(fileKey, resourceType);
        if (!remoteDeleteResult.success) {
          req.log.warn(
            { event: "cloudinary_cleanup_failed", cleanup_error: remoteDeleteResult.error },
            "[Patient Controller] Cloudinary cleanup failed",
          );
        }
      }
    }

    logAudit(hospitalId, "PATIENT_FILE_DELETE", req, {
      patientId,
      folderName,
      fileId,
      fileName: deletedFile?.fileName,
    });

    return res.status(200).json({
      success: true,
      data: patient,
      message: "File deleted successfully",
    });
  } catch (error) {
    req.log.error({ event: "file_delete_error", err: error }, "[Patient Controller] Delete file error");
    const isNotFound = error.message.includes("not found");
    return res.status(isNotFound ? 404 : 500).json({
      success: false,
      message: isNotFound ? error.message : "Failed to delete file",
    });
  }
};

/**
 * GET /api/patients/:patientId/files/:folderName/:fileId/signed-url
 * B5: Returns a short-lived signed URL for secure file access. Falls back to
 *     the stored public URL for legacy files (accessMode = 'public').
 */
export const getFileSignedUrl = async (req, res) => {
  try {
    const { patientId, folderName, fileId } = req.params;
    const hospitalId = req.hospital?.id;
    const download = String(req.query.download || "").toLowerCase() === "true";

    const patient = await patientService.getPatientById(hospitalId, patientId);
    if (!patient) return res.status(404).json({ success: false, message: "Patient not found" });

    const folder = patient.folders.find((f) => f.name === folderName);
    if (!folder) return res.status(404).json({ success: false, message: "Folder not found" });

    const file = folder.files.id ? folder.files.id(fileId) : folder.files.find((f) => String(f._id) === String(fileId));
    if (!file) return res.status(404).json({ success: false, message: "File not found" });

    // Legacy public files — return the stored URL unchanged.
    if (file.accessMode !== "signed") {
      return res.json({
        success: true,
        data: {
          url: file.fileUrl,
          expiresIn: null,
          accessMode: "public",
        },
      });
    }

    // CRITICAL: buildSignedUrl is now async and routes based on file.storageProvider
    const publicIdToUse = file.storageProvider === "digitalocean" ? (file.storageKey || file.fileUrl) : file.storageKey;

    const signed = await buildSignedUrl({
      publicId: publicIdToUse,
      resourceType: file.resourceType || "image",
      ttlSeconds: 86400, // 24 hours for stable CDN/browser caching
      attachment: download,
      fileName: download ? file.fileName : null,
      storageProvider: file.storageProvider || "cloudinary",
    });

    if (!signed) {
      return res.status(500).json({
        success: false,
        message: "Failed to generate signed URL",
      });
    }

    logAudit(hospitalId, "PATIENT_VIEW", req, { patientId, folderName, fileId, signed: true });

    return res.json({
      success: true,
      data: { url: signed, expiresIn: 86400, accessMode: "signed" },
    });
  } catch (err) {
    req.log.error({ event: "signed_url_error", err }, "[Patient Controller] signed-url error");
    return res.status(500).json({ success: false, message: "Failed to build signed URL" });
  }
};


/**
 * GET /api/patients/:patientId/download/zip/size-check
 * Check total file size before downloading ZIP.
 * Returns folder breakdown so frontend can show picker if over 10MB.
 */
export const zipSizeCheck = async (req, res) => {
  try {
    const { patientId } = req.params;
    const hospitalId = req.hospital?.id;
    const patient = await patientService.getPatientById(hospitalId, patientId);
    const result = zipService.checkSize(patient);
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    req.log.error({ event: "zip_size_check_error", err: error }, "[Patient Controller] Size check error");
    if (!res.headersSent) {
      return res.status(error.message === "Patient not found" ? 404 : 500).json({
        success: false,
        message: error.message === "Patient not found" ? error.message : "Size check failed",
      });
    }
  }
};

/**
 * POST /api/patients/:patientId/download/zip
 * Download all files as ZIP (optionally filtered by selectedFolders).
 * Body: { selectedFolders?: ["Id", "Reports"] }
 */
/**
 * Parse optional folder selection from request body or query.
 * Returns { hasExplicitEmpty: boolean, selections: string[] | null }.
 */
const parseFolderSelection = (req) => {
  const { selectedFolders, folders } = req.body || {};
  const explicitArray = Array.isArray(selectedFolders)
    ? selectedFolders
    : Array.isArray(folders)
      ? folders
      : null;

  if (explicitArray !== null) {
    const cleaned = explicitArray.map((s) => String(s).trim()).filter(Boolean);
    return { hasExplicitEmpty: cleaned.length === 0, selections: cleaned.length > 0 ? cleaned : null };
  }

  if (typeof req.query?.selectedFolders === "string") {
    const cleaned = req.query.selectedFolders.split(",").map((s) => s.trim()).filter(Boolean);
    return { hasExplicitEmpty: cleaned.length === 0, selections: cleaned.length > 0 ? cleaned : null };
  }

  return { hasExplicitEmpty: false, selections: null };
};

export const downloadAllZip = async (req, res) => {
  try {
    const { patientId } = req.params;
    const hospitalId = req.hospital?.id;
    const { hasExplicitEmpty, selections: folderSelections } = parseFolderSelection(req);

    if (hasExplicitEmpty) {
      return res.status(400).json({
        success: false,
        message: "Please select at least one folder to download.",
      });
    }

    const patient = await patientService.getPatientById(hospitalId, patientId);
    const selectedSet = folderSelections
      ? new Set(folderSelections.map((s) => s.toLowerCase()))
      : null;
    const nonEmptyFolders = patient.folders.filter(
      (folder) => folder.files.length > 0 && (!selectedSet || selectedSet.has(folder.name.toLowerCase())),
    );

    if (nonEmptyFolders.length === 0) {
      return res.status(400).json({
        success: false,
        message: "No non-empty folders selected for ZIP download.",
      });
    }

    logAudit(hospitalId, "PATIENT_EXPORT_ZIP", req, { patientId, selectedFolders: folderSelections || "all" });

    req.setTimeout(600000);
    res.setTimeout(600000);

    if (USE_COMPRESSION) {
      const zipFolders = nonEmptyFolders.map((folder) => ({
          folderId: String(folder._id),
          displayName: folder.name,
          files: folder.files
            .filter((file) => file.storageKey)
            .map((file) => ({
              fileName: file.fileName,
              publicId: file.storageKey,
              uploadedAt: (file.uploadedAt || file.createdAt || new Date()).toISOString(),
              resourceType: file.resourceType || "raw",
              accessMode: file.accessMode || "signed",
              storageProvider: file.storageProvider || "cloudinary",
            })),
        }));

      const zipResponse = await compressionService.downloadPatientZip({
        patientId: String(patient._id),
        userId: String(hospitalId),
        patientName: patient.patientName,
        folders: zipFolders,
      });

      const contentType = zipResponse.headers.get("content-type") || "application/zip";
      const contentDisposition = zipResponse.headers.get("content-disposition");
      const contentLength = zipResponse.headers.get("content-length");

      res.setHeader("Content-Type", contentType);
      if (contentDisposition) res.setHeader("Content-Disposition", contentDisposition);
      if (contentLength) res.setHeader("Content-Length", contentLength);

      await pipeline(Readable.fromWeb(zipResponse.body), res);
      return;
    }

    await zipService.generatePatientZip(patient, res, folderSelections || null);
  } catch (error) {
    req.log.error({ event: "patient_zip_error", err: error }, "[Patient Controller] ZIP error");
    if (!res.headersSent) return handleCompressionError(error, res, "Patient ZIP");
  }
};

/**
 * POST /api/patients/:patientId/download/pdf
 * Download patient files as PDF.
 * Body: { mode: "merged" | "per-folder" }
 *   merged    → one big PDF with section headers per folder
 *   per-folder → one PDF per folder, bundled in a ZIP
 */
export const downloadAllPdf = async (req, res) => {
  try {
    const { patientId } = req.params;
    const hospitalId = req.hospital?.id;
    const { mode } = req.body || {};
    const { hasExplicitEmpty, selections: folderSelections } = parseFolderSelection(req);

    if (hasExplicitEmpty) {
      return res.status(400).json({
        success: false,
        message: "Please select at least one folder to download.",
      });
    }

    const patient = await patientService.getPatientById(hospitalId, patientId);
    const selectedSet = folderSelections
      ? new Set(folderSelections.map((s) => s.toLowerCase()))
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

    logAudit(hospitalId, "PATIENT_EXPORT_PDF", req, {
      patientId,
      mode: mode || "merged",
      selectedFolders: folderSelections || "all",
    });

    req.setTimeout(600000);
    res.setTimeout(600000);

    if (!USE_COMPRESSION) {
      if (mode === "per-folder") {
        await pdfService.generatePatientPdfPerFolder(patient, res, folderSelections);
      } else {
        await pdfService.generatePatientPdfMerged(patient, res, folderSelections);
      }
      return;
    }

    // ── Compression service path ──
    const start = Date.now();

    // Helper: build source_pdfs + files_info for a folder
    const buildFolderPayload = (folder) => ({
      folderId: String(folder._id),
      displayName: folder.name,
      patientName: patient.patientName,
      remarks: patient.remarks,
      sourcePdfs: folder.files
        .filter((f) => f.storageKey)
        .map((f) => ({
          public_id: f.storageKey,
          uploaded_at: (f.uploadedAt || f.createdAt || new Date()).toISOString(),
          resource_type: f.resourceType || "image",
          access_mode: f.accessMode || "signed",
          storage_provider: f.storageProvider || "cloudinary",
        })),
      filesInfo: folder.files.map((f) => ({
        file_name: f.fileName,
        page_count: f.pageCount ?? null,
      })),
    });

    if (mode === "per-folder") {
      // Keep folder compression under the sidecar admission cap.
      // Promise.all can flood the sidecar with more heavy jobs than it can admit.
      const folderResults = await mapWithConcurrency(
        foldersWithFiles,
        PER_FOLDER_COMPRESSION_CONCURRENCY,
        async (folder) => {
          const payload = buildFolderPayload(folder);
          try {
            return await compressFolderWithRetry({
              ...payload,
              userId: String(hospitalId),
              patientId: String(patient._id),
            });
          } catch (error) {
            error.folderName = folder.name;
            error.folderId = String(folder._id);
            throw error;
          }
        },
      );

      const zipResponse = await compressionService.downloadPatientPdfZip({
        patientId: String(patient._id),
        userId: String(hospitalId),
        patientName: patient.patientName,
        folders: folderResults.map((result, i) => ({
          folderId: String(foldersWithFiles[i]._id),
          displayName: foldersWithFiles[i].name,
          pdfUrl: result.merged_url,
        })),
      });

      const contentType = zipResponse.headers.get("content-type") || "application/zip";
      const contentDisposition = zipResponse.headers.get("content-disposition");
      const contentLength = zipResponse.headers.get("content-length");

      res.setHeader("Content-Type", contentType);
      if (contentDisposition) res.setHeader("Content-Disposition", contentDisposition);
      if (contentLength) res.setHeader("Content-Length", contentLength);

      await pipeline(Readable.fromWeb(zipResponse.body), res);

      logAudit(hospitalId, "PATIENT_EXPORT_PDF", req, {
        patientId, mode: "per-folder", compressed: true,
        folder_count: folderResults.length,
        content_hashes: folderResults.map((r) => r.content_hash),
        duration_ms: Date.now() - start,
      });
    } else {
      // Merged mode — single compressed PDF with cover pages
      const folderMap = foldersWithFiles.map((folder) => {
        const payload = buildFolderPayload(folder);
        return {
          folder_id: payload.folderId,
          display_name: payload.displayName,
          patient_name: payload.patientName,
          remarks: payload.remarks,
          source_pdfs: payload.sourcePdfs,
          files_info: payload.filesInfo,
        };
      });

      let result;
      try {
        result = await compressionService.compressPatient({
          patientId: String(patient._id),
          userId: String(hospitalId),
          patientName: patient.patientName,
          remarks: patient.remarks,
          folderMap,
          targetSizeMb: 10,
        });
      } catch (error) {
        throw error;
      }

      logAudit(hospitalId, "PATIENT_EXPORT_PDF", req, {
        patientId, mode: "merged", compressed: true,
        content_hash: result.content_hash,
        tier_used: result.tier_used, cache_hit: result.cache_hit,
        final_size_bytes: result.final_size_bytes,
        duration_ms: Date.now() - start,
      });

      const upstream = await compressionService.fetchMergedStream(result.merged_url);
      const safeName = encodeURIComponent(`${patient.patientName}_all_records.pdf`);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
      if (result.final_size_bytes > 0) res.setHeader("Content-Length", result.final_size_bytes);

      await pipeline(Readable.fromWeb(upstream.body), res);
    }
  } catch (error) {
    if (!res.headersSent) handleCompressionError(error, res, "Patient PDF");
  }
};

/**
 * GET /api/patients/:patientId/folders/:folderName/download/pdf
 * Merge all PDFs in a folder into a single PDF with cover page.
 */
export const downloadFolderPdf = async (req, res) => {
  try {
    const { patientId, folderName } = req.params;
    const hospitalId = req.hospital?.id;

    const patient = await patientService.getPatientById(hospitalId, patientId);

    logAudit(hospitalId, "PATIENT_EXPORT_PDF", req, { patientId, folderName });

    req.setTimeout(600000);
    res.setTimeout(600000);

    if (!USE_COMPRESSION) {
      await pdfService.generateFolderPdf(patient, folderName, res);
      return;
    }

    // ── Compression service path ──
    const folder = patient.folders.find(
      (f) => f.name.toLowerCase() === folderName.toLowerCase(),
    );
    if (!folder) return res.status(404).json({ success: false, message: "Folder not found" });

    const sourcePdfs = folder.files
      .filter((f) => f.storageKey)
      .map((f) => ({
        public_id: f.storageKey,
        uploaded_at: (f.uploadedAt || f.createdAt || new Date()).toISOString(),
        resource_type: f.resourceType || "image",
        access_mode: f.accessMode || "signed",
        storage_provider: f.storageProvider || "cloudinary",
      }));

    if (sourcePdfs.length === 0) {
      return res.status(400).json({ success: false, message: "No files in folder" });
    }

    const filesInfo = folder.files.map((f) => ({
      file_name: f.fileName,
      page_count: f.pageCount ?? null,
    }));

    const start = Date.now();
    let result;
    try {
      result = await compressionService.compressFolder({
        folderId: String(folder._id),
        userId: String(hospitalId),
        patientId: String(patient._id),
        patientName: patient.patientName,
        remarks: patient.remarks,
        displayName: folder.name,
        filesInfo,
        sourcePdfs,
        targetSizeMb: 5,
      });
    } catch (error) {
      throw error;
    }

    logAudit(hospitalId, "PATIENT_EXPORT_PDF", req, {
      patientId, folderName, compressed: true,
      content_hash: result.content_hash,
      tier_used: result.tier_used, cache_hit: result.cache_hit,
      final_size_bytes: result.final_size_bytes,
      duration_ms: Date.now() - start,
    });

    const upstream = await compressionService.fetchMergedStream(result.merged_url);
    const safeName = encodeURIComponent(`${patient.patientName}_${folderName}.pdf`);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
    if (result.final_size_bytes > 0) res.setHeader("Content-Length", result.final_size_bytes);

    await pipeline(Readable.fromWeb(upstream.body), res);
  } catch (error) {
    if (!res.headersSent) handleCompressionError(error, res, "Folder PDF");
  }
};

/**
 * GET /api/patients/:patientId/folders/:folderName/download/zip
 * Download all files in a folder as a flat ZIP.
 */
export const downloadFolderZip = async (req, res) => {
  try {
    const { patientId, folderName } = req.params;
    const hospitalId = req.hospital?.id;

    const patient = await patientService.getPatientById(hospitalId, patientId);

    logAudit(hospitalId, "PATIENT_EXPORT_ZIP", req, { patientId, folderName });

    req.setTimeout(600000);
    res.setTimeout(600000);

    await zipService.generateFolderZip(patient, folderName, res);
  } catch (error) {
    req.log.error({ event: "folder_zip_error", err: error }, "[Patient Controller] Folder ZIP error");
    if (!res.headersSent) {
      const isNotFound = error.message.includes("not found");
      return res.status(isNotFound ? 404 : 500).json({
        success: false,
        message: isNotFound ? error.message : "Failed to generate folder ZIP",
      });
    }
  }
};

/**
 * Helper function to format file size
 */
function formatFileSize(bytes) {
  if (bytes === 0) return "0 Bytes";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + " " + sizes[i];
}

/**
 * Shared error handler for compression service errors.
 * Maps custom error classes to HTTP status codes.
 */
function handleCompressionError(error, res, context) {
  // Non-compression errors (Patient not found, etc.) — preserve existing behavior
  if (error.message?.includes("not found")) {
    return res.status(404).json({ success: false, message: error.message });
  }

  if (error instanceof compressionService.ServiceBusyError) {
    return res.status(503).json({
      success: false,
      error: "busy",
      detail: `Compression service is at capacity${error.retryAfterSeconds ? `, retry after ${error.retryAfterSeconds}s` : ""}`,
    });
  }

  if (error instanceof compressionService.ServiceTimeoutError) {
    return res.status(504).json({
      success: false,
      error: "processing_timeout",
      detail: "Compression service timed out",
    });
  }

  if (error instanceof compressionService.SourceFetchError) {
    return res.status(502).json({
      success: false,
      error: "source_fetch_failed",
      failed_public_id: error.failedPublicId,
      detail: error.detail,
    });
  }

  if (error instanceof compressionService.ServiceUnavailableError) {
    return res.status(503).json({
      success: false,
      error: "service_unavailable",
      detail: error.message,
    });
  }

  if (error instanceof compressionService.SizeFloorError) {
    const isPatient = context === "Patient PDF";
    const capMb = isPatient ? 10 : 5;
    const folderLabel = error.folderName ? `folder "${error.folderName}"` : "this download";
    const detail = error.ramConstrained
      ? `The ${folderLabel} cannot be compressed to the ${capMb}MB target right now because the server is under heavy load. Please try again in a moment.`
      : `The ${folderLabel} remains ${error.minAchievableMb}MB even at maximum compression, which exceeds the ${capMb}MB target. Please try again with fewer files or a higher limit.`;

    return res.status(413).json({
      success: false,
      error: "size_floor_breached",
      min_achievable_mb: error.minAchievableMb,
      ram_constrained: error.ramConstrained,
      folder_name: error.folderName,
      detail,
    });
  }
  if (error instanceof compressionService.SourceFetchError) {
    return res.status(502).json({
      success: false,
      error: "source_unavailable",
      detail: "Could not fetch source PDF from storage",
    });
  }
  if (error instanceof compressionService.ServiceTimeoutError) {
    return res.status(504).json({
      success: false,
      error: "compression_timeout",
      detail: "Compression took too long. Try per-folder mode.",
    });
  }
  if (error instanceof compressionService.ServiceBusyError) {
    res.set("Retry-After", String(error.retryAfterSeconds));
    return res.status(503).json({
      success: false,
      error: "compression_busy",
      retry_after_seconds: error.retryAfterSeconds,
      folder_name: error.folderName,
      detail: error.folderName
        ? `The compression queue is busy while processing folder "${error.folderName}". Please retry in about ${error.retryAfterSeconds}s.`
        : `Compression service is at capacity. Please retry in ${error.retryAfterSeconds}s.`,
    });
  }
  if (error instanceof compressionService.ServiceUnavailableError) {
    return res.status(503).json({
      success: false,
      error: "service_unavailable",
      detail: "Compression service temporarily down. Try again in a moment.",
    });
  }

  // Fallback for unexpected errors
  logger.error({ event: "compression_unexpected_error", context, err: error }, `[Patient Controller] ${context} error`);
  return res.status(500).json({ success: false, message: `Failed to generate ${context}` });
}

/**
 * GET /api/patients/:patientId/files/:folderName/:fileId/compressed
 * Compress a single file via the compression service and stream it back.
 */
export const downloadFileCompressed = async (req, res) => {
  try {
    const { patientId, folderName, fileId } = req.params;
    const hospitalId = req.hospital?.id;

    const patient = await patientService.getPatientById(hospitalId, patientId);
    if (!patient) return res.status(404).json({ success: false, message: "Patient not found" });

    const folder = patient.folders.find((f) => f.name === folderName);
    if (!folder) return res.status(404).json({ success: false, message: "Folder not found" });

    const file = folder.files.id
      ? folder.files.id(fileId)
      : folder.files.find((f) => String(f._id) === String(fileId));
    if (!file) return res.status(404).json({ success: false, message: "File not found" });

    if (!file.storageKey) {
      return res.status(400).json({ success: false, message: "File has no cloud storage ID" });
    }

    if (!USE_COMPRESSION) {
      // Fallback: proxy the raw file from Cloudinary (same as /stream)
      let fetchUrl = file.fileUrl;
      if (file.accessMode === "signed" && file.storageKey) {
        fetchUrl = await buildSignedUrl({
          publicId: file.storageKey,
          resourceType: file.resourceType || "raw",
          ttlSeconds: 120,
          storageProvider: file.storageProvider || "cloudinary",
        });
      }
      const upstream = await fetch(fetchUrl);
      if (!upstream.ok) return res.status(502).json({ success: false, message: "Failed to fetch file" });

      const safeName = encodeURIComponent(file.fileName);
      res.setHeader("Content-Type", file.mimeType || "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
      const contentLength = upstream.headers.get("content-length");
      if (contentLength) res.setHeader("Content-Length", contentLength);
      await pipeline(Readable.fromWeb(upstream.body), res);
      return;
    }

    // ── Compression service path ──
    logAudit(hospitalId, "PATIENT_EXPORT_PDF", req, { patientId, folderName, fileId, compressed: true });

    req.setTimeout(600000);
    res.setTimeout(600000);

    const start = Date.now();
    const result = await compressionService.compressFolder({
      folderId: String(folder._id),
      userId: String(hospitalId),
      patientId: String(patient._id),
      patientName: patient.patientName,
      displayName: "",  // No cover page for single file
      filesInfo: [],
      sourcePdfs: [{
        public_id: file.storageKey,
        uploaded_at: (file.uploadedAt || file.createdAt || new Date()).toISOString(),
        resource_type: file.resourceType || "image",
        access_mode: file.accessMode || "signed",
        storage_provider: file.storageProvider || "cloudinary",
      }],
      targetSizeMb: 10,
    });

    logAudit(hospitalId, "PATIENT_EXPORT_PDF", req, {
      patientId, folderName, fileId, compressed: true,
      content_hash: result.content_hash,
      tier_used: result.tier_used, cache_hit: result.cache_hit,
      final_size_bytes: result.final_size_bytes,
      duration_ms: Date.now() - start,
    });

    const upstream = await compressionService.fetchMergedStream(result.merged_url);
    const safeName = encodeURIComponent(file.fileName);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
    if (result.final_size_bytes > 0) res.setHeader("Content-Length", result.final_size_bytes);

    await pipeline(Readable.fromWeb(upstream.body), res);
  } catch (error) {
    if (!res.headersSent) handleCompressionError(error, res, "File compressed download");
  }
};

export default {
  createPatient,
  getPatients,
  getPatientById,
  getFolderFiles,
  uploadFile,
  downloadAllPdf,
  downloadFolderPdf,
  downloadAllZip,
  downloadFolderZip,
  downloadFileCompressed,
};
