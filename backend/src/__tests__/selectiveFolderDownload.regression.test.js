/**
 * Regression Tests: Selective Folder Download (PDF & ZIP)
 *
 * Covers:
 *  1. downloadAllPdf:
 *     - Filters by selectedFolders (case-insensitive) and ignores empty folders.
 *     - Returns 400 when selectedFolders is explicitly [].
 *     - Returns 400 when selectedFolders only matches empty or nonexistent folders.
 *     - Defaults to all non-empty folders when selectedFolders is omitted.
 *  2. downloadAllZip:
 *     - Filters by selectedFolders and passes selections to zipService.
 *     - Returns 400 when selectedFolders is explicitly [].
 *     - Returns 400 when selectedFolders only matches empty folders.
 */

import { jest } from "@jest/globals";

const mockPatient = {
  _id: "pat_1",
  patientName: "John Doe",
  folders: [
    {
      _id: "f1",
      name: "Lab Reports",
      files: [{ fileName: "cbc.pdf", storageKey: "k1", size: 1000 }],
    },
    {
      _id: "f2",
      name: "Empty Folder",
      files: [],
    },
    {
      _id: "f3",
      name: "Custom Folder",
      files: [{ fileName: "scan.pdf", storageKey: "k2", size: 2000 }],
    },
  ],
};

const generatePatientPdfMerged = jest.fn(async () => {});
const generatePatientPdfPerFolder = jest.fn(async () => {});
const generatePatientZip = jest.fn(async () => {});
const getPatientById = jest.fn(async () => mockPatient);
const logAudit = jest.fn();

await jest.unstable_mockModule("../services/patient.service.js", () => ({
  getPatientById,
  default: { getPatientById },
}));

await jest.unstable_mockModule("../services/pdf.service.js", () => ({
  generatePatientPdfMerged,
  generatePatientPdfPerFolder,
  default: { generatePatientPdfMerged, generatePatientPdfPerFolder },
}));

await jest.unstable_mockModule("../services/zip.service.js", () => ({
  generatePatientZip,
  default: { generatePatientZip },
}));


await jest.unstable_mockModule("../config/env.js", () => ({
  default: { USE_COMPRESSION_SERVICE: false },
}));

const { downloadAllPdf, downloadAllZip } = await import(
  "../controllers/patient.controller.js"
);

const makeRes = () => {
  const res = {
    statusCode: 200,
    body: null,
    headersSent: false,
    setTimeout: jest.fn(),
    status: jest.fn((code) => {
      res.statusCode = code;
      return res;
    }),
    json: jest.fn((payload) => {
      res.body = payload;
      return res;
    }),
  };
  return res;
};

const makeReq = (body = {}, query = {}) => ({
  params: { patientId: "pat_1" },
  hospital: { id: "hosp_1" },
  body,
  query,
  setTimeout: jest.fn(),
  log: { error: jest.fn() },
});

describe("Selective Folder Download (downloadAllPdf & downloadAllZip)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test("downloadAllPdf passes selectedFolders (case-insensitive) to pdfService", async () => {
    const req = makeReq({
      mode: "merged",
      selectedFolders: ["lab reports", "custom folder"],
    });
    const res = makeRes();

    await downloadAllPdf(req, res);

    expect(res.statusCode).toBe(200);
    expect(generatePatientPdfMerged).toHaveBeenCalledWith(
      mockPatient,
      res,
      ["lab reports", "custom folder"],
    );
  });

  test("downloadAllPdf returns 400 when selectedFolders is explicitly empty []", async () => {
    const req = makeReq({ mode: "merged", selectedFolders: [] });
    const res = makeRes();

    await downloadAllPdf(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.success).toBe(false);
    expect(generatePatientPdfMerged).not.toHaveBeenCalled();
  });

  test("downloadAllPdf returns 400 when selectedFolders only matches empty folders", async () => {
    const req = makeReq({ mode: "merged", selectedFolders: ["Empty Folder"] });
    const res = makeRes();

    await downloadAllPdf(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.success).toBe(false);
    expect(generatePatientPdfMerged).not.toHaveBeenCalled();
  });

  test("downloadAllPdf defaults to all non-empty folders when selectedFolders is omitted", async () => {
    const req = makeReq({ mode: "per-folder" });
    const res = makeRes();

    await downloadAllPdf(req, res);

    expect(res.statusCode).toBe(200);
    expect(generatePatientPdfPerFolder).toHaveBeenCalledWith(mockPatient, res, null);
  });

  test("downloadAllZip passes selectedFolders to zipService", async () => {
    const req = makeReq({ selectedFolders: ["Custom Folder"] });
    const res = makeRes();

    await downloadAllZip(req, res);

    expect(res.statusCode).toBe(200);
    expect(generatePatientZip).toHaveBeenCalledWith(
      mockPatient,
      res,
      ["Custom Folder"],
    );
  });

  test("downloadAllZip returns 400 when selectedFolders is explicitly empty []", async () => {
    const req = makeReq({ selectedFolders: [] });
    const res = makeRes();

    await downloadAllZip(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.success).toBe(false);
    expect(generatePatientZip).not.toHaveBeenCalled();
  });

  test("downloadAllZip returns 400 when selectedFolders only matches empty folders", async () => {
    const req = makeReq({ selectedFolders: ["Empty Folder"] });
    const res = makeRes();

    await downloadAllZip(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.success).toBe(false);
    expect(generatePatientZip).not.toHaveBeenCalled();
  });
});
