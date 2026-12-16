// Reviewer demo server: `npm --prefix server run demo`.
//
// - Refuses to run when NODE_ENV=production (checked before anything else is loaded).
// - Never uses MONGODB_URI: starts a throwaway in-memory MongoDB replica set,
//   so demo data is isolated and disappears when the process stops.
// - Generates random JWT and OTP secrets for this run only, so demo sessions
//   are never valid on a normal server (and vice versa).
// - Listens on 127.0.0.1 only. No SMTP: email verification answers
//   503 EMAIL_UNAVAILABLE; reviewers sign in as fictional demo students.

if ((process.env.NODE_ENV || "development") === "production") {
    console.error("Demo mode cannot run in production (NODE_ENV=production). Refusing to start.");
    process.exit(1);
}

const crypto = require("node:crypto");
const mongoose = require("mongoose");
const { createApp } = require("./app");
const { DEMO_ORIGINS, DEMO_ACCOUNTS, seedDemoAccounts } = require("./modules/auth/demo");

const HOST = "127.0.0.1";
const PORT = 5000;

function loadMemoryServer() {
    try {
        return require("mongodb-memory-server");
    } catch {
        console.error("Demo mode needs the development dependencies. Run `npm --prefix server install` first.");
        process.exit(1);
    }
}

async function startDemo() {
    const { MongoMemoryReplSet } = loadMemoryServer();
    console.log("Starting an isolated in-memory database for the demo (the first run downloads MongoDB)...");
    const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
    await mongoose.connect(replSet.getUri("campusloop_demo"));
    for (const model of Object.values(mongoose.models)) {
        await model.createIndexes();
    }
    await seedDemoAccounts();

    const app = createApp({
        // The real NODE_ENV, so createApp's own production guard also applies.
        nodeEnv: process.env.NODE_ENV || "development",
        demoMode: true,
        jwtSecret: crypto.randomBytes(48).toString("base64url"),
        otpSecret: crypto.randomBytes(48).toString("base64url"),
        clientOrigins: [...DEMO_ORIGINS],
        cookieSecure: false,
        mailer: null
    });

    const server = app.listen(PORT, HOST, () => {
        console.log(`CampusLoop DEMO API on http://${HOST}:${PORT} (local only, data is temporary)`);
        console.log(`Demo students: ${DEMO_ACCOUNTS.map((a) => a.displayName).join(", ")}`);
        console.log("Start the client with: npm --prefix client run demo   then open http://127.0.0.1:5173");
    });

    async function shutdown() {
        server.close(async () => {
            await mongoose.disconnect();
            await replSet.stop();
            process.exit(0);
        });
    }
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
}

startDemo().catch((error) => {
    console.error("Demo failed to start:", error.message);
    process.exit(1);
});
