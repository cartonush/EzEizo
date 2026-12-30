const { createHash } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");

// Record lifecycle/administrative changes, not the contents of forms or signatures.
const ignored = new Set(["workDraft", "draftBy", "updatedAt", "updatedBy"]);
const watchedCollections = ["issues", "keyLoads", "roles", "aircraftCatalog", "aircraftConstants", "toolCatalog", "dutyAssignments", "systemCatalog", "componentCatalog"];
function auditRecord(collection, event) {
  const before = event.data?.before?.data() || null, after = event.data?.after?.data() || null;
  if (!before && !after) return null;
  const fields = [...new Set([...Object.keys(before || {}), ...Object.keys(after || {})])]
    .filter(key => !ignored.has(key) && !isDeepStrictEqual(before?.[key], after?.[key])).sort();
  if (before && after && !fields.length) return null;
  return {
    id: createHash("sha256").update(String(event.id)).digest("hex"),
    data: {
      collection, recordId: String(event.params.recordId),
      action: !before ? "create" : !after ? "delete" : "update",
      fields, actorId: String(event.authId || ""), actorType: String(event.authType || "unknown"),
      at: String(event.time || new Date().toISOString()),
      day: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date(event.time || Date.now()))
    }
  };
}
module.exports = { auditRecord, watchedCollections };
