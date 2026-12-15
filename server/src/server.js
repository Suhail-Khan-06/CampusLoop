const env = require("./config/env");
const { connectDatabase, disconnectDatabase } = require("./config/db");
const { createApp } = require("./app");

async function startServer() {
    try {
        await connectDatabase(env.mongodbUri);
        console.log("MongoDB connected successfully");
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
