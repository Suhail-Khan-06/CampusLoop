const mongoose = require("mongoose");

const PURPOSES = Object.freeze(["register"]);
const STATUSES = Object.freeze(["pending", "verified", "consumed", "failed"]);

/**
 * One document per (email, purpose). It holds the CURRENT challenge (code
 * hash, expiry, attempts, proof) and the per-email rate-limit window, which
 * survives new challenges so that requesting another code never resets it.
 *
 * All writes go through emailChallenge.service.js as single conditional
 * updates; this schema declares the shape and the indexes.
 */
const emailChallengeSchema = new mongoose.Schema(
    {
        email: { type: String, required: true },
        purpose: { type: String, required: true, enum: PURPOSES },
        // Random id of the current challenge. Every mutation of a challenge
        // filters on it, so work for an older challenge can never touch a newer one.
        challengeId: { type: String, required: true },
        // HMAC of the code, or null for an "account already exists" notice
        // (no code was sent) and after the code is used or invalidated.
        codeHash: { type: String, default: null },
        status: { type: String, required: true, enum: STATUSES },
        expiresAt: { type: Date, required: true },
        attempts: { type: Number, required: true, default: 0 },
        lastSentAt: { type: Date, required: true },
        resendAvailableAt: { type: Date, required: true },
        // Per-email window (1 hour): code emails and verification attempts.
        windowStartedAt: { type: Date, required: true },
        sendsInWindow: { type: Number, required: true, default: 0 },
        verificationsInWindow: { type: Number, required: true, default: 0 },
        proofHash: { type: String, default: null },
        proofExpiresAt: { type: Date, default: null },
        // Clean-up only: never earlier than every expiry above AND the end of
        // the rate-limit window, plus a grace period. Expiry is always checked
        // explicitly in code, never left to the TTL monitor.
        purgeAt: { type: Date, required: true },
        createdAt: { type: Date }
    },
    { versionKey: false }
);

emailChallengeSchema.index({ email: 1, purpose: 1 }, { unique: true });
emailChallengeSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

const EmailChallenge = mongoose.model("EmailChallenge", emailChallengeSchema);

module.exports = { EmailChallenge, PURPOSES };
