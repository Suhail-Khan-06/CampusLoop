const env = require("./config/env");
const { connectDatabase, disconnectDatabase } = require("./config/db");
const { createApp } = require("./app");
const { assertValidJwtSecret } = require("./modules/auth/auth.tokens");
const { assertValidOtpSecret, parseSmtpConfig } = require("./modules/auth/auth.config");
const { createSmtpMailer } = require("./modules/auth/mailer");
const { User } = require("./modules/users/user.model");
const { Ride } = require("./modules/rides/ride.model");
const { EmailChallenge } = require("./modules/auth/emailChallenge.model");

async function startServer() {
    let mailer;
    try {
        // Fail before touching the database if sessions cannot be signed safely,
        // codes cannot be hashed safely, or email cannot be sent. Messages name
        // the variables only, never their values.
        assertValidJwtSecret(env.jwtSecret);
        assertValidOtpSecret(env.otpSecret, env.jwtSecret);
        const smtp = parseSmtpConfig(env.smtp);
        if (!smtp.ok) {
            throw new Error(`Email (SMTP) configuration is invalid:\n  - ${smtp.problems.join("\n  - ")}`);
        }
        mailer = createSmtpMailer(smtp.config);

        await connectDatabase(env.mongodbUri);
        console.log("MongoDB connected successfully");

        // Make sure indexes exist before accepting traffic: duplicate-email
        // protection depends on the unique index; ride search and schedule
        // checks depend on the ride indexes; OTP cooldowns and limits depend on
        // the unique (email, purpose) challenge index, and purging on its TTL index.
        await User.createIndexes();
        await Ride.createIndexes();
        await EmailChallenge.createIndexes();
    } catch (error) {
        console.error("Startup failed:", error.message);
        process.exit(1);
    }

    const app = createApp({ mailer });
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
