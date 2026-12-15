const express = require("express");
const { getDatabaseStatus } = require("../config/db");

const router = express.Router();

router.get("/", (req, res) => {
    res.json({
        status: "ok",
        database: getDatabaseStatus()
    });
});

module.exports = router;
