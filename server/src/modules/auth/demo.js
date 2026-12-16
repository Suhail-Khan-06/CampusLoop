// Reviewer demo mode: fictional accounts that sign in without email or SMTP.
//
// Safety model (see docs/SPEC.md, "Reviewer demo mode"):
// - Only `npm run demo` (src/demo.js) enables it, with an isolated in-memory
//   database and per-run random secrets. There is no environment flag.
// - createApp refuses demo mode in production.
// - The demo server listens on 127.0.0.1 only, and the demo-login route also
//   checks the connection's LOCAL address and refuses any request carrying
//   proxy forwarding headers, so a reverse proxy cannot make a remote request
//   look local. `trust proxy` is never enabled, and req.ip is not used.
// - Demo users are rejected by requireAuth whenever demo mode is off.

const crypto = require("node:crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const HttpError = require("../../utils/HttpError");
const isPlainObject = require("../../utils/isPlainObject");
const { User, toOwnAccount } = require("../users/user.model");
const { signSessionToken } = require("./auth.tokens");
const { setSessionCookie } = require("./auth.cookies");

// Reserved, non-deliverable domain (RFC 2606): these addresses cannot receive email.
const DEMO_DOMAIN = "demo.campusloop.invalid";

const DEMO_ACCOUNTS = Object.freeze([
    Object.freeze({ id: "asha", displayName: "Asha Menon (demo)" }),
    Object.freeze({ id: "ravi", displayName: "Ravi Kumar (demo)" }),
    Object.freeze({ id: "meera", displayName: "Meera Nair (demo)" })
]);

const DEMO_ORIGINS = Object.freeze(["http://127.0.0.1:5173", "http://localhost:5173"]);

const FORWARDING_HEADERS = ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip"];

function demoEmail(id) {
    return `${id}@${DEMO_DOMAIN}`;
}

/** 127.0.0.0/8, ::1 and IPv4-mapped 127.x addresses. */
function isLoopbackAddress(address) {
    if (typeof address !== "string") return false;
    const plain = address.startsWith("::ffff:") ? address.slice(7) : address;
    return plain === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(plain);
}

/**
 * A request is local only if it arrived on a loopback interface, from a
 * loopback peer, and carries no forwarding headers (a proxy in front would
 * make remote requests arrive from loopback).
 */
function isDirectLocalRequest(req) {
    if (FORWARDING_HEADERS.some((name) => req.headers[name] !== undefined)) return false;
    return isLoopbackAddress(req.socket?.localAddress) && isLoopbackAddress(req.socket?.remoteAddress);
}

/** Creates the fictional accounts if they do not exist (demo database only). */
async function seedDemoAccounts() {
    for (const account of DEMO_ACCOUNTS) {
        const email = demoEmail(account.id);
        if (await User.exists({ email })) continue;
        // An unusable password: demo accounts never sign in with a password.
        const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10);
        await User.create({ displayName: account.displayName, email, passwordHash, isDemo: true });
    }
}

function createDemoRouter(config) {
    const router = express.Router();
    router.post("/demo-login", async (req, res) => {
        if (!isDirectLocalRequest(req)) {
            throw new HttpError(403, "DEMO_LOCAL_ONLY", "Demo sign-in is only available directly on this computer.");
        }
        const body = req.body;
        const known = isPlainObject(body) && Object.keys(body).length === 1 && DEMO_ACCOUNTS.find((a) => a.id === body.accountId);
        if (!known) {
            throw new HttpError(400, "VALIDATION_ERROR", "Choose one of the demo accounts.", {
                fields: { accountId: `One of: ${DEMO_ACCOUNTS.map((a) => a.id).join(", ")}.` }
            });
        }
        const user = await User.findOne({ email: demoEmail(known.id), isDemo: true });
        if (!user) throw new HttpError(503, "DEMO_NOT_SEEDED", "Demo accounts are not available.");
        setSessionCookie(res, signSessionToken(user._id, config.jwtSecret), config);
        res.json({ user: toOwnAccount(user) });
    });
    return router;
}

module.exports = {
    DEMO_DOMAIN,
    DEMO_ACCOUNTS,
    DEMO_ORIGINS,
    isLoopbackAddress,
    isDirectLocalRequest,
    seedDemoAccounts,
    createDemoRouter
};
