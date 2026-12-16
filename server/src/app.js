const express = require("express");
const cookieParser = require("cookie-parser");
const env = require("./config/env");
const healthRoutes = require("./routes/health.routes");
const notFound = require("./middleware/notFound");
const errorHandler = require("./middleware/errorHandler");
const { createRequestGuard } = require("./middleware/requestGuard");
const { createAuthRateLimiters } = require("./middleware/rateLimit");
const { createRequireAuth } = require("./modules/auth/requireAuth");
const { createAuthRouter } = require("./modules/auth/auth.routes");
const { createUsersRouter } = require("./modules/users/users.routes");
const locationsRoutes = require("./modules/locations/locations.routes");
const { createRidesRouter } = require("./modules/rides/ride.routes");
const { createMeRouter } = require("./modules/rides/me.routes");
const { DEFAULT_MAIL_SEND_TIMEOUT_MS } = require("./modules/auth/auth.config");
const { createUnavailableMailer } = require("./modules/auth/mailer");
const { createDemoRouter, demoHostGuard } = require("./modules/auth/demo");

/**
 * Builds the Express application without connecting to a database or
 * listening on a port, so tests can use it directly.
 *
 * @param {object} [options] Overrides for configuration normally read from
 *   the environment: jwtSecret, otpSecret, clientOrigins, cookieSecure,
 *   rateLimit, plus injected dependencies: mailer ({ sendMail }), clock
 *   (() => Date) and mailSendTimeoutMs.
 */
function createApp(options = {}) {
    const config = {
        nodeEnv: env.nodeEnv,
        jwtSecret: env.jwtSecret,
        otpSecret: env.otpSecret,
        clientOrigins: env.clientOrigins,
        cookieSecure: env.cookieSecure,
        rateLimit: {},
        mailer: null,
        clock: () => new Date(),
        mailSendTimeoutMs: DEFAULT_MAIL_SEND_TIMEOUT_MS,
        demoMode: false,
        ...options
    };
    // Without a mailer, every send fails cleanly as EMAIL_UNAVAILABLE.
    config.mailer ??= createUnavailableMailer();
    // Demo mode can never run in production (see modules/auth/demo.js).
    if (config.demoMode === true && config.nodeEnv === "production") {
        throw new Error("Demo mode cannot be enabled in production.");
    }
    config.demoMode = config.demoMode === true;

    const requireAuth = createRequireAuth(config);
    const limiters = createAuthRateLimiters(config.rateLimit);

    const app = express();

    app.disable("x-powered-by");
    if (config.demoMode) app.use(demoHostGuard); // DNS-rebinding protection (demo only)
    app.use(cookieParser());
    app.use(createRequestGuard(config)); // before parsing any body
    app.use(express.json({ limit: "100kb" }));

    app.use("/api/health", healthRoutes);
    app.use("/api/auth", createAuthRouter(config, { requireAuth, limiters }));
    if (config.demoMode) {
        // Only exists in demo mode; otherwise POST /api/auth/demo-login is a 404.
        app.use("/api/auth", createDemoRouter(config));
    }
    app.use("/api/users", createUsersRouter({ requireAuth }));
    app.use("/api/locations", locationsRoutes);
    app.use("/api/rides", createRidesRouter({ requireAuth }));
    app.use("/api/me", createMeRouter({ requireAuth }));

    // Must come after every route.
    app.use(notFound);
    app.use(errorHandler);

    return app;
}

module.exports = { createApp };
