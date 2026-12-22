// An album's shoot date is a calendar day. Parsing alone accepts overflows
// such as February 29 in a non-leap year and shifts dates with UTC offsets.
exports.isAlbumDate = function isAlbumDate(value) {
    if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

// The importer must reject the same names as the upload endpoint before
// backfilling any tag or creating the first draft.
exports.uploadFilenamePattern = /^[\p{L}\p{N}](?:[\p{L}\p{N} ._()-]*[\p{L}\p{N})])?$/u;
