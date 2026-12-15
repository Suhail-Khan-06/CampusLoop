const express = require("express");
const { listLocations } = require("./locations");

const router = express.Router();

// Static reference data; no authentication needed.
router.get("/", (req, res) => {
    res.json(listLocations());
});

module.exports = router;
