// Email challenge service against an isolated in-memory replica set.
const { test, describe, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

const { startTestDatabase } = require("../helpers/testDb");
const { createFakeClock } = require("../helpers/fakeMailer");
const { TEST_OTP_SECRET } = require("../helpers/testApp");
const { OTP } = require("../../src/modules/auth/auth.config");
const { EmailChallenge } = require("../../src/modules/auth/emailChallenge.model");
const svc = require("../../src/modules/auth/emailChallenge.service");

const SECRET = TEST_OTP_SECRET;
const EMAIL = "asha.test@iiitkottayam.ac.in";
const PURPOSE = "register";

let db;
before(async () => {
    db = await startTestDatabase();
});
after(async () => {
    await db.stop();
});
beforeEach(async () => {
    await db.clear();
});

const stored = () => EmailChallenge.collection.findOne({ email: EMAIL, purpose: PURPOSE });

function issue(clock, sendCode = true) {
    return svc.issueChallenge({ email: EMAIL, purpose: PURPOSE, sendCode, secret: SECRET, now: clock() });
}

function verify(clock, code) {
    return svc.verifyCode({ email: EMAIL, purpose: PURPOSE, code, secret: SECRET, clock });
}

/** A different code than `code`, still six digits. */
const wrong = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");

describe("hashing and code generation", () => {
    test("codes are six digits from the full range", () => {
        for (let i = 0; i < 200; i += 1) assert.match(svc.generateCode(), /^\d{6}$/);
    });

    test("code hashes are bound to purpose, email and challenge", () => {
        const base = { purpose: "register", email: EMAIL, challengeId: "a".repeat(32), code: "123456" };
        const h = svc.hashCode(SECRET, base);
        assert.equal(h, svc.hashCode(SECRET, { ...base }));
        assert.notEqual(h, svc.hashCode(SECRET, { ...base, purpose: "reset_password" }));
        assert.notEqual(h, svc.hashCode(SECRET, { ...base, email: "ravi@iiitkottayam.ac.in" }));
        assert.notEqual(h, svc.hashCode(SECRET, { ...base, challengeId: "b".repeat(32) }));
        assert.notEqual(h, svc.hashCode("another-secret-value-abcdefghijklmnop", base));
        assert.ok(!h.includes("123456"));
    });

    test("proof hashes are bound to purpose and email", () => {
        const base = { purpose: "register", email: EMAIL, token: "t".repeat(43) };
        const h = svc.hashProof(SECRET, base);
        assert.notEqual(h, svc.hashProof(SECRET, { ...base, purpose: "reset_password" }));
        assert.notEqual(h, svc.hashProof(SECRET, { ...base, email: "ravi@iiitkottayam.ac.in" }));
    });
});

describe("issuing", () => {
    test("stores only a hash, never the code", async () => {
        const clock = createFakeClock();
        const issued = await issue(clock);
        const doc = await stored();
        assert.match(issued.code, /^\d{6}$/);
        assert.ok(!JSON.stringify(doc).includes(issued.code));
        assert.equal(doc.status, "pending");
        assert.equal(doc.expiresAt.getTime(), clock().getTime() + OTP.ttlMs);
    });

    test("resend cooldown of 60 s; a new code invalidates the previous one", async () => {
        const clock = createFakeClock();
        const first = await issue(clock);
        await assert.rejects(issue(clock), { code: "OTP_RESEND_COOLDOWN" });
        clock.advance(OTP.resendCooldownMs - 1);
        await assert.rejects(issue(clock), (error) => error.code === "OTP_RESEND_COOLDOWN" && error.details.retryAfterSeconds === 1);
        clock.advance(1);
        const second = await issue(clock);
        assert.notEqual(second.challengeId, first.challengeId);
        await assert.rejects(verify(clock, first.code), { code: "OTP_INVALID" });
        assert.ok(await verify(clock, second.code));
    });

    test("hourly send limit (5), reset once the window has ended", async () => {
        const clock = createFakeClock();
        for (let i = 0; i < OTP.maxSendsPerWindow; i += 1) {
            await issue(clock);
            clock.advance(OTP.resendCooldownMs);
        }
        await assert.rejects(issue(clock), { code: "OTP_SEND_LIMIT" });
        clock.set(new Date((await stored()).windowStartedAt.getTime() + OTP.windowMs));
        await issue(clock); // new window
        assert.equal((await stored()).sendsInWindow, 1);
    });

    test("concurrent requests: exactly one code is issued", async () => {
        const clock = createFakeClock();
        const results = await Promise.allSettled(Array.from({ length: 10 }, () => issue(clock)));
        assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
        for (const r of results.filter((r) => r.status === "rejected")) assert.equal(r.reason.code, "OTP_RESEND_COOLDOWN");
        assert.equal((await stored()).sendsInWindow, 1);
    });

    test("concurrent requests across many cooldowns never exceed the hourly send limit", async () => {
        const clock = createFakeClock();
        let issued = 0;
        for (let round = 0; round < 8; round += 1) {
            const results = await Promise.allSettled(Array.from({ length: 6 }, () => issue(clock)));
            issued += results.filter((r) => r.status === "fulfilled").length;
            clock.advance(OTP.resendCooldownMs);
        }
        assert.equal(issued, OTP.maxSendsPerWindow);
        assert.equal((await stored()).sendsInWindow, OTP.maxSendsPerWindow);
    });

    test("an 'account exists' notice has no code but the same cooldown and counters", async () => {
        const clock = createFakeClock();
        const notice = await issue(clock, false);
        assert.equal(notice.code, null);
        assert.equal((await stored()).codeHash, null);
        await assert.rejects(issue(clock, false), { code: "OTP_RESEND_COOLDOWN" });
        await assert.rejects(verify(clock, "000000"), { code: "OTP_INVALID" });
    });

    test("purgeAt is never earlier than the end of the rate-limit window", async () => {
        const clock = createFakeClock();
        const { code } = await issue(clock);
        const check = async () => {
            const doc = await stored();
            const windowEnd = doc.windowStartedAt.getTime() + OTP.windowMs;
            assert.ok(doc.purgeAt.getTime() >= windowEnd, "purgeAt >= window end");
            assert.ok(doc.purgeAt.getTime() >= doc.expiresAt.getTime());
        };
        await check();
        await assert.rejects(verify(clock, wrong(code)));
        await check();
        clock.advance(OTP.resendCooldownMs);
        const second = await issue(clock);
        await check();
        await verify(clock, second.code);
        await check();
    });
});

describe("verifying", () => {
    test("correct code gives a proof; the code cannot be used again", async () => {
        const clock = createFakeClock();
        const { code } = await issue(clock);
        const result = await verify(clock, code);
        assert.match(result.proof, svc.PROOF_PATTERN);
        assert.equal(result.proofExpiresAt.getTime(), clock().getTime() + OTP.proofTtlMs);
        const doc = await stored();
        assert.equal(doc.status, "verified");
        assert.ok(!JSON.stringify(doc).includes(result.proof));
        await assert.rejects(verify(clock, code), { code: "OTP_INVALID" });
    });

    test("expiry is checked explicitly: 5 minutes, not a millisecond more", async () => {
        const clock = createFakeClock();
        const { code } = await issue(clock);
        clock.advance(OTP.ttlMs);
        await assert.rejects(verify(clock, code), { code: "OTP_EXPIRED" });
    });

    test("five wrong codes lock the challenge, even before the correct one", async () => {
        const clock = createFakeClock();
        const { code } = await issue(clock);
        for (let i = 1; i <= OTP.maxAttempts; i += 1) {
            await assert.rejects(verify(clock, wrong(code)), (e) => e.code === "OTP_INVALID" && e.details.attemptsRemaining === OTP.maxAttempts - i);
        }
        await assert.rejects(verify(clock, code), { code: "OTP_ATTEMPTS_EXCEEDED" });
    });

    test("concurrent wrong guesses never exceed 5 attempts", async () => {
        const clock = createFakeClock();
        const { code } = await issue(clock);
        await Promise.allSettled(Array.from({ length: 25 }, () => verify(clock, wrong(code))));
        const doc = await stored();
        assert.equal(doc.attempts, OTP.maxAttempts);
        assert.equal(doc.verificationsInWindow, OTP.maxAttempts);
    });

    test("concurrent correct verifications yield exactly one proof", async () => {
        const clock = createFakeClock();
        const { code } = await issue(clock);
        const results = await Promise.allSettled(Array.from({ length: 8 }, () => verify(clock, code)));
        assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    });

    test("the hourly verification budget (10) cannot be reset by requesting new codes", async () => {
        const clock = createFakeClock();
        let total = 0;
        for (let round = 0; round < 4; round += 1) {
            const { code } = await issue(clock);
            // Concurrent guesses against each fresh challenge.
            const results = await Promise.allSettled(Array.from({ length: 6 }, () => verify(clock, wrong(code))));
            total += results.filter((r) => r.reason?.code === "OTP_INVALID").length;
            clock.advance(OTP.resendCooldownMs);
        }
        assert.equal(total, OTP.maxVerificationsPerWindow);
        assert.equal((await stored()).verificationsInWindow, OTP.maxVerificationsPerWindow);
        const { code } = await issue(clock);
        await assert.rejects(verify(clock, code), { code: "OTP_VERIFY_LIMIT" }); // even the right code
        // Once the window has ended, a new code can be verified again.
        clock.set(new Date((await stored()).windowStartedAt.getTime() + OTP.windowMs));
        const fresh = await issue(clock);
        assert.ok(await verify(clock, fresh.code));
        assert.equal((await stored()).verificationsInWindow, 1);
    });

    test("a successful attempt also uses one unit of the hourly budget (documented, conservative)", async () => {
        const clock = createFakeClock();
        const { code } = await issue(clock);
        await verify(clock, code);
        assert.equal((await stored()).verificationsInWindow, 1);
    });

    test("a code that expires between reservation and proof issuance yields no proof", async () => {
        const base = createFakeClock();
        const { code } = await issue(base);
        const reserveAt = new Date(base().getTime() + OTP.ttlMs - 1); // valid at reservation
        const transitionAt = new Date(base().getTime() + OTP.ttlMs); // expired at the proof write
        const times = [reserveAt, transitionAt];
        const clock = () => times.shift() ?? transitionAt;
        await assert.rejects(verify(clock, code), { code: "OTP_EXPIRED" });
        const doc = await stored();
        assert.equal(doc.status, "pending");
        assert.equal(doc.proofHash, null);
    });

    test("a new code issued after verification replaces the unused proof", async () => {
        const clock = createFakeClock();
        const first = await issue(clock);
        const { proof } = await verify(clock, first.code);
        clock.advance(OTP.resendCooldownMs);
        await issue(clock);
        assert.equal(
            await svc.consumeProof({ email: EMAIL, purpose: PURPOSE, proof, secret: SECRET, now: clock() }),
            false
        );
    });
});

describe("delivery failures", () => {
    test("a failure invalidates that code and releases its cooldown", async () => {
        const clock = createFakeClock();
        const first = await issue(clock);
        await svc.markDeliveryFailed({ email: EMAIL, purpose: PURPOSE, challengeId: first.challengeId, now: clock() });
        await assert.rejects(verify(clock, first.code), { code: "OTP_INVALID" });
        await issue(clock); // no cooldown
        assert.equal((await stored()).sendsInWindow, 2, "the failed send still counts towards the hourly limit");
    });

    test("a delayed failure of an OLD send never touches a newer challenge or its cooldown", async () => {
        const clock = createFakeClock();
        const first = await issue(clock);
        clock.advance(OTP.resendCooldownMs);
        const second = await issue(clock);
        await svc.markDeliveryFailed({ email: EMAIL, purpose: PURPOSE, challengeId: first.challengeId, now: clock() });
        const doc = await stored();
        assert.equal(doc.challengeId, second.challengeId);
        assert.equal(doc.status, "pending");
        assert.equal(doc.resendAvailableAt.getTime(), second.resendAvailableAt.getTime());
        await assert.rejects(issue(clock), { code: "OTP_RESEND_COOLDOWN" });
        assert.ok(await verify(clock, second.code));
    });
});

describe("proofs", () => {
    async function verifiedProof(clock) {
        const { code } = await issue(clock);
        return (await verify(clock, code)).proof;
    }
    const consume = (clock, overrides = {}) =>
        svc.consumeProof({ email: EMAIL, purpose: PURPOSE, secret: SECRET, now: clock(), ...overrides });

    test("single use", async () => {
        const clock = createFakeClock();
        const proof = await verifiedProof(clock);
        assert.equal(await consume(clock, { proof }), true);
        assert.equal(await consume(clock, { proof }), false);
    });

    test("concurrent consumption: exactly one succeeds", async () => {
        const clock = createFakeClock();
        const proof = await verifiedProof(clock);
        const results = await Promise.all(Array.from({ length: 8 }, () => consume(clock, { proof })));
        assert.equal(results.filter(Boolean).length, 1);
    });

    test("expires after 10 minutes", async () => {
        const clock = createFakeClock();
        const proof = await verifiedProof(clock);
        clock.advance(OTP.proofTtlMs);
        assert.equal(await consume(clock, { proof }), false);
    });

    test("bound to email and purpose; malformed proofs are rejected", async () => {
        const clock = createFakeClock();
        const proof = await verifiedProof(clock);
        assert.equal(await consume(clock, { proof, email: "ravi.test@iiitkottayam.ac.in" }), false);
        assert.equal(await consume(clock, { proof, purpose: "reset_password" }), false);
        for (const bad of [undefined, "", "x", proof + "A", { $ne: null }]) {
            assert.equal(await consume(clock, { proof: bad }), false);
        }
        assert.equal(await consume(clock, { proof }), true);
    });
});
