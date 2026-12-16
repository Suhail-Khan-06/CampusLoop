const express = require("express");
const { validateMyRidesQuery } = require("./ride.validation");
const { listMyRides } = require("./ride.service");

/** /api/me — the signed-in student's own ride lists. */
function createMeRouter({ requireAuth }) {
    const router = express.Router();
    router.use(requireAuth);

    router.get("/rides", async (req, res) => {
        const { view } = validateMyRidesQuery(req.query);
        res.json(await listMyRides(req.user._id, view));
    });

    return router;
}

module.exports = { createMeRouter };
