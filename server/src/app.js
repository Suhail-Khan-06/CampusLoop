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

/**
 * Builds the Express application without connecting to a database or
 * listening on a port, so tests can use it directly.
 *
 * @param {object} [options] Overrides for configuration normally read from
 *   the environment: jwtSecret, clientOrigins, cookieSecure, rateLimit.
 */
function createApp(options = {}) {
    const config = {
        jwtSecret: env.jwtSecret,
        clientOrigins: env.clientOrigins,
        cookieSecure: env.cookieSecure,
        rateLimit: {},
        ...options
    };

    const requireAuth = createRequireAuth(config);
    const limiters = createAuthRateLimiters(config.rateLimit);

    const app = express();

    app.disable("x-powered-by");
    app.use(cookieParser());
    app.use(createRequestGuard(config)); // before parsing any body
    app.use(express.json({ limit: "100kb" }));

    app.use("/api/health", healthRoutes);
    app.use("/api/auth", createAuthRouter(config, { requireAuth, limiters }));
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
