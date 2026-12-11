/**
 * Regression Tests: Per-Hospital Mobile Device Limit (Controllers)
 *
 * Covers:
 *  1. registerHospital: valid limit ("4"), blank/omitted (null), invalid ("0").
 *  2. updateHospital:
 *     - Admin editing another hospital updates mobileSessionLimit + audit diff.
 *     - Admin editing OWN hospital (req.isSelf = true, role = "admin") updates mobileSessionLimit.
 *     - Regular hospital editing own hospital (req.isSelf = true, role = "hospital") CANNOT change mobileSessionLimit.
 *     - Invalid limit ("0", "51", "abc") returns 400.
 *     - Blank "" resets mobileSessionLimit to null.
 *  3. checkSessionConflict:
 *     - Uses hospital.mobileSessionLimit (e.g. 3 -> 2 active = no conflict, 3 active = conflict with sessionLimit: 3).
 *     - Falls back to default 2 when mobileSessionLimit is null.
 */

import { jest } from "@jest/globals";

const hospitalStore = new Map();
const sessionList = [];
const auditLogs = [];

const makeRes = () => {
  const res = {
    statusCode: 200,
    body: null,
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

const HospitalMock = {
  findOne: jest.fn(async (query) => {
    for (const h of hospitalStore.values()) {
      if (query._id?.$ne && String(h._id) === String(query._id.$ne)) continue;
      if (query.email && h.email === query.email) return h;
      if (query.phone && h.phone === query.phone) return h;
      if (query.$or) {
        const match = query.$or.some((cond) =>
          (cond.email && h.email === cond.email) || (cond.phone && h.phone === cond.phone),
        );
        if (match) return h;
      }
    }
    return null;
  }),
  findById: jest.fn((id) => {
    const doc = hospitalStore.get(String(id)) || null;
    if (!doc) return Promise.resolve(null);
    const wrapped = {
      ...doc,
      save: jest.fn(async () => {
        hospitalStore.set(String(wrapped._id), { ...wrapped });
        return wrapped;
      }),
    };
    return Promise.resolve(wrapped);
  }),
  create: jest.fn(async (data) => {
    const doc = { _id: `hosp-${hospitalStore.size + 1}`, ...data };
    hospitalStore.set(String(doc._id), doc);
    return doc;
  }),
};

const SessionMock = {
  find: jest.fn((query) => {
    const matches = sessionList.filter(
      (s) =>
        String(s.hospitalId) === String(query.hospitalId) &&
        s.isMobile === query.isMobile &&
        s.isActive === query.isActive &&
        s.expiresAt > query.expiresAt.$gt,
    );
    const chain = {
      select: jest.fn(() => chain),
      sort: jest.fn(() => chain),
      lean: jest.fn(async () => matches),
    };
    return chain;
  }),
  updateMany: jest.fn(async () => ({})),
};

const AuditLogMock = {
  create: jest.fn(async (entry) => {
    auditLogs.push(entry);
    return entry;
  }),
};

jest.unstable_mockModule("../models/Hospital.js", () => ({ default: HospitalMock }));
jest.unstable_mockModule("../models/Session.js", () => ({ default: SessionMock }));
jest.unstable_mockModule("../models/AuditLog.js", () => ({ default: AuditLogMock }));
jest.unstable_mockModule("../services/mail.service.js", () => ({
  sendWelcomeEmail: jest.fn(async () => true),
  sendOTPEmail: jest.fn(async () => true),
  sendContactChangedNoticeEmail: jest.fn(async () => true),
  sendAccountDisabledEmail: jest.fn(async () => true),
  sendAccountEnabledEmail: jest.fn(async () => true),
  sendAccountDeletedEmail: jest.fn(async () => true),
  sendAccountLockedEmail: jest.fn(async () => true),
  sendForgotPasswordOtpEmail: jest.fn(async () => true),
  sendLogoutConfirmationEmail: jest.fn(async () => true),
  sendPasswordChangedEmail: jest.fn(async () => true),
  sendPasswordResetNoticeEmail: jest.fn(async () => true),
  sendSessionRevokedEmail: jest.fn(async () => true),
  sendNewLoginAlertEmail: jest.fn(async () => true),
}));
jest.unstable_mockModule("../services/push.service.js", () => ({
  notifyNewLogin: jest.fn(async () => {}),
  notifyPasswordChanged: jest.fn(async () => {}),
  notifySessionRevoked: jest.fn(async () => {}),
}));
jest.unstable_mockModule("../services/storage.service.js", () => ({
  uploadBuffer: jest.fn(async () => ({ success: true, url: "https://cdn.example.com/logo.png" })),
}));
jest.unstable_mockModule("../services/geoip.service.js", () => ({
  geolocateIp: jest.fn(async () => null),
}));
jest.unstable_mockModule("../services/redis.service.js", () => ({
  consumeBiometricChallenge: jest.fn(),
  deleteForgotPasswordOtp: jest.fn(),
  deletePartialRegistration: jest.fn(),
  getForgotPasswordLastSent: jest.fn(),
  getLastOTPSent: jest.fn(),
  getPartialRegistration: jest.fn(),
  peekBiometricChallenge: jest.fn(),
  setBiometricChallenge: jest.fn(),
  setForgotPasswordLastSent: jest.fn(),
  setForgotPasswordOtp: jest.fn(),
  setLastOTPSent: jest.fn(),
  setOTP: jest.fn(),
  setPartialRegistration: jest.fn(),
  verifyForgotPasswordOtp: jest.fn(),
  verifyOTP: jest.fn(),
  setContactChangeRequest: jest.fn(),
  getContactChangeRequest: jest.fn(),
  verifyContactChangeOtp: jest.fn(),
  deleteContactChangeRequest: jest.fn(),
}));
jest.unstable_mockModule("../utils/hash.js", () => ({
  hashPassword: jest.fn(async () => "hashed-pw"),
  comparePassword: jest.fn(async () => true),
}));

const { registerHospital, checkSessionConflict } = await import("../controllers/auth.controller.js");
const { updateHospital } = await import("../controllers/hospitals.controller.js");

const makeReq = (overrides = {}) => ({
  body: {},
  params: {},
  headers: { "user-agent": "Jest" },
  ip: "127.0.0.1",
  log: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
  ...overrides,
});

describe("registerHospital mobileSessionLimit regression", () => {
  beforeEach(() => {
    hospitalStore.clear();
    auditLogs.length = 0;
    jest.clearAllMocks();
  });

  test("persists valid mobileSessionLimit string from multipart form", async () => {
    const req = makeReq({
      body: {
        hospitalName: "Apollo Care",
        email: "apollo@example.com",
        phoneNumber: "9876543210",
        mobileSessionLimit: "4",
      },
    });
    const res = makeRes();

    await registerHospital(req, res);

    expect(res.statusCode).toBe(201);
    expect(HospitalMock.create).toHaveBeenCalledWith(
      expect.objectContaining({ mobileSessionLimit: 4 }),
    );
  });

  test("stores null when mobileSessionLimit is omitted or blank", async () => {
    const req = makeReq({
      body: {
        hospitalName: "City Clinic",
        email: "city@example.com",
        phoneNumber: "9876543211",
        mobileSessionLimit: "",
      },
    });
    const res = makeRes();

    await registerHospital(req, res);

    expect(res.statusCode).toBe(201);
    expect(HospitalMock.create).toHaveBeenCalledWith(
      expect.objectContaining({ mobileSessionLimit: null }),
    );
  });

  test("rejects invalid mobileSessionLimit (0) with 400", async () => {
    const req = makeReq({
      body: {
        hospitalName: "Bad Clinic",
        email: "bad@example.com",
        phoneNumber: "9876543212",
        mobileSessionLimit: "0",
      },
    });
    const res = makeRes();

    await registerHospital(req, res);

    expect(res.statusCode).toBe(400);
    expect(HospitalMock.create).not.toHaveBeenCalled();
  });
});

describe("updateHospital mobileSessionLimit regression", () => {
  beforeEach(() => {
    hospitalStore.clear();
    auditLogs.length = 0;
    jest.clearAllMocks();
    hospitalStore.set("h-1", {
      _id: "h-1",
      hospitalName: "Target Hospital",
      email: "target@example.com",
      phone: "+919876543210",
      address: "Main St",
      isActive: true,
      role: "hospital",
      mobileSessionLimit: 2,
    });
    hospitalStore.set("admin-1", {
      _id: "admin-1",
      hospitalName: "Admin Hospital",
      email: "admin@example.com",
      phone: "+919876543299",
      address: "HQ",
      isActive: true,
      role: "admin",
      mobileSessionLimit: 2,
    });
  });

  test("admin editing another hospital updates mobileSessionLimit and audits it", async () => {
    const req = makeReq({
      params: { id: "h-1" },
      isSelf: false,
      hospital: { id: "admin-1", role: "admin" },
      body: {
        hospitalName: "Target Hospital",
        email: "target@example.com",
        phone: "9876543210",
        mobileSessionLimit: "5",
      },
    });
    const res = makeRes();

    await updateHospital(req, res);

    expect(res.statusCode).toBe(200);
    expect(hospitalStore.get("h-1").mobileSessionLimit).toBe(5);
    expect(auditLogs[0]?.details?.changedFields).toContain("mobileSessionLimit");
  });

  test("admin editing OWN hospital (isSelf=true, role=admin) CAN update mobileSessionLimit", async () => {
    const req = makeReq({
      params: { id: "admin-1" },
      isSelf: true,
      hospital: { id: "admin-1", role: "admin" },
      body: {
        hospitalName: "Admin Hospital",
        email: "admin@example.com",
        phone: "9876543299",
        mobileSessionLimit: "3",
      },
    });
    const res = makeRes();

    await updateHospital(req, res);

    expect(res.statusCode).toBe(200);
    expect(hospitalStore.get("admin-1").mobileSessionLimit).toBe(3);
  });

  test("regular hospital editing own hospital (isSelf=true, role=hospital) CANNOT raise its own limit", async () => {
    const req = makeReq({
      params: { id: "h-1" },
      isSelf: true,
      hospital: { id: "h-1", role: "hospital" },
      body: {
        hospitalName: "Target Hospital",
        email: "target@example.com",
        phone: "9876543210",
        mobileSessionLimit: "50",
      },
    });
    const res = makeRes();

    await updateHospital(req, res);

    expect(res.statusCode).toBe(200);
    expect(hospitalStore.get("h-1").mobileSessionLimit).toBe(2);
  });

  test("admin sending blank resets mobileSessionLimit to null, invalid returns 400", async () => {
    const badReq = makeReq({
      params: { id: "h-1" },
      isSelf: false,
      hospital: { id: "admin-1", role: "admin" },
      body: {
        hospitalName: "Target Hospital",
        email: "target@example.com",
        phone: "9876543210",
        mobileSessionLimit: "51",
      },
    });
    const badRes = makeRes();
    await updateHospital(badReq, badRes);
    expect(badRes.statusCode).toBe(400);

    const blankReq = makeReq({
      params: { id: "h-1" },
      isSelf: false,
      hospital: { id: "admin-1", role: "admin" },
      body: {
        hospitalName: "Target Hospital",
        email: "target@example.com",
        phone: "9876543210",
        mobileSessionLimit: "",
      },
    });
    const blankRes = makeRes();
    await updateHospital(blankReq, blankRes);
    expect(blankRes.statusCode).toBe(200);
    expect(hospitalStore.get("h-1").mobileSessionLimit).toBeNull();
  });

  test("updating hospital with a new logo file succeeds and audits logoUrl", async () => {
    const req = makeReq({
      params: { id: "h-1" },
      isSelf: false,
      hospital: { id: "admin-1", role: "admin" },
      file: { buffer: Buffer.from("fake-png"), mimetype: "image/png" },
      body: {
        hospitalName: "Target Hospital",
        email: "target@example.com",
        phone: "9876543210",
      },
    });
    const res = makeRes();

    await updateHospital(req, res);

    expect(res.statusCode).toBe(200);
    expect(hospitalStore.get("h-1").logoUrl).toBe("https://cdn.example.com/logo.png");
    expect(auditLogs[0]?.details?.changedFields).toContain("logoUrl");
  });
});

describe("checkSessionConflict per-hospital limit regression", () => {
  beforeEach(() => {
    hospitalStore.clear();
    sessionList.length = 0;
    jest.clearAllMocks();
  });

  test("hospital with limit=3 has no conflict at 2 sessions, conflict at 3 sessions", async () => {
    hospitalStore.set("h-3", {
      _id: "h-3",
      email: "h3@example.com",
      phone: "+919876543210",
      role: "hospital",
      mobileSessionLimit: 3,
    });

    const future = new Date(Date.now() + 86_400_000);
    sessionList.push(
      { hospitalId: "h-3", isMobile: true, isActive: true, expiresAt: future, platform: "android", createdAt: new Date(1000) },
      { hospitalId: "h-3", isMobile: true, isActive: true, expiresAt: future, platform: "android", createdAt: new Date(2000) },
    );

    const req1 = makeReq({
      headers: { "x-client-type": "Android" },
      body: { identifier: "h3@example.com" },
    });
    const res1 = makeRes();
    await checkSessionConflict(req1, res1);
    expect(res1.statusCode).toBe(200);
    expect(res1.body.conflict).toBe(false);

    // Add 3rd active mobile session -> next login would exceed 3
    sessionList.push({
      hospitalId: "h-3", isMobile: true, isActive: true, expiresAt: future, platform: "android", createdAt: new Date(3000),
    });
    const res2 = makeRes();
    await checkSessionConflict(req1, res2);
    expect(res2.statusCode).toBe(200);
    expect(res2.body.conflict).toBe(true);
    expect(res2.body.sessionCount).toBe(3);
    expect(res2.body.sessionLimit).toBe(3);
  });

  test("hospital with limit=null falls back to default 2", async () => {
    hospitalStore.set("h-def", {
      _id: "h-def",
      email: "hdef@example.com",
      phone: "+919876543211",
      role: "hospital",
      mobileSessionLimit: null,
    });

    const future = new Date(Date.now() + 86_400_000);
    sessionList.push(
      { hospitalId: "h-def", isMobile: true, isActive: true, expiresAt: future, platform: "android", createdAt: new Date(1000) },
      { hospitalId: "h-def", isMobile: true, isActive: true, expiresAt: future, platform: "android", createdAt: new Date(2000) },
    );

    const req = makeReq({
      headers: { "x-client-type": "Android" },
      body: { identifier: "hdef@example.com" },
    });
    const res = makeRes();
    await checkSessionConflict(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.conflict).toBe(true);
    expect(res.body.sessionCount).toBe(2);
    expect(res.body.sessionLimit).toBe(2);
  });
});
