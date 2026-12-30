// Keep state and revision metadata together so an interrupted storage write cannot
// associate the data from one revision with the metadata from another.
export function readDraftEnvelope(storage, key, legacyMetaKey = key + ":meta") {
  const raw = storage.getItem(key + ":envelope");
  if (raw !== null) {
    const value = JSON.parse(raw);
    if (!value || !value.state || typeof value.state !== "object" || Array.isArray(value.state) || !value.meta || typeof value.meta !== "object") throw new Error("Invalid draft envelope");
    return value;
  }
  const state = JSON.parse(storage.getItem(key) || "null");
  const meta = JSON.parse(storage.getItem(legacyMetaKey) || "null");
  return state && typeof state === "object" && !Array.isArray(state) ? { state, meta } : null;
}
export function writeDraftEnvelope(storage, key, state, meta) {
  // Do not erase the previous snapshot if quota or privacy settings reject this write.
  storage.setItem(key + ":envelope", JSON.stringify({ state, meta }));
}
export function clearDraftEnvelope(storage, key, legacyMetaKey = key + ":meta") {
  storage.removeItem(key + ":envelope");
  storage.removeItem(legacyMetaKey);
  storage.removeItem(key);
}
