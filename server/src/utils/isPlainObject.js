/** True for `{}`-style objects (what express.json produces), false for arrays, null, class instances. */
function isPlainObject(value) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

module.exports = isPlainObject;
