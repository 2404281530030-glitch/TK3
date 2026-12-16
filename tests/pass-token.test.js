import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  issuePassTokenForUser,
  PASS_TOKEN_PREFIX,
  PASS_TOKEN_VERSION,
  signPassToken,
  verifyGatePassToken,
  verifyPassToken,
} from "../src/lib/pass-token.server";

const ROOT = path.resolve(import.meta.dir, "..");
const TEST_ROOT_SECRET = "test-only-service-role-secret-never-used-in-prod-0123456789";
const TEST_UID = "11111111-2222-4333-8444-555555555555";
const TEST_CODE = "TK3-8M4P9K2";

function createMockSupabaseForParticipant(row, error = null) {
  return {
    from: (table) => {
      if (table !== "participants") throw new Error(`Unexpected table: ${table}`);
      return {
        select: () => ({
          eq: () => ({
            single: async () => ({ data: row, error }),
          }),
        }),
      };
    },
  };
}

describe("pass-token signing and verification", () => {
  test("signs and verifies a valid paid participant token with version, expiry, uid, and code", () => {
    const issuedAtMs = 1_800_000_000_000;
    const { token, payload } = signPassToken(
      { userId: TEST_UID, participantCode: TEST_CODE },
      { nowMs: issuedAtMs, ttlMs: 3600_000, signingRootSecret: TEST_ROOT_SECRET },
    );

    expect(token.startsWith(`${PASS_TOKEN_PREFIX}.`)).toBe(true);
    expect(payload.v).toBe(PASS_TOKEN_VERSION);
    expect(payload.uid).toBe(TEST_UID);
    expect(payload.code).toBe(TEST_CODE);
    expect(payload.exp - payload.iat).toBe(3600);

    const verified = verifyPassToken(token, {
      nowMs: issuedAtMs + 1000,
      signingRootSecret: TEST_ROOT_SECRET,
    });
    expect(verified).toEqual({ ok: true, payload });
  });

  test("derives a domain-separated key rather than signing with the raw root secret", () => {
    const payload = {
      v: 1,
      uid: TEST_UID,
      code: TEST_CODE,
      iat: 1_800_000_000,
      exp: 1_800_003_600,
    };
    const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
    const signingInput = `${PASS_TOKEN_PREFIX}.${encoded}`;
    const rawSignedSig = createHmac("sha256", TEST_ROOT_SECRET)
      .update(signingInput, "utf8")
      .digest("base64url");

    const res = verifyPassToken(`${signingInput}.${rawSignedSig}`, {
      nowMs: 1_800_000_100_000,
      signingRootSecret: TEST_ROOT_SECRET,
    });
    expect(res).toEqual({ ok: false, reason: "invalid_signature" });
  });

  test("rejects tampered payloads, tampered signatures, and wrong secrets", () => {
    const issuedAtMs = 1_800_000_000_000;
    const { token } = signPassToken(
      { userId: TEST_UID, participantCode: TEST_CODE },
      { nowMs: issuedAtMs, ttlMs: 3600_000, signingRootSecret: TEST_ROOT_SECRET },
    );

    const [prefix, encodedPayload, sig] = token.split(".");
    const tamperedPayload = Buffer.from(
      JSON.stringify({
        v: 1,
        uid: TEST_UID,
        code: "TK3-9999999",
        iat: 1_800_000_000,
        exp: 1_800_003_600,
      }),
      "utf8",
    ).toString("base64url");

    expect(
      verifyPassToken(`${prefix}.${tamperedPayload}.${sig}`, {
        nowMs: issuedAtMs + 1000,
        signingRootSecret: TEST_ROOT_SECRET,
      }),
    ).toEqual({ ok: false, reason: "invalid_signature" });

    const flippedSig = (sig[0] === "A" ? "B" : "A") + sig.slice(1);
    expect(
      verifyPassToken(`${prefix}.${encodedPayload}.${flippedSig}`, {
        nowMs: issuedAtMs + 1000,
        signingRootSecret: TEST_ROOT_SECRET,
      }),
    ).toEqual({ ok: false, reason: "invalid_signature" });

    expect(
      verifyPassToken(token, {
        nowMs: issuedAtMs + 1000,
        signingRootSecret: "different-secret-value",
      }),
    ).toEqual({ ok: false, reason: "invalid_signature" });
  });

  test("rejects expired tokens", () => {
    const issuedAtMs = 1_800_000_000_000;
    const { token } = signPassToken(
      { userId: TEST_UID, participantCode: TEST_CODE },
      { nowMs: issuedAtMs, ttlMs: 60_000, signingRootSecret: TEST_ROOT_SECRET },
    );

    expect(
      verifyPassToken(token, {
        nowMs: issuedAtMs + 60_000,
        signingRootSecret: TEST_ROOT_SECRET,
      }),
    ).toEqual({ ok: false, reason: "expired" });
  });

  test("rejects invalid formats, raw participant codes, and unsupported token versions", () => {
    const invalidInputs = [
      "",
      "TK3-8M4P9K2",
      "not-a-token",
      "TKPASS0.abc.def",
      "TKPASS1.onlytwo",
      "TKPASS1.a.b.c",
      `TKPASS1.${"a".repeat(600)}.sig`,
    ];

    for (const candidate of invalidInputs) {
      expect(verifyPassToken(candidate, { signingRootSecret: TEST_ROOT_SECRET })).toEqual({
        ok: false,
        reason: "invalid_format",
      });
    }

    const derivedKey = createHmac("sha256", TEST_ROOT_SECRET)
      .update("techkriti-gate-pass-signing-key-v1", "utf8")
      .digest();
    const v2Payload = Buffer.from(
      JSON.stringify({
        v: 2,
        uid: TEST_UID,
        code: TEST_CODE,
        iat: 1_800_000_000,
        exp: 1_800_003_600,
      }),
      "utf8",
    ).toString("base64url");
    const v2Input = `${PASS_TOKEN_PREFIX}.${v2Payload}`;
    const v2Sig = createHmac("sha256", derivedKey).update(v2Input, "utf8").digest("base64url");

    expect(
      verifyPassToken(`${v2Input}.${v2Sig}`, {
        nowMs: 1_800_000_100_000,
        signingRootSecret: TEST_ROOT_SECRET,
      }),
    ).toEqual({ ok: false, reason: "unsupported_version" });
  });
});

describe("issuePassTokenForUser & verifyGatePassToken", () => {
  test("refuses to issue a pass token for unpaid or missing participants", async () => {
    const unpaidClient = createMockSupabaseForParticipant({
      user_id: TEST_UID,
      participant_code: TEST_CODE,
      payment_status: "pending",
    });

    await expect(
      issuePassTokenForUser(unpaidClient, TEST_UID, { signingRootSecret: TEST_ROOT_SECRET }),
    ).rejects.toThrow(/payment/i);

    const missingClient = createMockSupabaseForParticipant(null, { message: "Row not found" });
    await expect(
      issuePassTokenForUser(missingClient, TEST_UID, { signingRootSecret: TEST_ROOT_SECRET }),
    ).rejects.toThrow(/not found/i);
  });

  test("issues a verifiable token for paid participants and verifies live payment status at gate", async () => {
    const nowMs = 1_800_000_000_000;
    const paidClient = createMockSupabaseForParticipant({
      user_id: TEST_UID,
      participant_code: TEST_CODE,
      full_name: "Aarav Sharma",
      payment_status: "paid",
      amount_paid: 99,
    });

    const issued = await issuePassTokenForUser(paidClient, TEST_UID, {
      nowMs,
      ttlMs: 3600_000,
      signingRootSecret: TEST_ROOT_SECRET,
    });
    expect(issued.ok).toBe(true);
    expect(issued.token.startsWith(`${PASS_TOKEN_PREFIX}.`)).toBe(true);

    const gateOk = await verifyGatePassToken(issued.token, {
      nowMs: nowMs + 5000,
      signingRootSecret: TEST_ROOT_SECRET,
      adminClient: paidClient,
    });
    expect(gateOk.ok).toBe(true);
    if (gateOk.ok) {
      expect(gateOk.participant.participant_code).toBe(TEST_CODE);
      expect(gateOk.participant.payment_status).toBe("paid");
    }

    // Gate verification must still reject if payment status was revoked/pending in DB
    const unpaidAdmin = createMockSupabaseForParticipant({
      user_id: TEST_UID,
      participant_code: TEST_CODE,
      full_name: "Aarav Sharma",
      payment_status: "pending",
      amount_paid: 0,
    });
    expect(
      await verifyGatePassToken(issued.token, {
        nowMs: nowMs + 5000,
        signingRootSecret: TEST_ROOT_SECRET,
        adminClient: unpaidAdmin,
      }),
    ).toEqual({ ok: false, reason: "unpaid" });

    // Gate verification rejects raw participant_code alone
    expect(
      await verifyGatePassToken(TEST_CODE, {
        nowMs: nowMs + 5000,
        signingRootSecret: TEST_ROOT_SECRET,
        adminClient: paidClient,
      }),
    ).toEqual({ ok: false, reason: "invalid_format" });
  });
});

describe("pass-token client bundle isolation", () => {
  test("client build output never contains pass-token signing implementation or domain key", () => {
    const assetsDir = path.join(ROOT, ".output/public/assets");
    if (!fs.existsSync(assetsDir)) return;

    const jsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith(".js"));
    const forbidden = [
      "techkriti-gate-pass-signing-key-v1",
      "derivePassSigningKey",
      "pass-token.server",
      "TKPASS1",
      "SUPABASE_SERVICE_ROLE_KEY",
    ];

    for (const fileName of jsFiles) {
      const content = fs.readFileSync(path.join(assetsDir, fileName), "utf8");
      for (const marker of forbidden) {
        expect(content).not.toContain(marker);
      }
    }
  });
});
