export const RANK_ORDER = ["רסן", "סרן", "סגן", "סגם", "רנג", "רסב", "רסמ", "רסר", "רסל", "סמר", "סמל", "רבט", "טוראי"];
export const REGULAR_RANKS = ["טוראי", "רבט", "סמל", "סמר"];
export const PERMANENT_RANKS = ["סמר", "סמל", "רסל", "רסר", "רסמ", "רסב", "רנג", "סגם", "סגן", "סרן", "רסן"];
export const LICENSES = ["אין", "אוטומטי", "ידני"];
export const DEPARTMENTS = ["דרג א", "קשר", "ברקת", "תחקור", "חלון לוגיסטי", "הטסה"];
export const WORK_STAGES = ["1", "7", "9", "11"];
export const SERVICE_TYPES = ["חובה", "קבע"];
export const ATTENDANCE_STATUSES = [
  ["נוכח", ""], ["רענון", "#6587cf"], ["גימלים", "#e43228"], ["בדרך", "#e3cf45"],
  ["שמירות", "#d4a782"], ["הפניה", "#d6aa30"], ["אבט״ש", "#9aacc5"],
  ["ליווי קבלנים", "#d58c88"], ["רס״ר", "#a95835"], ["יוצא", "#33c8d7"],
  ["בח״א 10", "#d1d8ad"], ["נהג מנהלות", "#a7c88c"], ["מחוץ ליחידה", "#168ed2"],
  ["הרצאות", "#079a40"], ["צוות לילה", "#56368e"]
];
const OFFICERS = new Set(["סגם", "סגן", "סרן", "רסן"]);
const rankIndex = (rank) => { const index = RANK_ORDER.indexOf(rank); return index < 0 ? RANK_ORDER.length : index; };
const nameSort = (a, b) => (a.name || "").localeCompare(b.name || "", "he");
export const permanentService = (value) => /קבע/.test(value || "");

const ATTENDANCE_FILTERS = [
  ["נוכחות", "attendanceStatus", ATTENDANCE_STATUSES.map(([name]) => name)],
  ["שלב עבודה", "workStage", ["1", "7", "9", "11"]],
  ["הסמכת מג״ת", "magatCertified", [["מוסמך", "true"], ["ללא הסמכה", "false"]]],
  ["מחלקה", "department", DEPARTMENTS],
  ["סוג שירות", "serviceType", SERVICE_TYPES],
  ["דרגה", "rank", [...new Set([...REGULAR_RANKS, ...PERMANENT_RANKS])]],
  ["רישיון", "license", LICENSES],
  ["תאריך מטווחים אחרון", "lastRangeDate", []],
  ["מלווה גרירה", "towEscort", ["כן", "לא"]],
  ["טרקטור", "tractor", ["כן", "לא"]],
  ["יא״א אחרון", "lastYaaDate", []]
];
let attendanceFilters = {};
let latestAttendanceAccounts = [];
let onAttendanceStatusChange = () => {};

function filteredPeople(accounts) {
  const search = (attendanceFilters.search || "").trim().toLocaleLowerCase("he");
  return accounts.filter((person) => {
    if (person.deleted || person.active === false) return false;
    const parts = (person.name || "").trim().split(/\s+/);
    const values = {
      attendanceStatus: person.attendanceStatus || "נוכח",
      workStage: String(person.workStage || ""),
      magatCertified: String(person.magatCertified === true),
      department: person.department || "",
      serviceType: person.serviceType || "",
      rank: person.rank || "",
      license: person.license || "אין",
      lastRangeDate: person.lastRangeDate || "",
      towEscort: person.towEscort || "",
      tractor: person.tractor || "",
      lastYaaDate: person.lastYaaDate || ""
    };
    return (!search || `${person.firstName || parts[0] || ""} ${person.lastName || parts.slice(1).join(" ")} ${person.personalNumber || ""}`.toLocaleLowerCase("he").includes(search))
      && ATTENDANCE_FILTERS.every(([, key]) => !attendanceFilters[key]?.size || attendanceFilters[key].has(values[key]));
  });
}

function renderAttendanceFilters(accounts) {
  const root = document.querySelector("#attendance-filters");
  if (!root) return;
  root.replaceChildren();
  const details = document.createElement("details"); details.className = "attendance-filter-panel"; details.open = true;
  const summary = document.createElement("summary"); summary.textContent = "סינון נוכחות לפי כמה ערכים במקביל"; details.append(summary);
  const search = document.createElement("label"); search.className = "input-field"; search.textContent = "חיפוש לפי שם או מספר אישי";
  const input = document.createElement("input"); input.type = "search"; input.placeholder = "הקלד שם או מספר אישי"; input.value = attendanceFilters.search || "";
  input.addEventListener("input", () => {
    attendanceFilters.search = input.value;
    const cursor = input.selectionStart;
    renderAttendance(latestAttendanceAccounts, onAttendanceStatusChange);
    const replacement = root.querySelector('input[type="search"]'); replacement?.focus(); replacement?.setSelectionRange(cursor, cursor);
  });
  search.append(input); details.append(search);
  const grid = document.createElement("div"); grid.className = "attendance-filter-grid";
  for (const [label, key, predefined] of ATTENDANCE_FILTERS) {
    const field = document.createElement("fieldset"), legend = document.createElement("legend"); legend.textContent = label; field.append(legend);
    const values = predefined.map((value) => Array.isArray(value) ? value : [value, value]);
    const personValue = (person) => key === "attendanceStatus" ? person.attendanceStatus || "נוכח" : key === "workStage" ? String(person.workStage || "") : key === "magatCertified" ? String(person.magatCertified === true) : key === "license" ? person.license || "אין" : person[key] || "";
    for (const person of accounts) {
      const value = personValue(person);
      if (value && !values.some(([, optionValue]) => optionValue === value)) values.push([key.endsWith("Date") ? new Date(`${value}T12:00:00`).toLocaleDateString("he-IL") : value, value]);
    }
    if (["workStage", "department", "serviceType", "rank", "lastRangeDate", "lastYaaDate", "towEscort", "tractor"].includes(key)) values.push(["לא הוגדר", ""]);
    for (const [text, value] of values) {
      const choice = document.createElement("label"), checkbox = document.createElement("input"); checkbox.type = "checkbox"; checkbox.value = value; checkbox.checked = Boolean(attendanceFilters[key]?.has(value));
      checkbox.addEventListener("change", () => {
        const selected = attendanceFilters[key] || new Set();
        checkbox.checked ? selected.add(value) : selected.delete(value);
        attendanceFilters[key] = selected;
        renderAttendance(latestAttendanceAccounts, onAttendanceStatusChange);
      });
      choice.append(checkbox, document.createTextNode(text)); field.append(choice);
    }
    grid.append(field);
  }
  const actions = document.createElement("div"); actions.className = "attendance-filter-actions";
  const reset = document.createElement("button"); reset.type = "button"; reset.className = "secondary-button"; reset.textContent = "נקה סינון";
  reset.addEventListener("click", () => { attendanceFilters = {}; renderAttendance(latestAttendanceAccounts, onAttendanceStatusChange); });
  const count = document.createElement("span"); count.className = "section-note"; count.textContent = `מוצגים ${filteredPeople(accounts).length} מתוך ${accounts.filter((person) => !person.deleted && person.active !== false).length} משתמשים`;
  actions.append(reset, count); details.append(grid, actions); root.append(details);
}

export function attendanceGroups(accounts) {
  const people = accounts.filter((person) => !person.deleted && person.active !== false);
  const mandatory = people.filter((person) => /חובה/.test(person.serviceType || ""));
  const remaining = mandatory.filter((person) => String(person.workStage || "").trim() !== "11");
  const groups = [
    { title: "כפלים · חובה · שלב 11", people: mandatory.filter((person) => String(person.workStage || "").trim() === "11").sort(nameSort), style: "trainees" },
    ...DEPARTMENTS.map((department) => ({
      title: `מחלקת ${department}`,
      people: remaining.filter((person) => (person.department || "").trim() === department).sort(nameSort),
      style: "regular"
    })),
    { title: "חובה · מחלקות נוספות", people: remaining.filter((person) => !DEPARTMENTS.includes((person.department || "").trim())).sort(nameSort), style: "regular" },
    { title: "קבע", people: people.filter((person) => permanentService(person.serviceType)).sort((a, b) => rankIndex(a.rank) - rankIndex(b.rank) || nameSort(a, b)), style: "permanent" },
    { title: "ללא סוג שירות", people: people.filter((person) => !/חובה|קבע/.test(person.serviceType || "")).sort(nameSort), style: "regular" }
  ];
  return groups.filter((group) => group.people.length);
}

export function renderAttendance(accounts, onStatusChange = () => {}) {
  latestAttendanceAccounts = accounts;
  onAttendanceStatusChange = onStatusChange;
  renderAttendanceFilters(accounts);
  const root = document.querySelector("#attendance-groups");
  root.replaceChildren();
  const groups = attendanceGroups(filteredPeople(accounts));
  if (!groups.length) { root.textContent = "אין טכנאים פעילים להצגה."; return; }
  for (const group of groups) {
    const section = document.createElement("section"); section.className = "attendance-group";
    const heading = document.createElement("h3"); heading.textContent = `${group.title} · ${group.people.length}`;
    const wrap = document.createElement("div"); wrap.className = "table-wrap";
    const table = document.createElement("table"); table.className = "attendance-table";
    const thead = document.createElement("thead");
    const head = document.createElement("tr");
    for (const title of ["שם", "שם משפחה", "מספר אישי", "נוכחות", "שלב עבודה / הסמכה", "מחלקה", "סוג שירות", "דרגה", "רישיון", "תאריך מטווחים אחרון", "מלווה גרירה", "טרקטור", "יא״א אחרון"]) {
      const th = document.createElement("th"); th.textContent = title; head.append(th);
    }
    thead.append(head);
    const body = document.createElement("tbody");
    for (const person of group.people) {
      const row = document.createElement("tr");
      row.className = !permanentService(person.serviceType) && OFFICERS.has(person.rank) ? "attendance-officer" : `attendance-${group.style}`;
      const status = ATTENDANCE_STATUSES.find(([name]) => name === person.attendanceStatus) || ATTENDANCE_STATUSES[0];
      if (status[1]) { row.classList.add("attendance-status-row"); if (["גימלים", "רס״ר", "מחוץ ליחידה", "הרצאות", "צוות לילה"].includes(status[0])) row.classList.add("attendance-status-dark"); row.style.setProperty("--attendance-status-color", status[1]); }
      const parts = (person.name || "").trim().split(/\s+/);
      const qualification = [person.workStage ? `שלב ${person.workStage}` : "", person.magatCertified ? "מג״ת" : ""].filter(Boolean).join(" · ");
      const values = [person.firstName || parts[0], person.lastName || parts.slice(1).join(" "), person.personalNumber, null, qualification, person.department, person.serviceType, person.rank, person.license || "אין", person.lastRangeDate ? new Date(`${person.lastRangeDate}T12:00:00`).toLocaleDateString("he-IL") : "—", person.towEscort || "—", person.tractor || "—", person.lastYaaDate ? new Date(`${person.lastYaaDate}T12:00:00`).toLocaleDateString("he-IL") : "—"];
      values.forEach((value, index) => {
        const cell = document.createElement("td"); cell.dataset.label = head.children[index].textContent;
        if (index === 3) {
          const select = document.createElement("select"); select.setAttribute("aria-label", `נוכחות · ${person.name}`);
          for (const [name] of ATTENDANCE_STATUSES) select.append(new Option(name, name));
          select.value = status[0];
          select.addEventListener("change", async () => {
            select.disabled = true;
            try { await onStatusChange(person.uid, select.value); }
            catch (error) { select.value = status[0]; window.alert(`עדכון הנוכחות נכשל: ${error.message}`); }
            finally { select.disabled = false; }
          });
          cell.append(select);
        } else {
          cell.textContent = value || "—";
          if (index === 9 && person.lastRangeDate) {
            const [year, month, day] = person.lastRangeDate.split("-").map(Number), lastRange = new Date(year, month - 1, day), today = new Date(); today.setHours(0, 0, 0, 0);
            const addMonths = (date, count) => { const shifted = new Date(date), dayOfMonth = shifted.getDate(); shifted.setDate(1); shifted.setMonth(shifted.getMonth() + count); shifted.setDate(Math.min(dayOfMonth, new Date(shifted.getFullYear(), shifted.getMonth() + 1, 0).getDate())); return shifted; };
            if (today >= addMonths(lastRange, 6)) cell.style.background = "#fde1e1";
            else if (today >= addMonths(lastRange, 5)) cell.style.background = "#fff0d4";
          }
        }
        row.append(cell);
      });
      body.append(row);
    }
    table.append(thead, body); wrap.append(table); section.append(heading, wrap); root.append(section);
  }
}
