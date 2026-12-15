require("dotenv").config();
const mongoose = require("mongoose");

async function testTransaction() {
    await mongoose.connect(process.env.MONGODB_URI);

    const collection = mongoose.connection.db.collection("setup_checks");
    const id = new mongoose.Types.ObjectId();
    const session = await mongoose.startSession();

    try {
        await collection.insertOne({ _id: id, value: 0 });

        await session.withTransaction(async () => {
            await collection.updateOne(
                { _id: id },
                { $set: { value: 1 } },
                { session }
            );
        });

        const result = await collection.findOne({ _id: id });

        if (result.value !== 1) {
            throw new Error("Transaction verification failed");
        }

        console.log("Transaction committed successfully");

        session.startTransaction();

        await collection.updateOne(
            { _id: id },
            { $set: { value: 2 } },
            { session }
        );

        await session.abortTransaction();

        const final = await collection.findOne({ _id: id });

        if (final.value !== 1) {
            throw new Error("Rollback verification failed");
        }

        console.log("Transaction rollback verified");
    } finally {
        await session.endSession();
        await collection.deleteOne({ _id: id });
        await mongoose.disconnect();
    }
}

testTransaction().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});