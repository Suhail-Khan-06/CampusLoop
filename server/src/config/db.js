const mongoose = require("mongoose");

const STATES = {
    0: "disconnected",
    1: "connected",
    2: "connecting",
    3: "disconnecting"
};

async function connectDatabase(uri) {
    if (!uri) {
        throw new Error("MONGODB_URI is not set. Copy server/.env.example to server/.env and fill it in.");
    }
    console.log("Connecting to MongoDB Atlas...");
    await mongoose.connect(uri, {
        serverSelectionTimeoutMS: 10000
    });
    return mongoose.connection;
}

async function disconnectDatabase() {
    await mongoose.disconnect();
}

function getDatabaseStatus() {
    return STATES[mongoose.connection.readyState] || "unknown";
}

module.exports = { connectDatabase, disconnectDatabase, getDatabaseStatus };
