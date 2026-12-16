const express = require("express");
const { toOwnAccount } = require("../users/user.model");
const { requestRegistrationCode, verifyRegistrationCode, registerUser, authenticate } = require("./auth.service");
const { signSessionToken } = require("./auth.tokens");
const { setSessionCookie, clearSessionCookie } = require("./auth.cookies");
const { INSTITUTIONAL_DOMAIN, OTP } = require("./auth.config");
const { DEMO_ACCOUNTS } = require("./demo");

/**
 * /api/auth routes. The JWT only ever travels in the httpOnly cookie; it is
 * never included in a response body. Registration proofs travel only in
 * POST bodies and responses, never in URLs.
 */
function createAuthRouter(config, { requireAuth, limiters }) {
    const router = express.Router();

    // Public settings the registration and login pages need.
    router.get("/options", (req, res) => {
        const options = {
            institutionalDomain: INSTITUTIONAL_DOMAIN,
            otp: {
                length: OTP.length,
                ttlSeconds: OTP.ttlMs / 1000,
                resendCooldownSeconds: OTP.resendCooldownMs / 1000,
                maxAttempts: OTP.maxAttempts
            },
            demoMode: config.demoMode === true
        };
        if (options.demoMode) {
            options.demoAccounts = DEMO_ACCOUNTS.map(({ id, displayName }) => ({ id, displayName }));
        }
        res.json(options);
    });

    router.post("/register/request-code", limiters.requestCode, async (req, res) => {
        res.status(202).json(await requestRegistrationCode(req.body, config));
    });

    router.post("/register/verify-code", limiters.verifyCode, async (req, res) => {
        res.status(200).json(await verifyRegistrationCode(req.body, config));
    });

    router.post("/register", limiters.register, async (req, res) => {
        const user = await registerUser(req.body, config);
        setSessionCookie(res, signSessionToken(user._id, config.jwtSecret), config);
        res.status(201).json({ user: toOwnAccount(user) });
    });

    router.post("/login", limiters.login, async (req, res) => {
        const user = await authenticate(req.body);
        setSessionCookie(res, signSessionToken(user._id, config.jwtSecret), config);
        res.status(200).json({ user: toOwnAccount(user) });
    });

    // Clears the browser's cookie. It does NOT revoke the JWT: if a copy of the
    // token exists elsewhere it stays valid until it expires (24 hours).
    // Works with or without a valid session, so it is always safe to call.
    router.post("/logout", (req, res) => {
        clearSessionCookie(res, config);
        res.status(204).end();
    });

    router.get("/me", requireAuth, (req, res) => {
        res.json({ user: toOwnAccount(req.user) });
    });

    return router;
}

module.exports = { createAuthRouter };
