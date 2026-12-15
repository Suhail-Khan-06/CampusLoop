const express = require("express");
const HttpError = require("../../utils/HttpError");
const { validateRideQuery } = require("./ride.validation");
const { createRide, searchRides, browseRides, getRideForViewer } = require("./ride.service");

const OBJECT_ID_PATTERN = /^[a-f0-9]{24}$/i;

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
        if (!OBJECT_ID_PATTERN.test(req.params.id)) {
            throw new HttpError(400, "VALIDATION_ERROR", "Invalid ride id.", { fields: { id: "Must be a 24-character hexadecimal id." } });
        }
        res.json(await getRideForViewer(req.user._id, req.params.id));
    });

    return router;
}

module.exports = { createRidesRouter };
