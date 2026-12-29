const $ = (selector) => document.querySelector(selector);
let issues = [];
let keyLoads = [];
const dateKey = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date).map(({type, value}) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
const prettyDate = (value) => value ? new Date(`${value}T12:00:00`).toLocaleDateString("he-IL") : "—";
const node = (tag, text, className) => { const item = document.createElement(tag); if (text != null) item.textContent = text; if (className) item.className = className; return item; };
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

function permitsFrom(review = {}) {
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
    if (!["open", "pendingReview", "closed"].includes(issue.status)) continue;
    for (const [permit, value] of permitsFrom(issue.managerReview)) {
      rows.push({ squadron: issue.sheet?.squadron, aircraft: issue.sheet?.aircraft, serial: issue.sheet?.serial, fault: issue.sheet?.fault, permit, value, date: issue.reviewedAt || issue.reviewUpdatedAt || issue.createdAt, status: issue.status, kind: "תקלה" });
    }
  }
  for (const load of keyLoads) {
    if (!["pendingReview", "closed"].includes(load.status)) continue;
    const permits = permitsFrom(load.managerReview);
    const aircraft = load.aircraftIds?.length ? load.aircraftIds : (load.rows || []).map((row) => row.aircraft || row.aircraftId).filter(Boolean);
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

function issuesForDate(date) {
  return issues.filter((issue) => issue.status !== "cancelled" && [issue.createdAt, issue.closedAt, issue.closed?.state?.closedAt, issue.closed?.record?.closedAt, issue.status === "closed" ? issue.reviewedAt : null, ...(issue.reopenEvents || []).flatMap(event => [event.priorClosedAt, event.priorReviewedAt])].some(value => dateKey(value) === date))
    .sort((a, b) => String(a.sheet?.squadron || "").localeCompare(String(b.sheet?.squadron || "")) || String(a.sheet?.aircraft || "").localeCompare(String(b.sheet?.aircraft || "")) || String(a.sheet?.serial || "").localeCompare(String(b.sheet?.serial || "")));
}

function materialLines(rows = [], label) {
  const valid = rows.filter((row) => row && Object.values(row).some((value) => String(value ?? "").trim()));
  if (!valid.length) return `${label}: לא תועדו`;
  return `${label}: ${valid.map((row) => {
    const name = row.name || row.description || row.component || "פריט";
    const serial = row.serial ? ` · מס׳ ${row.serial}` : "";
    const quantity = row.quantityOut || row.quantity || row.quantityIn;
    return `${name}${serial}${quantity ? ` · כמות ${quantity}` : ""}`;
  }).join("; ")}`;
}

function renderDailyPreview() {
  const date = $("#daily-report-date")?.value;
  const root = $("#daily-report-preview");
  if (!date || !root) return;
  const daily = issuesForDate(date); root.replaceChildren();
  const label = node("p", `${prettyDate(date)} · ${daily.length} תקלות`, "daily-report-count"); root.append(label);
  if (!daily.length) { root.append(node("p", "לא נמצאו תקלות בתאריך שנבחר.")); return; }
  for (const issue of daily) {
    const state = issue.closed?.state || issue.workDraft?.state || issue.manualDetails || {};
    const section = node("article", null, "daily-report-entry");
    section.append(node("h3", `טייסת ${issue.sheet?.squadron || "—"} · מטוס ${issue.sheet?.aircraft || "—"} · תקלה ${issue.sheet?.serial || "—"}`));
    section.append(node("p", issue.sheet?.fault || "ללא תיאור תקלה"));
    const status = issue.status === "closed" ? "סגורה" : issue.status === "pendingReview" ? "ממתינה לסגירה" : "פתוחה";
    section.append(node("p", `מצב: ${status} · זמן פתיחה: ${issue.createdAt ? new Date(issue.createdAt).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" }) : "—"}`));
    section.append(node("p", materialLines(state.removed, "הסרות")), node("p", materialLines(state.installed, "הרכבות")));
    section.append(node("p", materialLines(state.taken, "קשיחים שנצרכו / נלקחו במהלך העבודה")));
    if (issue.intake?.taken?.length) section.append(node("p", materialLines(issue.intake.taken, "קשיחים שנקלטו בתחילת העבודה")));
    section.append(node("div", "הערות:", "daily-report-notes-label"), node("div", "", "daily-report-notes-space"));
    root.append(section);
  }
}

function printDailyReport() {
  const date = $("#daily-report-date").value;
  if (date < $("#daily-report-date").min || date > $("#daily-report-date").max) { $("#daily-report-status").textContent = "אפשר להפיק דוח מהיום ועד שישה ימים לאחור בלבד."; return; }
  const daily = issuesForDate(date);
  if (!daily.length) { $("#daily-report-status").textContent = "אין תקלות לתאריך שבחרת."; return; }
  const popup = window.open("", "_blank");
  if (!popup) { $("#daily-report-status").textContent = "הדפדפן חסם את חלון ההדפסה. אפשר לאפשר חלונות קופצים ולנסות שוב."; return; }
  const entries = daily.map((issue) => {
    const state = issue.closed?.state || issue.workDraft?.state || issue.manualDetails || {};
    const rows = (items) => (items || []).filter((item) => item && Object.values(item).some((value) => String(value ?? "").trim())).map((item) => {
      const name = item.name || item.description || item.component || "פריט";
      const details = [item.serial && `מס׳ ${item.serial}`, (item.quantityOut || item.quantity || item.quantityIn) && `כמות ${item.quantityOut || item.quantity || item.quantityIn}`].filter(Boolean).join(" · ");
      return `<li>${escapeHtml(name)}${details ? ` · ${escapeHtml(details)}` : ""}</li>`;
    }).join("") || "<li>לא תועדו</li>";
    return `<article><h2>טייסת ${escapeHtml(issue.sheet?.squadron || "—")} · מטוס ${escapeHtml(issue.sheet?.aircraft || "—")} · תקלה ${escapeHtml(issue.sheet?.serial || "—")}</h2><p>${escapeHtml(issue.sheet?.fault || "ללא תיאור תקלה")}</p><h3>הסרות</h3><ul>${rows(state.removed)}</ul><h3>הרכבות</h3><ul>${rows(state.installed)}</ul><h3>קשיחים שנצרכו / נלקחו</h3><ul>${rows(state.taken)}</ul>${issue.intake?.taken?.length ? `<h3>קשיחים שנקלטו בתחילת העבודה</h3><ul>${rows(issue.intake.taken)}</ul>` : ""}<div class="notes"><strong>הערות:</strong><div></div><div></div></div></article>`;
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
  if (faults) issues = faults;
  if (loads) keyLoads = loads;
  renderMagatPages();
}

function renderMagatPages() { renderPermitTracking(); renderDailyPreview(); }
