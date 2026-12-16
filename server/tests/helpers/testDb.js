// Isolated integration-test database.
//
// Starts a throwaway single-node MongoDB *replica set* in memory (real mongod
// binary, random local port, temporary data directory). A replica set is used
// rather than a standalone server so that transactions behave as on Atlas.
//
// Safety: this helper never reads MONGODB_URI and refuses to connect to
// anything that is not on the local machine, so tests cannot touch Atlas.

const mongoose = require("mongoose");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
// Load every model so its indexes are built below.
require("../../src/modules/users/user.model");
require("../../src/modules/rides/ride.model");
require("../../src/modules/auth/emailChallenge.model");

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
    // Build indexes now (e.g. unique email) so constraints are enforced by the
    // real database from the first test, not inferred from the schema. This
    // also creates the collections, so transactions never need to.
    for (const model of Object.values(mongoose.models)) {
        await model.createIndexes();
    }

    return {
        uri,
        /** Removes documents but keeps collections and their indexes. */
        async clear() {
            for (const collection of Object.values(mongoose.connection.collections)) {
                await collection.deleteMany({});
            }
        },
        async stop() {
            await mongoose.disconnect();
            await replSet.stop();
        }
    };
}

module.exports = { startTestDatabase, assertLocalUri };
