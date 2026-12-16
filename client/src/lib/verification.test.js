import { test, describe, afterEach } from "node:test";
import assert from "node:assert/strict";

import {
    INSTITUTIONAL_DOMAIN,
    validateInstitutionalEmail,
    validateOtp,
    validateRegistrationDetails,
    secondsUntil,
    localDeadline,
    formatCountdown,
    registrationErrorStep
} from "./verification.js";
import { auth } from "./endpoints.js";

describe("validateInstitutionalEmail", () => {
    test("accepts the exact institutional domain and normalises case and spaces", () => {
        const result = validateInstitutionalEmail("  Asha.M@IIITKottayam.ac.in ");
        assert.equal(result.ok, true);
        assert.equal(result.email, "asha.m@iiitkottayam.ac.in");
        assert.equal(result.error, null);
    });

    test("rejects other domains, subdomains and look-alikes", () => {
        for (const email of [
            "asha@gmail.com",
            "asha@student.iiitkottayam.ac.in",
            "asha@iiitkottayam.ac.in.evil.com",
            "asha@xiiitkottayam.ac.in",
            "iiitkottayam.ac.in@gmail.com"
        ]) {
            const result = validateInstitutionalEmail(email);
            assert.equal(result.ok, false, email);
            assert.match(result.error, new RegExp(`@${INSTITUTIONAL_DOMAIN.replace(/\./g, "\\.")}`), email);
        }
    });

    test("requires a value and a well-formed address", () => {
        assert.equal(validateInstitutionalEmail("").error, "Email is required.");
        assert.equal(validateInstitutionalEmail("not-an-email").error, "Enter a valid email address.");
        assert.equal(validateInstitutionalEmail(`${"a".repeat(250)}@iiitkottayam.ac.in`).ok, false);
    });
});

describe("validateOtp", () => {
    test("accepts exactly six digits, ignoring spaces from pasting", () => {
        assert.deepEqual(validateOtp("123456"), { ok: true, code: "123456", error: null });
        assert.equal(validateOtp(" 123 456 ").code, "123456");
    });

    test("rejects empty, short, long and non-digit codes", () => {
        assert.equal(validateOtp("").ok, false);
        for (const code of ["12345", "1234567", "12a456", "١٢٣٤٥٦"]) assert.equal(validateOtp(code).ok, false, code);
    });
});

describe("validateRegistrationDetails", () => {
    test("returns a body without email and drops an empty contact", () => {
        const result = validateRegistrationDetails({ displayName: " Asha ", password: "longenough", contact: "  " });
        assert.equal(result.ok, true);
        assert.deepEqual(result.value, { displayName: "Asha", password: "longenough" });
    });

    test("keeps a contact and reports field errors", () => {
        assert.equal(validateRegistrationDetails({ displayName: "Asha", password: "longenough", contact: "Hostel B" }).value.contact, "Hostel B");
        const bad = validateRegistrationDetails({ displayName: "", password: "short", contact: "" });
        assert.equal(bad.ok, false);
        assert.ok(bad.errors.displayName);
        assert.match(bad.errors.password, /at least 8/);
        assert.match(validateRegistrationDetails({ displayName: "Asha", password: "", contact: "" }).errors.password, /required/);
        assert.match(validateRegistrationDetails({ displayName: "Asha", password: "€".repeat(30), contact: "" }).errors.password, /72 bytes/);
    });
});

describe("countdowns", () => {
    test("secondsUntil rounds up, never goes negative and tolerates bad input", () => {
        const now = Date.parse("2026-12-16T10:00:00.000Z");
        assert.equal(secondsUntil("2026-12-16T10:01:00.000Z", now), 60);
        assert.equal(secondsUntil("2026-12-16T10:00:00.500Z", now), 1);
        assert.equal(secondsUntil("2026-12-16T09:59:00.000Z", now), 0);
        assert.equal(secondsUntil("nonsense", now), 0);
        assert.equal(secondsUntil(undefined, new Date(now)), 0);
    });

    test("localDeadline counts server-measured durations on the device clock (wrong device clocks are harmless)", () => {
        const deviceNow = Date.parse("2026-12-16T10:00:00.000Z");
        // The device clock is 15 minutes fast: the server's absolute times look already past...
        const serverExpiry = "2026-12-16T09:50:00.000Z";
        assert.equal(secondsUntil(serverExpiry, deviceNow), 0);
        // ...but the duration still gives the full 10 minutes.
        const deadline = localDeadline(600, serverExpiry, deviceNow);
        assert.equal(secondsUntil(deadline, deviceNow), 600);
        assert.equal(secondsUntil(deadline, deviceNow + 599_500), 1);
        assert.equal(localDeadline(0, null, deviceNow), deviceNow);
    });

    test("localDeadline falls back to the absolute time, or null", () => {
        assert.equal(localDeadline(undefined, "2026-12-16T10:01:00.000Z"), Date.parse("2026-12-16T10:01:00.000Z"));
        assert.equal(localDeadline(-5, "nonsense"), null);
        assert.equal(localDeadline(Number.NaN, undefined), null);
    });

    test("formatCountdown shows m:ss", () => {
        assert.equal(formatCountdown(300), "5:00");
        assert.equal(formatCountdown(75), "1:15");
        assert.equal(formatCountdown(5), "0:05");
        assert.equal(formatCountdown(-3), "0:00");
    });
});

describe("registrationErrorStep", () => {
    test("an invalid or used proof restarts at the email step and discards the proof", () => {
        const result = registrationErrorStep({ code: "REGISTRATION_PROOF_INVALID" });
        assert.equal(result.step, "email");
        assert.equal(result.clearProof, true);
    });

    test("email delivery failures return to the email step so the user can retry", () => {
        for (const code of ["EMAIL_DELIVERY_FAILED", "EMAIL_UNAVAILABLE"]) {
            assert.equal(registrationErrorStep({ code }).step, "email", code);
        }
    });

    test("code errors stay on the code step and report remaining attempts", () => {
        assert.match(registrationErrorStep({ code: "OTP_INVALID", details: { attemptsRemaining: 3 } }).message, /3 attempts left/);
        assert.match(registrationErrorStep({ code: "OTP_INVALID", details: { attemptsRemaining: 1 } }).message, /1 attempt left/);
        assert.match(registrationErrorStep({ code: "OTP_INVALID", details: { attemptsRemaining: 0 } }).message, /Request a new code/);
        for (const code of ["OTP_EXPIRED", "OTP_ATTEMPTS_EXCEEDED", "OTP_VERIFY_LIMIT"]) {
            assert.equal(registrationErrorStep({ code }).step, "code", code);
        }
    });

    test("send cooldowns are shown in place with the retry delay", () => {
        const result = registrationErrorStep({ code: "OTP_RESEND_COOLDOWN", message: "Please wait.", details: { retryAfterSeconds: 42 } });
        assert.equal(result.step, null);
        assert.equal(result.retryAfterSeconds, 42);
        assert.match(result.message, /0:42/);
        assert.equal(registrationErrorStep({ code: "OTP_SEND_LIMIT", message: "x" }).retryAfterSeconds, 0);
    });

    test("only a resend cooldown means a code may be waiting; the hourly send limit does not", () => {
        assert.equal(registrationErrorStep({ code: "OTP_RESEND_COOLDOWN", message: "x", details: { retryAfterSeconds: 30 } }).codeMayBePending, true);
        const limit = registrationErrorStep({ code: "OTP_SEND_LIMIT", message: "Too many codes.", details: { retryAfterSeconds: 1800 } });
        assert.equal(limit.codeMayBePending, false);
        assert.match(limit.message, /30:00/);
    });

    test("unknown errors fall back to the server message", () => {
        assert.equal(registrationErrorStep({ code: "NETWORK_ERROR", message: "Offline" }).message, "Offline");
        assert.equal(registrationErrorStep(undefined).step, null);
    });
});

describe("verification endpoints", () => {
    const originalFetch = globalThis.fetch;
    afterEach(() => {
        globalThis.fetch = originalFetch;
    });

    function recordFetch(status = 200, body = {}) {
        const calls = [];
        globalThis.fetch = async (url, init) => {
            calls.push({ url, init });
            return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
        };
        return calls;
    }

    test("codes and registration proofs travel only in POST bodies, never in URLs", async () => {
        const calls = recordFetch();
        const proof = "P".repeat(43);
        await auth.requestRegisterCode("asha@iiitkottayam.ac.in");
        await auth.verifyRegisterCode("asha@iiitkottayam.ac.in", "123456");
        await auth.register({ email: "asha@iiitkottayam.ac.in", registrationProof: proof, displayName: "Asha", password: "longenough" });

        assert.deepEqual(calls.map((c) => c.url), ["/api/auth/register/request-code", "/api/auth/register/verify-code", "/api/auth/register"]);
        for (const call of calls) {
            assert.equal(call.init.method, "POST");
            assert.equal(call.url.includes("?"), false);
            assert.equal(call.url.includes(proof), false);
            assert.equal(call.url.includes("123456"), false);
        }
        assert.deepEqual(JSON.parse(calls[1].init.body), { email: "asha@iiitkottayam.ac.in", code: "123456" });
        assert.equal(JSON.parse(calls[2].init.body).registrationProof, proof);
    });

    test("options and demo login use their own paths", async () => {
        const calls = recordFetch();
        await auth.options();
        await auth.demoLogin("asha");
        assert.equal(calls[0].url, "/api/auth/options");
        assert.equal(calls[0].init.method, "GET");
        assert.equal(calls[1].url, "/api/auth/demo-login");
        assert.deepEqual(JSON.parse(calls[1].init.body), { accountId: "asha" });
    });

    test("a 401 from verification calls is not reported as an expired session", async () => {
        recordFetch(401, { error: { code: "UNAUTHENTICATED", message: "no" } });
        const { onSessionExpired } = await import("./api.js");
        let expired = 0;
        const stop = onSessionExpired(() => expired++);
        try {
            await assert.rejects(auth.verifyRegisterCode("asha@iiitkottayam.ac.in", "123456"));
            await assert.rejects(auth.register({}));
        } finally {
            stop();
        }
        assert.equal(expired, 0);
    });
});
