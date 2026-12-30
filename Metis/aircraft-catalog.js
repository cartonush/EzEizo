import { readAircraftCatalog, watchAircraftCatalog, saveAircraftCatalog } from "../firebase-sync.js?v=1.9.67";
import { SQUADRONS, ALL_AIRCRAFT } from "./catalog.js?v=1.9.1";
import { updateAircraftOptions } from "../keys/data.js?v=1.9.29";

function legacyCatalog() {
  const squadrons = Object.keys(SQUADRONS).map((id) => ({ id }));
  const shelters = Object.entries(SQUADRONS).flatMap(([squadronId, item]) => item.shelters.map((name, index) => ({ id: `legacy_${encodeURIComponent(squadronId)}_${index}`, name, squadronId })));
  const aircraft = Object.entries(SQUADRONS).flatMap(([squadronId, item]) => item.aircraft.map((tail) => ({ tail: String(tail), squadronId })));
  return { squadrons, shelters, aircraft };
}

const initialCatalog = legacyCatalog();

function normalizeCatalog(value) {
  if (!value || !Array.isArray(value.squadrons) || !Array.isArray(value.shelters) || !Array.isArray(value.aircraft)) value = initialCatalog;
  return {
    updatedAt: value.updatedAt || "",
    squadrons: value.squadrons.filter((item) => item?.id).map((item) => ({ id: String(item.id), archived: item.archived === true })),
    shelters: value.shelters.filter((item) => item?.id && item?.name).map((item) => ({ id: String(item.id), name: String(item.name), squadronId: item.squadronId ? String(item.squadronId) : "", archived: item.archived === true })),
    aircraft: value.aircraft.filter((item) => /^[0-9]{3}$/.test(String(item?.tail || ""))).map((item) => ({ tail: String(item.tail), squadronId: item.squadronId ? String(item.squadronId) : "", archived: item.archived === true }))
  };
}

let current = normalizeCatalog(initialCatalog);
let unsubscribe = null;
let initialization = null;

export function applyAircraftCatalog(raw) {
  current = normalizeCatalog(raw);
  Object.keys(SQUADRONS).forEach((id) => delete SQUADRONS[id]);
  current.squadrons.filter(item => !item.archived).forEach(({ id }) => { SQUADRONS[id] = { shelters: [], aircraft: [] }; });
  current.shelters.filter(item => !item.archived).forEach(({ name, squadronId }) => { if (SQUADRONS[squadronId]) SQUADRONS[squadronId].shelters.push(name); });
  current.aircraft.filter(item => !item.archived).forEach(({ tail, squadronId }) => { if (SQUADRONS[squadronId]) SQUADRONS[squadronId].aircraft.push(tail); });
  ALL_AIRCRAFT.splice(0, ALL_AIRCRAFT.length, ...current.aircraft.filter(item => !item.archived).map(({ tail }) => tail).sort((a, b) => a.localeCompare(b, "he", { numeric: true })));
  updateAircraftOptions(current.squadrons.filter(item => !item.archived).map(({ id }) => id), current.aircraft.filter(item => !item.archived).map(({ tail }) => tail), current.aircraft.filter(item => !item.archived && !item.squadronId).map(({ tail }) => tail));
  document.dispatchEvent(new CustomEvent("ezeizo:aircraft-catalog-updated", { detail: current }));
  return current;
}

export function getAircraftCatalog() {
  return structuredClone(current);
}

export function allCatalogAircraft() {
  return current.aircraft.filter(item => !item.archived).map((item) => item.tail).sort((a, b) => a.localeCompare(b, "he", { numeric: true }));
}

export async function initializeAircraftCatalog({ seedIfMissing = false, managerUid = "", onError = () => {} } = {}) {
  if (initialization) return initialization;
  initialization = (async () => {
    try {
      let catalog = await readAircraftCatalog();
      if (!catalog && seedIfMissing) {
        catalog = await saveAircraftCatalog(normalizeCatalog(initialCatalog), managerUid);
      }
      applyAircraftCatalog(catalog);
    } catch (error) {
      applyAircraftCatalog(initialCatalog);
      onError(error);
    }
    if (!unsubscribe) unsubscribe = watchAircraftCatalog((catalog) => { if (catalog) applyAircraftCatalog(catalog); }, onError);
    return current;
  })();
  try { return await initialization; }
  finally { initialization = null; }
}

export async function persistAircraftCatalog(catalog, managerUid) {
  const normalized = normalizeCatalog(catalog);
  const saved = await saveAircraftCatalog(normalized, managerUid);
  return applyAircraftCatalog(saved);
}

export function clearAircraftCatalogWatch() {
  unsubscribe?.(); unsubscribe = null;
}
