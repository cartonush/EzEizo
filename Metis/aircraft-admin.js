import { getAircraftCatalog, persistAircraftCatalog } from "./aircraft-catalog.js?v=1.1.0";

import { makeSquadronEmblem } from "../squadron-emblems.js?v=1.9.19";

const $ = (selector) => document.querySelector(selector);
const make = (tag, text, className) => { const node = document.createElement(tag); if (text != null) node.textContent = text; if (className) node.className = className; return node; };
let catalog = getAircraftCatalog();
let selectedSquadron = "";
let activeAssignment = null;
let saving = false;
let managerUid = "";
let showArchived = false;
const visible = item => Boolean(item.archived) === showArchived;

function showStatus(selector, message, error = false) {
  const node = $(selector); node.textContent = message;
  if (error) node.dataset.state = "error"; else delete node.dataset.state;
}
function squadronLabel(id) { return catalog.squadrons.find((item) => item.id === id)?.id || "ללא שיוך"; }
function squadronBadge(id, label = squadronLabel(id)) {
  const badge = make("span", null, "catalog-squadron-badge");
  const emblem = id && makeSquadronEmblem(id);
  if (emblem) { emblem.loading = "eager"; badge.append(emblem); }
  else if (id) {
    const placeholder = make("span", String(id).trim().slice(0, 2), "catalog-emblem-placeholder");
    placeholder.setAttribute("aria-hidden", "true");
    badge.append(placeholder);
  }
  badge.append(make("span", label));
  return badge;
}
function squadronCell(id, label = "טייסת משויכת") {
  const cell = make("td");
  cell.dataset.label = label;
  cell.append(squadronBadge(id));
  return cell;
}
function labeledCell(value, label) {
  const cell = make("td", value);
  cell.dataset.label = label;
  return cell;
}
function actionCell() {
  const cell = make("td", null, "catalog-action-cell");
  cell.dataset.label = "פעולות";
  const actions = make("div", null, "catalog-row-actions");
  cell.append(actions);
  return [cell, actions];
}
function makeAction(label, action, danger = false) {
  const button = make("button", label, `secondary-button${danger ? " danger-button" : ""}`); button.type = "button"; button.addEventListener("click", action); return button;
}
async function save(next, statusSelector) {
  if (saving) return false;
  saving = true;
  try {
    catalog = await persistAircraftCatalog(next, managerUid);
    showStatus(statusSelector, "השינויים נשמרו.");
    return true;
  } catch (error) { showStatus(statusSelector, `השמירה נכשלה: ${error.message}`, true); return false; }
  finally { saving = false; }
}

function closeSquadronDetails() {
  selectedSquadron = "";
  const dialog = $("#squadron-detail");
  if (dialog.open) dialog.close();
}
function renderSquadronDetails(id) {
  $("#squadron-detail-title").replaceChildren(squadronBadge(id, `טייסת ${id}`));
  const shelters = catalog.shelters.filter(item => item.squadronId === id).map(item => item.name);
  const aircraft = catalog.aircraft.filter(item => item.squadronId === id).map(item => item.tail).sort((a, b) => a.localeCompare(b, "he", { numeric: true }));
  $("#squadron-shelters").replaceChildren(...(shelters.length ? shelters : ["אין דת״קים משויכים"]).map(value => make("li", value)));
  $("#squadron-aircraft").replaceChildren(...(aircraft.length ? aircraft : ["אין מטוסים משויכים"]).map(value => make("li", value)));
}

function renderSquadrons() {
  const list = $("#squadrons-list"); list.replaceChildren();
  for (const squadron of catalog.squadrons.filter(visible)) {
    const card = make("article", null, "issue-item"), title = make("strong");
    title.append(squadronBadge(squadron.id, `טייסת ${squadron.id}`));
    const shelterCount = catalog.shelters.filter((item) => item.squadronId === squadron.id).length;
    const aircraftCount = catalog.aircraft.filter((item) => item.squadronId === squadron.id).length;
    const view = makeAction(`פרטים · ${shelterCount} דת״קים · ${aircraftCount} מטוסים`, () => {
      selectedSquadron = squadron.id;
      renderSquadronDetails(squadron.id);
      const dialog = $("#squadron-detail");
      if (!dialog.open) dialog.showModal();
    });
    view.setAttribute("aria-haspopup", "dialog");
    const remove = makeAction(squadron.archived ? "שחזר טייסת" : "העבר לארכיון", async () => {
      if (!window.confirm(squadron.archived ? "לשחזר את הטייסת?" : `להעביר את הטייסת לארכיון? ${shelterCount} דת״קים ו־${aircraftCount} מטוסים יהפכו ללא משויכים. כל הנתונים יישמרו.`)) return;
      const next = structuredClone(catalog);
      next.squadrons.find(item => item.id === squadron.id).archived = !squadron.archived;
      if (!squadron.archived) {
      next.shelters.forEach((item) => { if (item.squadronId === squadron.id) item.squadronId = ""; });
      next.aircraft.forEach((item) => { if (item.squadronId === squadron.id) item.squadronId = ""; });
      }
      if (await save(next, "#squadron-admin-status")) { if (selectedSquadron === squadron.id) { closeSquadronDetails(); } renderAll(); }
    }, !squadron.archived);
    const actions = make("div", null, "catalog-row-actions"); actions.append(view, remove); card.append(title, actions); list.append(card);
  }
  if (!catalog.squadrons.some(visible)) list.textContent = "אין טייסות ברשימה.";
}

function renderShelters() {
  const body = $("#shelters-table"); body.replaceChildren();
  for (const shelter of catalog.shelters.filter(visible).sort((a, b) => a.name.localeCompare(b.name, "he"))) {
    const row = document.createElement("tr"); row.append(labeledCell(shelter.name, "דת״ק"), squadronCell(shelter.squadronId));
    const [actionCellNode, actions] = actionCell();
    if (!shelter.archived) actions.append(makeAction("העבר / שייך", () => openAssignment("shelter", shelter.id, shelter.name, shelter.squadronId)));
    actions.append(makeAction(shelter.archived ? "שחזר דת״ק" : "העבר לארכיון", async () => {
      if (!window.confirm(shelter.archived ? "לשחזר את הדת״ק ללא שיוך?" : "להעביר את הדת״ק לארכיון? הנתונים יישמרו.")) return;
      const next = structuredClone(catalog); const item = next.shelters.find(item => item.id === shelter.id); item.archived = !shelter.archived; item.squadronId = "";
      if (await save(next, "#shelter-admin-status")) renderAll();
    }, !shelter.archived));
    row.append(actionCellNode); body.append(row);
  }
}

function renderShelterAssignments() {
  const body = $("#shelter-assign-table"); body.replaceChildren();
  for (const shelter of catalog.shelters.filter(item => !item.archived).sort((a, b) => a.name.localeCompare(b.name, "he"))) {
    const row = document.createElement("tr"); row.append(labeledCell(shelter.name, "דת״ק"), squadronCell(shelter.squadronId, "טייסת נוכחית"));
    const [actionCellNode, action] = actionCell(); action.append(makeAction(shelter.squadronId ? "העבר לטייסת אחרת" : "שייך לטייסת", () => openAssignment("shelter", shelter.id, shelter.name, shelter.squadronId)));
    row.append(actionCellNode); body.append(row);
  }
}

function renderAircraft() {
  const body = $("#aircraft-table"); body.replaceChildren();
  for (const aircraft of catalog.aircraft.filter(visible).sort((a, b) => a.tail.localeCompare(b.tail, "he", { numeric: true }))) {
    const row = document.createElement("tr"); row.append(labeledCell(aircraft.tail, "מספר זנב"), squadronCell(aircraft.squadronId));
    const [actionCellNode, actions] = actionCell();
    if (!aircraft.archived) actions.append(makeAction(aircraft.squadronId ? "העבר לטייסת אחרת" : "שייך לטייסת", () => openAssignment("aircraft", aircraft.tail, aircraft.tail, aircraft.squadronId)));
    actions.append(makeAction(aircraft.archived ? "שחזר מטוס" : "העבר לארכיון", async () => {
      if (!window.confirm(aircraft.archived ? "לשחזר את המטוס ללא שיוך?" : "להעביר את המטוס לארכיון? הקבועים וכל ההיסטוריה יישמרו.")) return;
      const next = structuredClone(catalog); const item = next.aircraft.find(item => item.tail === aircraft.tail); item.archived = !aircraft.archived; item.squadronId = "";
      if (await save(next, "#aircraft-admin-status")) renderAll();
    }, !aircraft.archived));
    row.append(actionCellNode); body.append(row);
  }
}

function openAssignment(type, id, label, selected) {
  activeAssignment = { type, id };
  $("#catalog-assignment-title").textContent = type === "shelter" ? "שיוך דת״ק לטייסת" : "שיוך מטוס לטייסת";
  $("#catalog-assignment-description").textContent = `${type === "shelter" ? "דת״ק" : "מטוס"} ${label} · ${selected ? `משויך כרגע לטייסת ${selected}` : "ללא שיוך כרגע"}`;
  const select = $("#catalog-assignment-squadron");
  select.replaceChildren(new Option("ללא שיוך", ""), ...catalog.squadrons.filter(item => !item.archived).map(({ id: name }) => new Option(`טייסת ${name}`, name)));
  select.value = selected || "";
  $("#catalog-assignment-status").textContent = "";
  $("#catalog-assignment-dialog").showModal();
}

function renderAll() {
  renderSquadrons(); renderShelters(); renderShelterAssignments(); renderAircraft();
  if ($("#squadron-detail").open && selectedSquadron) {
    if (catalog.squadrons.some(item => item.id === selectedSquadron && visible(item))) renderSquadronDetails(selectedSquadron);
    else closeSquadronDetails();
  }
}

export function initAircraftAdmin(managerUser) {
  managerUid = managerUser.uid;
  catalog = getAircraftCatalog();
  const detailsDialog = $("#squadron-detail");
  $("#squadron-detail-close").addEventListener("click", closeSquadronDetails);
  detailsDialog.addEventListener("close", () => { if (!detailsDialog.open) selectedSquadron = ""; });
  window.addEventListener("hashchange", () => { if (location.hash !== "#squadrons") closeSquadronDetails(); });
  document.querySelectorAll("[data-catalog-archive-toggle]").forEach(button => button.addEventListener("click", () => { showArchived = !showArchived; document.querySelectorAll("[data-catalog-archive-toggle]").forEach(el => { el.textContent = showArchived ? "הצג פעילים" : "הצג ארכיון"; el.setAttribute("aria-pressed", String(showArchived)); }); closeSquadronDetails(); document.querySelectorAll("#new-squadron-form, #new-shelter-form, #new-aircraft-form").forEach(form => { form.hidden = showArchived; }); renderAll(); }));
  $("#new-squadron-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const name = event.currentTarget.elements.name.value.trim();
    if (catalog.squadrons.some((item) => item.id.toLocaleLowerCase() === name.toLocaleLowerCase())) return showStatus("#squadron-admin-status", "הטייסת כבר קיימת. אם היא בארכיון, ניתן לשחזר אותה.", true);
    const next = structuredClone(catalog); next.squadrons.push({ id: name });
    const form = event.currentTarget;
    if (await save(next, "#squadron-admin-status")) { form.reset(); renderAll(); }
  });
  $("#new-shelter-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const name = event.currentTarget.elements.name.value.trim();
    if (catalog.shelters.some((item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) return showStatus("#shelter-admin-status", "דת״ק בשם הזה כבר קיים. אם הוא בארכיון, ניתן לשחזר אותו.", true);
    const next = structuredClone(catalog); next.shelters.push({ id: crypto.randomUUID(), name, squadronId: "" });
    const form = event.currentTarget;
    if (await save(next, "#shelter-admin-status")) { form.reset(); renderAll(); }
  });
  $("#new-aircraft-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const tail = event.currentTarget.elements.tail.value.trim();
    if (!/^[0-9]{3}$/.test(tail)) return showStatus("#aircraft-admin-status", "יש להזין מספר זנב בן שלוש ספרות.", true);
    if (catalog.aircraft.some((item) => item.tail === tail)) return showStatus("#aircraft-admin-status", "מספר המטוס כבר קיים. אם הוא בארכיון, ניתן לשחזר אותו.", true);
    const next = structuredClone(catalog); next.aircraft.push({ tail, squadronId: "" });
    const form = event.currentTarget;
    if (await save(next, "#aircraft-admin-status")) { form.reset(); const message = `מטוס ${tail} נוצר. יש לשייך אותו לטייסת ולעדכן את הקבועים.`; showStatus("#aircraft-admin-status", message); renderAll(); window.alert(message); }
  });
  $("#catalog-assignment-cancel").addEventListener("click", () => $("#catalog-assignment-dialog").close());
  $("#catalog-assignment-save").addEventListener("click", async () => {
    if (!activeAssignment) return;
    const squadronId = $("#catalog-assignment-squadron").value;
    if (squadronId && !catalog.squadrons.some(item => item.id === squadronId && !item.archived)) return showStatus("#catalog-assignment-status", "הטייסת אינה זמינה עוד.", true);
    const next = structuredClone(catalog);
    if (activeAssignment.type === "shelter") {
      const shelter = next.shelters.find((item) => item.id === activeAssignment.id && !item.archived);
      if (!shelter) return showStatus("#catalog-assignment-status", "הרשומה אינה זמינה עוד.", true);
      if (squadronId && next.shelters.some((item) => !item.archived && item.id !== shelter.id && item.squadronId === squadronId && item.name.toLocaleLowerCase() === shelter.name.toLocaleLowerCase())) {
        showStatus("#catalog-assignment-status", "כבר קיים דת״ק בשם הזה בטייסת שנבחרה.", true); return;
      }
      shelter.squadronId = squadronId;
    }
    else { const plane = next.aircraft.find(item => item.tail === activeAssignment.id && !item.archived); if (!plane) return showStatus("#catalog-assignment-status", "הרשומה אינה זמינה עוד.", true); plane.squadronId = squadronId; }
    const statusSelector = activeAssignment.type === "shelter" ? "#shelter-admin-status" : "#aircraft-admin-status";
    const button = $("#catalog-assignment-save"); button.disabled = true;
    if (await save(next, statusSelector)) { $("#catalog-assignment-dialog").close(); renderAll(); } else showStatus("#catalog-assignment-status", $(statusSelector).textContent, true);
    button.disabled = false;
  });
  document.addEventListener("ezeizo:aircraft-catalog-updated", (event) => { catalog = structuredClone(event.detail); renderAll(); });
  renderAll();
}

