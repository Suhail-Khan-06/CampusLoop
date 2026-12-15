const express = require("express");
const HttpError = require("../../utils/HttpError");
const { User, toOwnAccount } = require("./user.model");
const { assertValidProfileUpdateInput } = require("./user.validation");

/** /api/users routes. */
function createUsersRouter({ requireAuth }) {
    const router = express.Router();

    // Update your own display name and/or contact. Email, password and
    // internal fields are rejected by the validator's allowlist.
    router.patch("/me", requireAuth, async (req, res) => {
        const { set, unset } = assertValidProfileUpdateInput(req.body);

        const update = {};
        if (Object.keys(set).length > 0) update.$set = set;
        if (unset.length > 0) update.$unset = Object.fromEntries(unset.map((field) => [field, 1]));

        const user = await User.findByIdAndUpdate(req.user._id, update, {
            returnDocument: "after",
            runValidators: true
        });
        if (!user) {
            // The account was deleted between authentication and update.
            throw new HttpError(401, "UNAUTHENTICATED", "Session is invalid or has expired.");
        }

        res.json({ user: toOwnAccount(user) });
    });

    return router;
}

module.exports = { createUsersRouter };
