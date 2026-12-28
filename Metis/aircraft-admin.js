import { getAircraftCatalog, applyAircraftCatalog, persistAircraftCatalog } from "./aircraft-catalog.js?v=1.0.0";
import { deleteAircraftFromCatalog } from "../firebase-sync.js?v=1.9.60";

const $ = (selector) => document.querySelector(selector);
const make = (tag, text, className) => { const node = document.createElement(tag); if (text != null) node.textContent = text; if (className) node.className = className; return node; };
let catalog = getAircraftCatalog();
let selectedSquadron = "";
let activeAssignment = null;
let saving = false;
let managerUid = "";

function showStatus(selector, message, error = false) {
  const node = $(selector); node.textContent = message;
  if (error) node.dataset.state = "error"; else delete node.dataset.state;
}
function squadronLabel(id) { return catalog.squadrons.find((item) => item.id === id)?.id || "ללא שיוך"; }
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

function renderSquadrons() {
  const list = $("#squadrons-list"); list.replaceChildren();
  for (const squadron of catalog.squadrons) {
    const card = make("article", null, "issue-item"), title = make("strong", `טייסת ${squadron.id}`);
    const shelterCount = catalog.shelters.filter((item) => item.squadronId === squadron.id).length;
    const aircraftCount = catalog.aircraft.filter((item) => item.squadronId === squadron.id).length;
    const view = makeAction(`פרטים · ${shelterCount} דת״קים · ${aircraftCount} מטוסים`, () => {
      selectedSquadron = squadron.id;
      $("#squadron-detail-title").textContent = `טייסת ${squadron.id}`;
      const shelters = catalog.shelters.filter((item) => item.squadronId === squadron.id).map((item) => item.name);
      const aircraft = catalog.aircraft.filter((item) => item.squadronId === squadron.id).map((item) => item.tail).sort((a, b) => a.localeCompare(b, "he", { numeric: true }));
      $("#squadron-shelters").replaceChildren(...(shelters.length ? shelters : ["אין דת״קים משויכים"]).map((value) => make("li", value)));
      $("#squadron-aircraft").replaceChildren(...(aircraft.length ? aircraft : ["אין מטוסים משויכים"]).map((value) => make("li", value)));
      $("#squadron-detail").hidden = false;
    });
    const remove = makeAction("מחק טייסת", async () => {
      if (!window.confirm(`למחוק את טייסת ${squadron.id}? ${shelterCount} דת״קים ו־${aircraftCount} מטוסים יהפכו ללא משויכים. היסטוריית תקלות ומפתחות תישאר.`)) return;
      const next = structuredClone(catalog);
      next.squadrons = next.squadrons.filter((item) => item.id !== squadron.id);
      next.shelters.forEach((item) => { if (item.squadronId === squadron.id) item.squadronId = ""; });
      next.aircraft.forEach((item) => { if (item.squadronId === squadron.id) item.squadronId = ""; });
      if (await save(next, "#squadron-admin-status")) { if (selectedSquadron === squadron.id) { selectedSquadron = ""; $("#squadron-detail").hidden = true; } renderAll(); }
    }, true);
    card.append(title, view, remove); list.append(card);
  }
  if (!catalog.squadrons.length) list.textContent = "אין טייסות ברשימה.";
}

function renderShelters() {
  const body = $("#shelters-table"); body.replaceChildren();
  for (const shelter of [...catalog.shelters].sort((a, b) => a.name.localeCompare(b.name, "he"))) {
    const row = document.createElement("tr"); row.append(make("td", shelter.name), make("td", squadronLabel(shelter.squadronId)));
    const actions = document.createElement("td");
    actions.append(makeAction("העבר / שייך", () => openAssignment("shelter", shelter.id, shelter.name, shelter.squadronId)));
    actions.append(makeAction("מחק", async () => {
      if (!window.confirm(`למחוק את דת״ק ${shelter.name}? רשומות היסטוריות של תקלות והטענות יישארו.`)) return;
      const next = structuredClone(catalog); next.shelters = next.shelters.filter((item) => item.id !== shelter.id);
      if (await save(next, "#shelter-admin-status")) renderAll();
    }, true));
    row.append(actions); body.append(row);
  }
}

function renderShelterAssignments() {
  const body = $("#shelter-assign-table"); body.replaceChildren();
  for (const shelter of [...catalog.shelters].sort((a, b) => a.name.localeCompare(b.name, "he"))) {
    const row = document.createElement("tr"); row.append(make("td", shelter.name), make("td", squadronLabel(shelter.squadronId)));
    const action = document.createElement("td"); action.append(makeAction(shelter.squadronId ? "העבר לטייסת אחרת" : "שייך לטייסת", () => openAssignment("shelter", shelter.id, shelter.name, shelter.squadronId)));
    row.append(action); body.append(row);
  }
}

function renderAircraft() {
  const body = $("#aircraft-table"); body.replaceChildren();
  for (const aircraft of [...catalog.aircraft].sort((a, b) => a.tail.localeCompare(b.tail, "he", { numeric: true }))) {
    const row = document.createElement("tr"); row.append(make("td", aircraft.tail), make("td", squadronLabel(aircraft.squadronId)));
    const actions = document.createElement("td");
    actions.append(makeAction(aircraft.squadronId ? "העבר לטייסת אחרת" : "שייך לטייסת", () => openAssignment("aircraft", aircraft.tail, aircraft.tail, aircraft.squadronId)));
    actions.append(makeAction("מחק מטוס", async () => {
      if (!window.confirm(`למחוק את מטוס ${aircraft.tail}? הקבועים שלו יימחקו. היסטוריית התקלות, הטענות והמפתחות תישאר.`)) return;
      const next = structuredClone(catalog); next.aircraft = next.aircraft.filter((item) => item.tail !== aircraft.tail);
      if (saving) return;
      saving = true;
      try {
        await deleteAircraftFromCatalog(next, aircraft.tail, managerUid);
        catalog = applyAircraftCatalog(next);
        showStatus("#aircraft-admin-status", `מטוס ${aircraft.tail} נמחק. היסטוריית התקלות והמפתחות נשמרה.`);
        renderAll();
      } catch (error) { showStatus("#aircraft-admin-status", `מחיקת המטוס נכשלה: ${error.message}`, true); }
      finally { saving = false; }
    }, true));
    row.append(actions); body.append(row);
  }
}

function openAssignment(type, id, label, selected) {
  activeAssignment = { type, id };
  $("#catalog-assignment-title").textContent = type === "shelter" ? "שיוך דת״ק לטייסת" : "שיוך מטוס לטייסת";
  $("#catalog-assignment-description").textContent = `${type === "shelter" ? "דת״ק" : "מטוס"} ${label} · ${selected ? `משויך כרגע לטייסת ${selected}` : "ללא שיוך כרגע"}`;
  const select = $("#catalog-assignment-squadron");
  select.replaceChildren(new Option("ללא שיוך", ""), ...catalog.squadrons.map(({ id: name }) => new Option(`טייסת ${name}`, name)));
  select.value = selected || "";
  $("#catalog-assignment-status").textContent = "";
  $("#catalog-assignment-dialog").showModal();
}

function renderAll() {
  renderSquadrons(); renderShelters(); renderShelterAssignments(); renderAircraft();
}

export function initAircraftAdmin(managerUser) {
  managerUid = managerUser.uid;
  catalog = getAircraftCatalog();
  $("#new-squadron-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const name = event.currentTarget.elements.name.value.trim();
    if (catalog.squadrons.some((item) => item.id.toLocaleLowerCase() === name.toLocaleLowerCase())) return showStatus("#squadron-admin-status", "הטייסת כבר קיימת.", true);
    const next = structuredClone(catalog); next.squadrons.push({ id: name });
    if (await save(next, "#squadron-admin-status")) { event.currentTarget.reset(); renderAll(); }
  });
  $("#new-shelter-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const name = event.currentTarget.elements.name.value.trim();
    if (catalog.shelters.some((item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) return showStatus("#shelter-admin-status", "דת״ק בשם הזה כבר קיים.", true);
    const next = structuredClone(catalog); next.shelters.push({ id: crypto.randomUUID(), name, squadronId: "" });
    if (await save(next, "#shelter-admin-status")) { event.currentTarget.reset(); renderAll(); }
  });
  $("#new-aircraft-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const tail = event.currentTarget.elements.tail.value.trim();
    if (!/^[0-9]{3}$/.test(tail)) return showStatus("#aircraft-admin-status", "יש להזין מספר זנב בן שלוש ספרות.", true);
    if (catalog.aircraft.some((item) => item.tail === tail)) return showStatus("#aircraft-admin-status", "מספר המטוס כבר קיים.", true);
    const next = structuredClone(catalog); next.aircraft.push({ tail, squadronId: "" });
    if (await save(next, "#aircraft-admin-status")) { event.currentTarget.reset(); const message = `מטוס ${tail} נוצר. יש לשייך אותו לטייסת ולעדכן את הקבועים.`; showStatus("#aircraft-admin-status", message); renderAll(); window.alert(message); }
  });
  $("#catalog-assignment-cancel").addEventListener("click", () => $("#catalog-assignment-dialog").close());
  $("#catalog-assignment-save").addEventListener("click", async () => {
    if (!activeAssignment) return;
    const squadronId = $("#catalog-assignment-squadron").value;
    const next = structuredClone(catalog);
    if (activeAssignment.type === "shelter") {
      const shelter = next.shelters.find((item) => item.id === activeAssignment.id);
      if (squadronId && next.shelters.some((item) => item.id !== shelter.id && item.squadronId === squadronId && item.name.toLocaleLowerCase() === shelter.name.toLocaleLowerCase())) {
        showStatus("#catalog-assignment-status", "כבר קיים דת״ק בשם הזה בטייסת שנבחרה.", true); return;
      }
      shelter.squadronId = squadronId;
    }
    else next.aircraft.find((item) => item.tail === activeAssignment.id).squadronId = squadronId;
    const statusSelector = activeAssignment.type === "shelter" ? "#shelter-admin-status" : "#aircraft-admin-status";
    const button = $("#catalog-assignment-save"); button.disabled = true;
    if (await save(next, statusSelector)) { $("#catalog-assignment-dialog").close(); renderAll(); }
    button.disabled = false;
  });
  document.addEventListener("ezeizo:aircraft-catalog-updated", (event) => { catalog = structuredClone(event.detail); renderAll(); });
  renderAll();
}
