const path = require("node:path");
const dotenv = require("dotenv");

// Load server/.env regardless of the directory the process was started from.
dotenv.config({ path: path.resolve(__dirname, "../../.env"), quiet: true });

const env = {
    nodeEnv: process.env.NODE_ENV || "development",
    port: Number(process.env.PORT) || 5000,
    mongodbUri: process.env.MONGODB_URI
};

module.exports = env;
