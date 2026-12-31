const $ = (selector) => document.querySelector(selector);
let issues = [];
let keyLoads = [];
const dateKey = (value) => {
  if (!value) return "";
  const date = new Date(typeof value?.toDate === "function" ? value.toDate() : value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date).map(({type, value}) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
const prettyDate = (value) => value ? new Date(`${value}T12:00:00`).toLocaleDateString("he-IL") : "—";
const node = (tag, text, className) => { const item = document.createElement(tag); if (text != null) item.textContent = text; if (className) item.className = className; return item; };
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

function permitsFrom(review = {}) {
  if (!review || typeof review !== "object") return [];
  const rows = [];
  if (review.inspectionPermitUntil) rows.push(["היתר בדיקה", review.inspectionPermitUntil]);
  if (review.flightPermitUntil) rows.push(["היתר טיסה", review.flightPermitUntil]);
  if (review.trackingPermit) rows.push(["היתר מעקב", review.trackingFlights ? `${review.trackingFlights} גיחות` : "פעיל"]);
  if (review.approvalUntil) rows.push(["אישור עד", review.approvalUntil]);
  return rows;
}

function renderPermitTracking() {
  const root = $("#permit-tracking-table");
  if (!root) return;
  root.replaceChildren();
  const rows = [];
  for (const issue of issues) {
    if (!issue || !["open", "pendingReview", "closed"].includes(issue.status)) continue;
    for (const [permit, value] of permitsFrom(issue.managerReview)) {
      rows.push({ squadron: issue.sheet?.squadron, aircraft: issue.sheet?.aircraft, serial: issue.sheet?.serial, fault: issue.sheet?.fault, permit, value, date: issue.reviewedAt || issue.reviewUpdatedAt || issue.createdAt, status: issue.status, kind: "תקלה" });
    }
  }
  for (const load of keyLoads) {
    if (!load || !["pendingReview", "closed"].includes(load.status)) continue;
    const permits = permitsFrom(load.managerReview);
    const aircraft = [...new Set((Array.isArray(load.aircraftIds) && load.aircraftIds.length ? load.aircraftIds : (Array.isArray(load.rows) ? load.rows : []).map(row => row?.aircraft || row?.aircraftId)).filter(Boolean).map(String))];
    for (const [permit, value] of permits) for (const plane of aircraft) {
      rows.push({ squadron: load.squadron, aircraft: plane, serial: load.serial, fault: "הטענת מפתחות", permit, value, date: load.reviewedAt || load.reviewUpdatedAt || load.completedAt || load.date, status: load.status, kind: "מפתחות" });
    }
  }
  rows.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || String(a.aircraft || "").localeCompare(String(b.aircraft || "")));
  if (!rows.length) { root.textContent = "אין כרגע תקלות או הטענות עם אישור או היתר מתועד."; return; }
  const table = document.createElement("table"); table.className = "permit-tracking-table";
  const head = document.createElement("thead"), header = document.createElement("tr");
  for (const title of ["טייסת", "מטוס", "סוג", "מספר תקלה / הטענה", "אישור / היתר", "תוקף / מעקב", "מצב", "תאריך עדכון"]) header.append(node("th", title));
  head.append(header);
  const body = document.createElement("tbody");
  for (const row of rows) {
    const tr = document.createElement("tr");
    const values = [row.squadron || "—", row.aircraft || "—", row.kind, row.serial || "—", row.permit, row.value, row.status === "closed" ? "סגור" : row.status === "pendingReview" ? "ממתין לסגירה" : "פתוח", row.date ? new Date(row.date).toLocaleDateString("he-IL") : "—"];
    values.forEach((value) => tr.append(node("td", value)));
    const fault = node("td", row.fault || "—", "permit-fault-description"); fault.colSpan = 8;
    const faultRow = document.createElement("tr"); faultRow.className = "permit-fault-row"; faultRow.append(fault); body.append(tr, faultRow);
  }
  table.append(head, body); root.append(table);
}

export function selectDailyIssues(records, date) {
  const seen = new Set();
  return (Array.isArray(records) ? records : []).filter(issue => {
    if (!issue || typeof issue !== "object" || issue.status === "cancelled") return false;
    const events = Array.isArray(issue.reopenEvents) ? issue.reopenEvents.filter(Boolean) : [];
    const eligible = [issue.createdAt, issue.closedAt, issue.closed?.state?.closedAt, issue.closed?.record?.closedAt, issue.status === "closed" ? issue.reviewedAt : null, ...events.flatMap(event => [event.priorClosedAt, event.priorReviewedAt])].some(value => dateKey(value) === date);
    if (!eligible) return false;
    const id = issue.id || issue.sheet?.id;
    if (id && seen.has(id)) return false;
    if (id) seen.add(id);
    return true;
  }).sort((a, b) => String(a.sheet?.squadron || "").localeCompare(String(b.sheet?.squadron || "")) || String(a.sheet?.aircraft || "").localeCompare(String(b.sheet?.aircraft || "")) || String(a.sheet?.serial || "").localeCompare(String(b.sheet?.serial || "")));
}
function issuesForDate(date) { return selectDailyIssues(issues, date); }

function materialLines(rows = [], label) {
  const invalid = rows != null && (!Array.isArray(rows) || rows.some(row => row != null && (typeof row !== "object" || Array.isArray(row))));
  const valid = (Array.isArray(rows) ? rows : []).filter(row => row && typeof row === "object" && !Array.isArray(row) && Object.values(row).some(value => String(value ?? "").trim()));
  if (!valid.length) return `${label}: ${invalid ? "נתונים בפורמט לא תקין — נדרשת בדיקה" : "לא תועדו"}`;
  const result = `${label}: ${valid.map((row) => {
    const name = row.name || row.description || row.component || "פריט";
    const serial = row.serial ? ` · מס׳ ${row.serial}` : "";
    const quantity = row.quantityOut || row.quantity || row.quantityIn;
    return `${name}${serial}${quantity ? ` · כמות ${quantity}` : ""}`;
  }).join("; ")}`;
  return invalid ? result + " · נמצאו גם נתונים בפורמט לא תקין" : result;
}

export function dailyReportEntry(issue) {
  const state = (issue.manualPaper ? issue.manualDetails : issue.status === "open" ? issue.workDraft?.state : issue.closed?.state) || issue.manualDetails || {};
  const title = `טייסת ${issue.sheet?.squadron || "—"} · מטוס ${issue.sheet?.aircraft || "—"} · תקלה ${issue.sheet?.serial || "—"}`;
  const status = issue.status === "closed" ? "סגורה" : issue.status === "pendingReview" ? "ממתינה לסגירה" : "פתוחה";
  const lines = [
    issue.sheet?.fault || "ללא תיאור תקלה",
    `מצב: ${status} · זמן פתיחה: ${dateKey(issue.createdAt) ? new Date(typeof issue.createdAt?.toDate === "function" ? issue.createdAt.toDate() : issue.createdAt).toLocaleTimeString("he-IL", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit" }) : "—"}`,
    materialLines(state.removed, "הסרות"), materialLines(state.installed, "הרכבות"),
    materialLines(state.taken, "קשיחים שנצרכו / נלקחו")
  ];
  // Initial intake is already reflected in the work draft when available.
  if (!state.taken?.length && issue.intake?.taken?.length) lines[4] = materialLines(issue.intake.taken, "קשיחים שנקלטו בתחילת העבודה");
  return { title, lines };
}

function renderDailyPreview() {
  const date = $("#daily-report-date")?.value;
  const root = $("#daily-report-preview");
  if (!date || !root) return;
  const daily = issuesForDate(date); root.replaceChildren();
  const label = node("p", `${prettyDate(date)} · ${daily.length} תקלות`, "daily-report-count"); root.append(label);
  if (!daily.length) { root.append(node("p", "לא נמצאו תקלות בתאריך שנבחר.")); return; }
  for (const issue of daily) {
    const entry = dailyReportEntry(issue);
    const section = node("article", null, "daily-report-entry");
    section.append(node("h3", entry.title), ...entry.lines.map(line => node("p", line)));
    section.append(node("div", "הערות:", "daily-report-notes-label"), node("div", "", "daily-report-notes-space"));
    root.append(section);
  }
}

function printDailyReport() {
  const date = $("#daily-report-date").value;
  if (!date || date < $("#daily-report-date").min || date > $("#daily-report-date").max) { $("#daily-report-status").textContent = "אפשר להפיק דוח מהיום ועד שישה ימים לאחור בלבד."; return; }
  const daily = issuesForDate(date);
  if (!daily.length) { $("#daily-report-status").textContent = "אין תקלות לתאריך שבחרת."; return; }
  const popup = window.open("", "_blank");
  if (!popup) { $("#daily-report-status").textContent = "הדפדפן חסם את חלון ההדפסה. אפשר לאפשר חלונות קופצים ולנסות שוב."; return; }
  const entries = daily.map((issue) => {
    const entry = dailyReportEntry(issue);
    return `<article><h2>${escapeHtml(entry.title)}</h2>${entry.lines.map(line => `<p>${escapeHtml(line)}</p>`).join("")}<div class="notes"><strong>הערות:</strong><div></div><div></div></div></article>`;
  }).join("");
  popup.document.open();
  popup.document.write(`<!doctype html><html lang="he" dir="rtl"><meta charset="utf-8"><title>סיום יום · ${escapeHtml(prettyDate(date))}</title><style>body{font:14px Arial,sans-serif;color:#172d40;margin:18mm}h1{font-size:22px}article{border:1px solid #8294a0;padding:12px;margin:0 0 12px;break-inside:avoid}h2{font-size:16px;margin:0 0 8px}h3{font-size:13px;margin:10px 0 4px}p{margin:6px 0}ul{margin:0;padding-right:20px}.notes{margin-top:12px}.notes div{height:27px;border-bottom:1px solid #7c8d97}@media print{body{margin:12mm}button{display:none}}</style><h1>דוחות מג״ת · סיום יום · ${escapeHtml(prettyDate(date))}</h1><p>מספר תקלות: ${daily.length}</p>${entries}<script>window.addEventListener('load',()=>setTimeout(()=>window.print(),250))<\/script></html>`);
  popup.document.close();
  $("#daily-report-status").textContent = `נפתח דוח עם ${daily.length} תקלות. בחלון ההדפסה ניתן לבחור ״שמירה כ־PDF״.`;
}

export function initMagatPages() {
  const input = $("#daily-report-date");
  if (input) {
    const today = dateKey(new Date()), oldestDate = new Date(); oldestDate.setDate(oldestDate.getDate() - 6);
    input.max = today; input.min = dateKey(oldestDate); input.value = today;
    input.addEventListener("change", () => { renderDailyPreview(); });
    $("#daily-report-print").addEventListener("click", printDailyReport);
  }
  renderMagatPages();
}

export function updateMagatPageData({ faults, loads } = {}) {
  if (faults !== undefined) issues = Array.isArray(faults) ? faults : [];
  if (loads !== undefined) keyLoads = Array.isArray(loads) ? loads : [];
  renderMagatPages();
}

function renderMagatPages() { renderPermitTracking(); renderDailyPreview(); }
