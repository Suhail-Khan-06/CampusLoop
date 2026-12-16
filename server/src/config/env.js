const path = require("node:path");
const dotenv = require("dotenv");

// Load server/.env regardless of the directory the process was started from.
dotenv.config({ path: path.resolve(__dirname, "../../.env"), quiet: true });

const nodeEnv = process.env.NODE_ENV || "development";

// Browser origins allowed to make state-changing requests. The default is the
// Vite dev server: through the Vite proxy the browser still sends
// "Origin: http://localhost:5173" (changeOrigin rewrites Host, not Origin).
function parseOrigins(value) {
    return (value || "http://localhost:5173")
        .split(",")
        .map((origin) => origin.trim().replace(/\/+$/, ""))
        .filter(Boolean);
}

const env = {
    nodeEnv,
    port: Number(process.env.PORT) || 5000,
    mongodbUri: process.env.MONGODB_URI,
    jwtSecret: process.env.JWT_SECRET,
    // Dedicated key for hashing email verification codes and proofs.
    otpSecret: process.env.OTP_SECRET,
    // Raw SMTP_* / MAIL_FROM_NAME values; validated by parseSmtpConfig at startup.
    // Never logged.
    smtp: {
        SMTP_HOST: process.env.SMTP_HOST,
        SMTP_PORT: process.env.SMTP_PORT,
        SMTP_SECURE: process.env.SMTP_SECURE,
        SMTP_USER: process.env.SMTP_USER,
        SMTP_PASS: process.env.SMTP_PASS,
        MAIL_FROM_NAME: process.env.MAIL_FROM_NAME
    },
    clientOrigins: parseOrigins(process.env.CLIENT_ORIGINS),
    // Secure cookies are only sent over HTTPS, so they are enabled in production only.
    cookieSecure: nodeEnv === "production"
};

module.exports = env;
