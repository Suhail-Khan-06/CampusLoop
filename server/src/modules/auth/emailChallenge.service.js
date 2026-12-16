// Email verification challenges: issuing codes, verifying them, issuing and
// consuming single-use proofs.
//
// Concurrency rules (see docs/SPEC.md, "Email verification"):
// - Every write is ONE conditional findOneAndUpdate. All limits live in the
//   filter, so concurrent requests cannot jointly exceed them.
// - The per-email window is reset inside the same write that uses it.
// - Every mutation of a specific challenge filters on its random challengeId.
// - Times come from the injected clock and are checked explicitly.
// Codes and proofs are never stored in plain text and never logged.

const crypto = require("node:crypto");
const HttpError = require("../../utils/HttpError");
const { EmailChallenge } = require("./emailChallenge.model");
const { OTP } = require("./auth.config");

const W = OTP.windowMs;

// ---------- hashing ----------

function hmac(secret, text) {
    return crypto.createHmac("sha256", secret).update(text, "utf8").digest("hex");
}

/** HMAC of a code, bound to purpose, email and the specific challenge. */
function hashCode(secret, { purpose, email, challengeId, code }) {
    return hmac(secret, `otp|v1|${purpose}|${email}|${challengeId}|${code}`);
}

/** HMAC of a proof token, bound to purpose and email. */
function hashProof(secret, { purpose, email, token }) {
    return hmac(secret, `proof|v1|${purpose}|${email}|${token}`);
}

function hashesEqual(a, b) {
    if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
    return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

/** Six digits from the CSPRNG, zero-padded. */
function generateCode() {
    return String(crypto.randomInt(0, 1_000_000)).padStart(OTP.length, "0");
}

const PROOF_PATTERN = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes, base64url

function generateProofToken() {
    return crypto.randomBytes(32).toString("base64url");
}

// ---------- pipeline fragments ----------

/** True when the stored window has ended (or never started). */
function windowExpiredExpr(now) {
    return { $lte: [{ $add: [{ $ifNull: ["$windowStartedAt", new Date(0)] }, W] }, now] };
}

/** Query form of windowExpiredExpr, for filters. */
function windowExpiredQuery(now) {
    return { windowStartedAt: { $lte: new Date(now.getTime() - W) } };
}

/** purgeAt = latest of (code expiry, proof expiry, window end) + grace. */
function purgeAtStage(now) {
    return {
        $set: {
            purgeAt: {
                $add: [
                    {
                        $max: [
                            { $ifNull: ["$expiresAt", now] },
                            { $ifNull: ["$proofExpiresAt", now] },
                            { $add: [{ $ifNull: ["$windowStartedAt", now] }, W] }
                        ]
                    },
                    OTP.purgeGraceMs
                ]
            }
        }
    };
}

/** Resets the window counters inside the same write when the window has ended. */
function windowResetStages(now) {
    return [
        { $set: { _windowExpired: windowExpiredExpr(now) } },
        {
            $set: {
                windowStartedAt: { $cond: ["$_windowExpired", now, "$windowStartedAt"] },
                sendsInWindow: { $cond: ["$_windowExpired", 0, { $ifNull: ["$sendsInWindow", 0] }] },
                verificationsInWindow: { $cond: ["$_windowExpired", 0, { $ifNull: ["$verificationsInWindow", 0] }] }
            }
        }
    ];
}

function unwrap(result) {
    return result && Object.hasOwn(result, "lastErrorObject") ? result.value : result;
}

function secondsBetween(later, earlier) {
    return Math.max(1, Math.ceil((later.getTime() - earlier.getTime()) / 1000));
}

// ---------- issuing ----------

/**
 * Starts a new challenge for (email, purpose), replacing the previous one.
 * With `sendCode: false` (an account already exists) no code is created, but
 * cooldown and counters behave exactly as for a real code.
 *
 * @returns {{ challengeId, code: string|null, expiresAt: Date, resendAvailableAt: Date }}
 */
async function issueChallenge({ email, purpose, sendCode, secret, now }) {
    const challengeId = crypto.randomBytes(16).toString("hex");
    const code = sendCode ? generateCode() : null;
    const codeHash = code ? hashCode(secret, { purpose, email, challengeId, code }) : null;
    const expiresAt = new Date(now.getTime() + OTP.ttlMs);
    const resendAvailableAt = new Date(now.getTime() + OTP.resendCooldownMs);

    // Plain query operators ($expr is not allowed in an upsert filter).
    const filter = {
        email,
        purpose,
        resendAvailableAt: { $lte: now },
        $or: [windowExpiredQuery(now), { sendsInWindow: { $lt: OTP.maxSendsPerWindow } }]
    };
    const pipeline = [
        ...windowResetStages(now),
        {
            $set: {
                sendsInWindow: { $add: ["$sendsInWindow", 1] },
                challengeId: { $literal: challengeId },
                codeHash: { $literal: codeHash },
                status: "pending",
                expiresAt,
                attempts: 0,
                lastSentAt: now,
                resendAvailableAt,
                proofHash: null,
                proofExpiresAt: null,
                createdAt: { $ifNull: ["$createdAt", now] }
            }
        },
        purgeAtStage(now),
        { $unset: "_windowExpired" }
    ];

    let doc;
    try {
        doc = unwrap(await EmailChallenge.collection.findOneAndUpdate(filter, pipeline, { upsert: true, returnDocument: "after" }));
    } catch (error) {
        // The document exists but the filter did not match (cooldown or limit),
        // or a concurrent first request inserted it: the upsert collides with
        // the unique (email, purpose) index.
        if (error?.code !== 11000) throw error;
        doc = null;
    }
    if (!doc) throw await sendRefusal(email, purpose, now);
    return { challengeId, code, expiresAt, resendAvailableAt };
}

async function sendRefusal(email, purpose, now) {
    const current = await EmailChallenge.collection.findOne({ email, purpose });
    if (current) {
        const windowEnd = new Date(current.windowStartedAt.getTime() + W);
        if (windowEnd > now && current.sendsInWindow >= OTP.maxSendsPerWindow) {
            return new HttpError(429, "OTP_SEND_LIMIT", "Too many codes were requested for this email address. Please try again later.", {
                retryAfterSeconds: secondsBetween(windowEnd, now)
            });
        }
        if (current.resendAvailableAt > now) {
            return new HttpError(429, "OTP_RESEND_COOLDOWN", "Please wait before requesting another code.", {
                retryAfterSeconds: secondsBetween(current.resendAvailableAt, now)
            });
        }
    }
    // Lost a race that has since resolved: ask the client to retry shortly.
    return new HttpError(429, "OTP_RESEND_COOLDOWN", "Please wait before requesting another code.", { retryAfterSeconds: 1 });
}

/**
 * The email for `challengeId` could not be delivered: invalidate that code and
 * release its cooldown so the user can retry at once. Bound to challengeId, so
 * a late failure from an older send never touches a newer challenge. The
 * attempt still counts towards the hourly send limit.
 */
async function markDeliveryFailed({ email, purpose, challengeId, now }) {
    await EmailChallenge.collection.updateOne(
        { email, purpose, challengeId, status: "pending" },
        { $set: { status: "failed", codeHash: null, resendAvailableAt: now } }
    );
}

// ---------- verifying ----------

const invalidCode = (attemptsRemaining) =>
    new HttpError(400, "OTP_INVALID", "That code is not correct.", { attemptsRemaining });

/**
 * Checks a code. Each attempt is reserved atomically BEFORE comparing (it
 * counts towards both the per-challenge and the per-email hourly budget, even
 * when it succeeds), so concurrent guesses can never exceed either limit.
 * On success, issues a single-use proof bound to email and purpose.
 *
 * @param {() => Date} clock called separately for the reservation and for the
 *   proof transition, which re-checks expiry and state.
 * @returns {{ proof: string, proofExpiresAt: Date }}
 */
async function verifyCode({ email, purpose, code, secret, clock }) {
    const now = clock();
    const reserved = unwrap(
        await EmailChallenge.collection.findOneAndUpdate(
            {
                email,
                purpose,
                status: "pending",
                expiresAt: { $gt: now },
                attempts: { $lt: OTP.maxAttempts },
                $or: [windowExpiredQuery(now), { verificationsInWindow: { $lt: OTP.maxVerificationsPerWindow } }]
            },
            [
                ...windowResetStages(now),
                {
                    $set: {
                        attempts: { $add: ["$attempts", 1] },
                        verificationsInWindow: { $add: ["$verificationsInWindow", 1] }
                    }
                },
                purgeAtStage(now),
                { $unset: "_windowExpired" }
            ],
            { returnDocument: "after" }
        )
    );
    if (!reserved) throw await verifyRefusal(email, purpose, now);

    const attemptsRemaining = OTP.maxAttempts - reserved.attempts;
    const expected = typeof code === "string" && reserved.codeHash
        ? hashCode(secret, { purpose, email, challengeId: reserved.challengeId, code })
        : null;
    if (!expected || !hashesEqual(expected, reserved.codeHash)) throw invalidCode(attemptsRemaining);

    // Correct code: move this exact challenge pending → verified, re-checking
    // its state and expiry at the moment of the write.
    const token = generateProofToken();
    const issuedAt = clock();
    const proofExpiresAt = new Date(issuedAt.getTime() + OTP.proofTtlMs);
    const verified = unwrap(
        await EmailChallenge.collection.findOneAndUpdate(
            { email, purpose, challengeId: reserved.challengeId, status: "pending", expiresAt: { $gt: issuedAt } },
            [
                {
                    $set: {
                        status: "verified",
                        codeHash: null,
                        proofHash: { $literal: hashProof(secret, { purpose, email, token }) },
                        proofExpiresAt
                    }
                },
                purgeAtStage(issuedAt)
            ],
            { returnDocument: "after" }
        )
    );
    if (!verified) {
        const current = await EmailChallenge.collection.findOne({ email, purpose });
        if (current && current.challengeId === reserved.challengeId && current.expiresAt <= issuedAt) {
            throw new HttpError(400, "OTP_EXPIRED", "This code has expired. Request a new code.");
        }
        // Superseded by a newer code, or another request already used this one.
        throw invalidCode(0);
    }
    return { proof: token, proofExpiresAt };
}

async function verifyRefusal(email, purpose, now) {
    const current = await EmailChallenge.collection.findOne({ email, purpose });
    // No challenge, or one that is no longer pending: indistinguishable from a wrong code.
    if (!current || current.status !== "pending") return invalidCode(0);
    const windowEnd = new Date(current.windowStartedAt.getTime() + W);
    if (windowEnd > now && current.verificationsInWindow >= OTP.maxVerificationsPerWindow) {
        return new HttpError(429, "OTP_VERIFY_LIMIT", "Too many verification attempts for this email address. Please try again later.", {
            retryAfterSeconds: secondsBetween(windowEnd, now)
        });
    }
    if (current.expiresAt <= now) return new HttpError(400, "OTP_EXPIRED", "This code has expired. Request a new code.");
    if (current.attempts >= OTP.maxAttempts) {
        return new HttpError(429, "OTP_ATTEMPTS_EXCEEDED", "Too many incorrect codes. Request a new code.");
    }
    return invalidCode(Math.max(0, OTP.maxAttempts - current.attempts)); // changed concurrently
}

// ---------- proofs ----------

/**
 * Consumes a proof exactly once (inside the caller's transaction when
 * `session` is given). Returns false for a wrong, expired, already used,
 * other-email or other-purpose proof.
 */
async function consumeProof({ email, purpose, proof, secret, now, session }) {
    if (typeof proof !== "string" || !PROOF_PATTERN.test(proof)) return false;
    const result = await EmailChallenge.collection.updateOne(
        {
            email,
            purpose,
            status: "verified",
            proofHash: hashProof(secret, { purpose, email, token: proof }),
            proofExpiresAt: { $gt: now }
        },
        { $set: { status: "consumed", proofHash: null, proofExpiresAt: null } },
        { session }
    );
    return result.modifiedCount === 1;
}

module.exports = {
    PROOF_PATTERN,
    hashCode,
    hashProof,
    generateCode,
    issueChallenge,
    markDeliveryFailed,
    verifyCode,
    consumeProof
};
