const express = require("express");
const { toOwnAccount } = require("../users/user.model");
const { registerUser, authenticate } = require("./auth.service");
const { signSessionToken } = require("./auth.tokens");
const { setSessionCookie, clearSessionCookie } = require("./auth.cookies");

/**
 * /api/auth routes. The JWT only ever travels in the httpOnly cookie; it is
 * never included in a response body.
 */
function createAuthRouter(config, { requireAuth, limiters }) {
    const router = express.Router();

    router.post("/register", limiters.register, async (req, res) => {
        const user = await registerUser(req.body);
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
