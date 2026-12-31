import { watchSystems, watchComponents, saveSystem, saveComponent, archiveSystem, archiveComponent } from "../firebase-sync.js?v=1.9.68";
import { SYSTEMS, COMPONENTS_BY_SYSTEM } from "./catalog.js?v=1.9.0";
import { VOLUMES, DEFAULT_SYSTEMS, DEFAULT_COMPONENTS, mergeCatalog, volumeLabel } from "./catalog-data.js?v=1.9.33";

let savedSystems = [], savedComponents = [];
let selectedComponentSystem = "";
const systems = () => mergeCatalog(DEFAULT_SYSTEMS, savedSystems);
const components = () => mergeCatalog(DEFAULT_COMPONENTS, savedComponents);
const status = (selector, message, error = false) => { const el = document.querySelector(selector); el.textContent = message; if (error) el.dataset.state = "error"; else delete el.dataset.state; };

function syncCatalog() {
  SYSTEMS.splice(0, SYSTEMS.length, ...systems().map(({ name, code, volume }) => ({ name, code, volume })));
  for (const key of Object.keys(COMPONENTS_BY_SYSTEM)) delete COMPONENTS_BY_SYSTEM[key];
  for (const item of components()) {
    const system = systems().find(({ id }) => id === item.systemId);
    if (system) (COMPONENTS_BY_SYSTEM[system.name] ||= []).push(item.name);
  }
  for (const id of ["history-aircraft-system", "history-component-system"]) {
    const select = document.getElementById(id);
    if (!select?.options.length || select.options.length === 1) continue;
    const old = select.value;
    select.replaceChildren(new Option("בחר מערכת", ""), ...systems().map((item) => new Option(item.name, item.name)));
    select.value = old;
    select.dispatchEvent(new Event("change"));
  }
}

function field(value, label, maxLength = 80) {
  const input = document.createElement("input"); input.value = value || ""; input.maxLength = maxLength; input.setAttribute("aria-label", label); return input;
}
function volumeSelect(value, label) {
  const select = document.createElement("select"); select.required = true; select.setAttribute("aria-label", label);
  select.append(new Option("בחר כרך", ""), ...VOLUMES.map((item) => new Option(volumeLabel(item.code), item.code)));
  select.value = value || "";
  return select;
}

function renderSystems() {
  const body = document.querySelector("#systems-table"); body.replaceChildren();
  const query = document.querySelector("#system-search").value.trim().toLocaleLowerCase("he");
  const visible = systems().filter((item) => `${item.name} ${item.code} ${volumeLabel(item.volume)}`.toLocaleLowerCase("he").includes(query));
  visible.forEach((item) => {
    const row = document.createElement("tr"), name = field(item.name, `שם מערכת ${item.name}`), code = field(item.code, `קוד מערכת ${item.name}`, 30), volume = volumeSelect(item.volume, `כרך ${item.name}`);
    for (const [label, input] of [["שם מערכת", name], ["קוד מערכת", code], ["כרך", volume]]) { const cell = document.createElement("td"); cell.dataset.label = label; cell.append(input); row.append(cell); }
    const action = document.createElement("td"); action.dataset.label = "פעולות";
    const button = document.createElement("button"); button.type = "button"; button.className = "secondary-button"; button.textContent = "שמור";
    button.addEventListener("click", async () => { button.disabled = true; try { await saveSystem(item.id, name.value, code.value, volume.value); status("#system-status", `המערכת ${name.value} נשמרה.`); } catch (error) { status("#system-status", `שמירת המערכת נכשלה: ${error.message}`, true); } finally { button.disabled = false; } });
    const remove = document.createElement("button"); remove.type = "button"; remove.className = "secondary-button danger-button"; remove.textContent = "מחק"; remove.setAttribute("aria-label", `מחק מערכת ${item.name}`);
    remove.addEventListener("click", async () => {
      if (components().some((part) => part.systemId === item.id)) { status("#system-status", "יש למחוק קודם את המכלולים המשויכים למערכת.", true); return; }
      if (!window.confirm(`האם את/ה בטוח/ה שברצונך למחוק את המערכת ${item.name}?`)) return;
      remove.disabled = true;
      try { await archiveSystem(item); status("#system-status", `המערכת ${item.name} נמחקה מהרשימה.`); }
      catch (error) { status("#system-status", `מחיקת המערכת נכשלה: ${error.message}`, true); remove.disabled = false; }
    });
    action.append(button, remove); row.append(action); body.append(row);
  });
  if (!visible.length) { const row = document.createElement("tr"), cell = document.createElement("td"); cell.colSpan = 4; cell.textContent = "לא נמצאו מערכות התואמות לחיפוש."; row.append(cell); body.append(row); }
  const select = document.querySelector('#component-form [name="systemId"]'), previous = select.value;
  select.replaceChildren(new Option("בחר מערכת", ""), ...systems().map((item) => new Option(item.name, item.id)));
  select.value = previous;
  const formVolume = document.querySelector('#system-form [name="volume"]'), previousVolume = formVolume.value;
  formVolume.replaceChildren(new Option("בחר כרך", ""), ...VOLUMES.map((item) => new Option(volumeLabel(item.code), item.code)));
  formVolume.value = previousVolume;
}

function renderComponents() {
  const allSystems = systems(), allComponents = components();
  const search = document.querySelector("#component-search");
  const query = search.value.trim().toLocaleLowerCase("he");
  const picker = document.querySelector("#component-system-list");
  const results = document.querySelector("#component-results");
  const body = document.querySelector("#components-table");
  const bySystem = new Map(allSystems.map(system => [system.id, []]));
  const unassigned = [];
  for (const part of allComponents) (bySystem.get(part.systemId) || unassigned).push(part);
  const system = allSystems.find(item => item.id === selectedComponentSystem);
  if (!system && selectedComponentSystem !== "__unassigned__") selectedComponentSystem = "";
  if (selectedComponentSystem === "__unassigned__" && !unassigned.length) selectedComponentSystem = "";
  const showResults = Boolean(query || selectedComponentSystem);
  document.querySelector("#component-systems").hidden = showResults;
  results.hidden = !showResults;
  document.querySelector("#component-search-clear").hidden = !search.value;
  picker.replaceChildren();
  const addCard = (id, name, code, count) => {
    const button = document.createElement("button"); button.type = "button"; button.className = "manager-home-tile component-system-card";
    button.dataset.systemId = id;
    const title = document.createElement("strong"); title.textContent = name;
    const info = document.createElement("span"); info.textContent = [code, `${count} מכלולים`].filter(Boolean).join(" · ");
    button.append(title, info);
    button.addEventListener("click", () => {
      selectedComponentSystem = id; search.value = "";
      const select = document.querySelector('#component-form [name="systemId"]');
      select.value = id === "__unassigned__" ? "" : id;
      renderComponents();
    });
    picker.append(button);
  };
  allSystems.forEach(item => addCard(item.id, item.name, item.code, bySystem.get(item.id).length));
  if (unassigned.length) addCard("__unassigned__", "מכלולים ללא מערכת זמינה", "", unassigned.length);
  if (!allSystems.length && !unassigned.length) picker.textContent = "אין מערכות להצגה.";
  body.replaceChildren();
  if (!showResults) return;
  const visible = query ? allComponents.filter(item => String(item.name || "").toLocaleLowerCase("he").includes(query))
    : selectedComponentSystem === "__unassigned__" ? unassigned : bySystem.get(selectedComponentSystem) || [];
  document.querySelector("#component-results-title").textContent = query ? "תוצאות חיפוש בכל המערכות" : system?.name || "מכלולים ללא מערכת זמינה";
  document.querySelector("#component-results-count").textContent = `${visible.length} מכלולים`;
  const empty = document.querySelector("#component-empty");
  empty.textContent = query ? "לא נמצאו מכלולים התואמים לחיפוש." : "אין מכלולים במערכת זו.";
  empty.hidden = visible.length > 0;
  document.querySelector("#component-table-wrap").hidden = !visible.length;
  visible.forEach((item) => {
    const row = document.createElement("tr"), name = field(item.name, `שם מכלול ${item.name}`);
    const system = document.createElement("select"); system.setAttribute("aria-label", `מערכת למכלול ${item.name}`);
    system.append(new Option("בחר מערכת", "")); allSystems.forEach((entry) => system.append(new Option(entry.name, entry.id))); system.value = item.systemId;
    for (const [label, input] of [["מכלול", name], ["מערכת", system]]) { const cell = document.createElement("td"); cell.dataset.label = label; cell.append(input); row.append(cell); }
    const action = document.createElement("td"); action.dataset.label = "פעולות";
    const button = document.createElement("button"); button.type = "button"; button.className = "secondary-button"; button.textContent = "שמור";
    button.addEventListener("click", async () => { if (!name.value.trim() || !system.value) { status("#component-status", "יש להזין שם מכלול ולבחור מערכת.", true); return; } button.disabled = true; try { await saveComponent(item.id, name.value, system.value); status("#component-status", `המכלול ${name.value} נשמר.`); } catch (error) { status("#component-status", `שמירת המכלול נכשלה: ${error.message}`, true); } finally { button.disabled = false; } });
    const remove = document.createElement("button"); remove.type = "button"; remove.className = "secondary-button danger-button"; remove.textContent = "מחק"; remove.setAttribute("aria-label", `מחק מכלול ${item.name}`);
    remove.addEventListener("click", async () => { if (!window.confirm(`האם את/ה בטוח/ה שברצונך למחוק את המכלול ${item.name}?`)) return;
      remove.disabled = true;
      try { await archiveComponent(item); status("#component-status", `המכלול ${item.name} נמחק מהרשימה.`); }
      catch (error) { status("#component-status", `מחיקת המכלול נכשלה: ${error.message}`, true); remove.disabled = false; }
    });
    action.append(button, remove); row.append(action); body.append(row);
  });
}

export function initCatalogAdmin() {
  const render = () => { syncCatalog(); renderSystems(); renderComponents(); };
  render();
  document.querySelector("#system-search").addEventListener("input", renderSystems);
  const componentSearch = document.querySelector("#component-search");
  componentSearch.addEventListener("input", renderComponents);
  document.querySelector("#component-search-clear").addEventListener("click", () => {
    componentSearch.value = ""; renderComponents(); componentSearch.focus();
  });
  document.querySelector("#component-systems-back").addEventListener("click", () => {
    const previous = selectedComponentSystem;
    selectedComponentSystem = ""; componentSearch.value = "";
    renderComponents();
    [...document.querySelectorAll("#component-system-list button")].find(button => button.dataset.systemId === previous)?.focus();
  });
  watchSystems((items) => { savedSystems = items; render(); }, (error) => status("#system-status", `טעינת מערכות נכשלה: ${error.message}`, true));
  watchComponents((items) => { savedComponents = items; render(); }, (error) => status("#component-status", `טעינת מכלולים נכשלה: ${error.message}`, true));
  document.querySelector("#system-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const form = event.currentTarget, button = form.querySelector("button"); button.disabled = true;
    const name = form.elements.name.value.trim();
    if (systems().some((item) => item.name.toLocaleLowerCase("he") === name.toLocaleLowerCase("he"))) { status("#system-status", "המערכת כבר קיימת. ערוך אותה בטבלה.", true); button.disabled = false; return; }
    try { await saveSystem(`system_${crypto.randomUUID()}`, name, form.elements.code.value, form.elements.volume.value); form.reset(); status("#system-status", "המערכת נוספה."); }
    catch (error) { status("#system-status", `הוספת מערכת נכשלה: ${error.message}`, true); } finally { button.disabled = false; }
  });
  document.querySelector("#component-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const form = event.currentTarget, button = form.querySelector("button"); button.disabled = true;
    const name = form.elements.name.value.trim(), systemId = form.elements.systemId.value;
    if (components().some((item) => item.name.toLocaleLowerCase("he") === name.toLocaleLowerCase("he") && item.systemId === systemId)) { status("#component-status", "המכלול כבר קיים במערכת הזאת. ערוך אותו בטבלה.", true); button.disabled = false; return; }
    try { await saveComponent(`component_${crypto.randomUUID()}`, name, systemId); form.reset(); form.elements.systemId.value = selectedComponentSystem === "__unassigned__" ? "" : selectedComponentSystem; status("#component-status", "המכלול נוסף."); }
    catch (error) { status("#component-status", `הוספת מכלול נכשלה: ${error.message}`, true); } finally { button.disabled = false; }
  });
}

