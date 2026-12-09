/**
 * Per-Hospital Mobile Session Limit Tests
 *
 * Verifies:
 *  1. resolveMobileSessionLimit() returns hospital override or falls back to config.
 *  2. parseMobileSessionLimitInput() validates integer strings 1..50 and empty/null.
 *  3. createSession() enforces per-hospital limit (e.g., 3 allows 3 devices,
 *     4th evicts the oldest; null falls back to default 2, 3rd evicts oldest)
 *     and passes the resolved limit to sendSessionRevokedEmail.
 */

import { jest } from "@jest/globals";

const sessionStore = new Map();
const hospitalStore = new Map();

const makeChain = (rows) => {
  const result = {
    sort: jest.fn(() => result),
    select: jest.fn(() => result),
    lean: jest.fn(async () => rows),
  };
  return result;
};

const SessionMock = {
  find: jest.fn((query) => {
    const matches = [];
    for (const s of sessionStore.values()) {
      if (
        String(s.hospitalId) === String(query.hospitalId) &&
        s.isMobile === query.isMobile &&
        s.isActive === query.isActive &&
        (!query.expiresAt || s.expiresAt > query.expiresAt.$gt)
      ) {
        matches.push({ ...s });
      }
    }
    matches.sort((a, b) => a.createdAt - b.createdAt);
    return makeChain(matches);
  }),
  create: jest.fn(async (doc) => {
    const stored = { ...doc, createdAt: new Date(Date.now() + sessionStore.size) };
    sessionStore.set(String(doc._id), stored);
    return stored;
  }),
  updateMany: jest.fn(async (filter, update) => {
    const ids = new Set((filter._id?.$in || []).map(String));
    for (const [id, s] of sessionStore.entries()) {
      if (ids.has(id)) {
        Object.assign(s, update);
      }
    }
  }),
  updateOne: jest.fn(async () => ({})),
  countDocuments: jest.fn(async () => 0),
};

const HospitalMock = {
  findById: jest.fn((id) => {
    const doc = hospitalStore.get(String(id)) || null;
    return {
      select: jest.fn(() => ({
        lean: jest.fn(async () => doc),
      })),
    };
  }),
};

const sendSessionRevokedEmailMock = jest.fn(async () => {});
const notifySessionRevokedMock = jest.fn(async () => {});

jest.unstable_mockModule("../models/Session.js", () => ({ default: SessionMock }));
jest.unstable_mockModule("../models/Hospital.js", () => ({ default: HospitalMock }));
jest.unstable_mockModule("../services/mail.service.js", () => ({
  sendSessionRevokedEmail: sendSessionRevokedEmailMock,
  sendNewLoginAlertEmail: jest.fn(async () => {}),
}));
jest.unstable_mockModule("../services/push.service.js", () => ({
  notifySessionRevoked: notifySessionRevokedMock,
  notifyNewLogin: jest.fn(async () => {}),
}));
jest.unstable_mockModule("../services/geoip.service.js", () => ({
  geolocateIp: jest.fn(async () => null),
}));

const {
  createSession,
  resolveMobileSessionLimit,
  parseMobileSessionLimitInput,
} = await import("../services/token.service.js");

const seedActiveMobileSessions = (hospitalId, count) => {
  const base = Date.now() - 60_000;
  for (let i = 0; i < count; i++) {
    const id = `sess-${hospitalId}-${i + 1}`;
    sessionStore.set(id, {
      _id: id,
      hospitalId,
      isMobile: true,
      isActive: true,
      userAgent: `Device-${i + 1}`,
      createdAt: new Date(base + i * 1000),
      expiresAt: new Date(Date.now() + 86_400_000),
    });
  }
};

describe("resolveMobileSessionLimit & parseMobileSessionLimitInput", () => {
  test("resolveMobileSessionLimit uses hospital override when valid, otherwise falls back to 2", () => {
    expect(resolveMobileSessionLimit({ mobileSessionLimit: 3 })).toBe(3);
    expect(resolveMobileSessionLimit({ mobileSessionLimit: null })).toBe(2);
    expect(resolveMobileSessionLimit(undefined)).toBe(2);
    expect(resolveMobileSessionLimit({ mobileSessionLimit: 0 })).toBe(2);
  });

  test("parseMobileSessionLimitInput validates 1..50 and empty/null", () => {
    expect(parseMobileSessionLimitInput("")).toEqual({ valid: true, value: null });
    expect(parseMobileSessionLimitInput(null)).toEqual({ valid: true, value: null });
    expect(parseMobileSessionLimitInput(undefined)).toEqual({ valid: true, value: null });
    expect(parseMobileSessionLimitInput("3")).toEqual({ valid: true, value: 3 });
    expect(parseMobileSessionLimitInput(5)).toEqual({ valid: true, value: 5 });

    expect(parseMobileSessionLimitInput("0").valid).toBe(false);
    expect(parseMobileSessionLimitInput("-1").valid).toBe(false);
    expect(parseMobileSessionLimitInput("51").valid).toBe(false);
    expect(parseMobileSessionLimitInput("2.5").valid).toBe(false);
    expect(parseMobileSessionLimitInput("abc").valid).toBe(false);
  });
});

describe("createSession per-hospital mobile limit", () => {
  beforeEach(() => {
    sessionStore.clear();
    hospitalStore.clear();
    jest.clearAllMocks();
  });

  test("hospital with limit=3 allows 3rd mobile login without eviction, 4th evicts oldest", async () => {
    const hospitalId = "hosp-3";
    hospitalStore.set(hospitalId, {
      _id: hospitalId,
      email: "hosp3@example.com",
      mobileSessionLimit: 3,
    });

    seedActiveMobileSessions(hospitalId, 2);
    await createSession(hospitalId, "dev-3", "1.2.3.4", "Device-3", true);
    expect(SessionMock.updateMany).not.toHaveBeenCalled();

    // Now 3 active sessions exist; 4th login must evict Device-1
    await createSession(hospitalId, "dev-4", "1.2.3.4", "Device-4", true);
    expect(SessionMock.updateMany).toHaveBeenCalledTimes(1);
    expect(sessionStore.get(`sess-${hospitalId}-1`).isActive).toBe(false);
    expect(sessionStore.get(`sess-${hospitalId}-1`).revokedReason).toBe("SESSION_LIMIT_EXCEEDED");
    expect(sessionStore.get(`sess-${hospitalId}-2`).isActive).toBe(true);

    // Flush microtasks for async email promise
    await Promise.resolve();
    expect(sendSessionRevokedEmailMock).toHaveBeenCalledWith(
      "hosp3@example.com",
      expect.objectContaining({
        reason: "SESSION_LIMIT_EXCEEDED",
        limit: 3,
      }),
    );
  });

  test("hospital with mobileSessionLimit=null falls back to default 2 (3rd evicts oldest)", async () => {
    const hospitalId = "hosp-default";
    hospitalStore.set(hospitalId, {
      _id: hospitalId,
      email: "default@example.com",
      mobileSessionLimit: null,
    });

    seedActiveMobileSessions(hospitalId, 2);
    await createSession(hospitalId, "dev-3", "1.2.3.4", "Device-3", true);

    expect(SessionMock.updateMany).toHaveBeenCalledTimes(1);
    expect(sessionStore.get(`sess-${hospitalId}-1`).isActive).toBe(false);
    expect(sessionStore.get(`sess-${hospitalId}-2`).isActive).toBe(true);
  });
});
