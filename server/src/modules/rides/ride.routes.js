const express = require("express");
const HttpError = require("../../utils/HttpError");
const { validateRideQuery } = require("./ride.validation");
const { createRide, searchRides, browseRides, getRideForViewer, joinRide, leaveRide } = require("./ride.service");

const OBJECT_ID_PATTERN = /^[a-f0-9]{24}$/i;

function assertRideId(id) {
    if (!OBJECT_ID_PATTERN.test(id)) {
        throw new HttpError(400, "VALIDATION_ERROR", "Invalid ride id.", { fields: { id: "Must be a 24-character hexadecimal id." } });
    }
}

/** /api/rides — every route requires a signed-in student. */
function createRidesRouter({ requireAuth }) {
    const router = express.Router();
    router.use(requireAuth);

    router.post("/", async (req, res) => {
        const { ride, warnings } = await createRide(req.user._id, req.body);
        res.status(201).json({ ride, warnings });
    });

    router.get("/", async (req, res) => {
        const query = validateRideQuery(req.query);
        const result = query.mode === "search" ? await searchRides(req.user._id, query) : await browseRides(req.user._id);
        res.json(result);
    });

    router.get("/:id", async (req, res) => {
        assertRideId(req.params.id);
        res.json(await getRideForViewer(req.user._id, req.params.id));
    });

    router.post("/:id/join", async (req, res) => {
        assertRideId(req.params.id);
        res.json(await joinRide(req.user._id, req.params.id, req.body));
    });

    router.post("/:id/leave", async (req, res) => {
        assertRideId(req.params.id);
        res.json(await leaveRide(req.user._id, req.params.id, req.body));
    });

    return router;
}

module.exports = { createRidesRouter };
