const env = require("./config/env");
const { connectDatabase, disconnectDatabase } = require("./config/db");
const { createApp } = require("./app");
const { assertValidJwtSecret } = require("./modules/auth/auth.tokens");
const { User } = require("./modules/users/user.model");
const { Ride } = require("./modules/rides/ride.model");

async function startServer() {
    try {
        // Fail before touching the database if sessions cannot be signed safely.
        assertValidJwtSecret(env.jwtSecret);

        await connectDatabase(env.mongodbUri);
        console.log("MongoDB connected successfully");

        // Make sure indexes exist before accepting traffic: duplicate-email
        // protection depends on the unique index; ride search and schedule
        // checks depend on the ride indexes.
        await User.createIndexes();
        await Ride.createIndexes();
    } catch (error) {
        console.error("Startup failed:", error.message);
        process.exit(1);
    }

    const app = createApp();
    const server = app.listen(env.port, () => {
        console.log(`CampusLoop API running on port ${env.port}`);
    });

    async function shutdown(signal) {
        console.log(`${signal} received, shutting down...`);
        server.close(async () => {
            await disconnectDatabase();
            process.exit(0);
        });
    }

    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
}

startServer();
