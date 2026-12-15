// Isolated integration-test database.
//
// Starts a throwaway single-node MongoDB *replica set* in memory (real mongod
// binary, random local port, temporary data directory). A replica set is used
// rather than a standalone server so that transactions behave as on Atlas,
// which the ride milestones need.
//
// Safety: this helper never reads MONGODB_URI and refuses to connect to
// anything that is not on the local machine, so tests cannot touch Atlas.

const mongoose = require("mongoose");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const { User } = require("../../src/modules/users/user.model");

const LOCAL_URI = /^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?(,(127\.0\.0\.1|localhost)(:\d+)?)*\//;

function assertLocalUri(uri) {
    if (!LOCAL_URI.test(uri)) {
        throw new Error(`Refusing to run integration tests against a non-local database: ${uri.split("@").pop()}`);
    }
}

async function startTestDatabase() {
    const replSet = await MongoMemoryReplSet.create({
        replSet: { count: 1, storageEngine: "wiredTiger" }
    });
    const uri = replSet.getUri("campusloop_test");
    assertLocalUri(uri);

    await mongoose.connect(uri);
    // Build indexes now (unique email) so uniqueness is enforced by the real
    // database from the first test, not inferred from the schema.
    await User.createIndexes();

    return {
        uri,
        /** Removes documents but keeps collections and their indexes. */
        async clear() {
            await User.deleteMany({});
        },
        async stop() {
            await mongoose.disconnect();
            await replSet.stop();
        }
    };
}

module.exports = { startTestDatabase, assertLocalUri };
