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
const nameSort = (a, b) => String(a.name || "").localeCompare(String(b.name || ""), "he");
export const permanentService = (value) => /קבע/.test(value || "");

const ATTENDANCE_FILTERS = [
  ["נוכחות", "attendanceStatus", ATTENDANCE_STATUSES.map(([name]) => name)],
  ["שלב עבודה", "workStage", ["1", "7", "9", "11"]],
  ["הסמכת מג״ת", "magatCertified", [["מוסמך", "true"], ["ללא הסמכה", "false"]]],
  ["מחלקה", "department", DEPARTMENTS],
  ["סוג שירות", "serviceType", SERVICE_TYPES],
  ["דרגה", "rank", [...new Set([...REGULAR_RANKS, ...PERMANENT_RANKS])]],
  ["רישיון", "license", LICENSES]
];
let attendanceFilters = {};
let latestAttendanceAccounts = [];
let onAttendanceStatusChange = () => {};

function filteredPeople(accounts) {
  return (Array.isArray(accounts) ? accounts : []).filter((person) => {
    if (!person || person.deleted || person.active === false) return false;
    const parts = String(person.name || "").trim().split(/\s+/);
    const values = {
      attendanceStatus: person.attendanceStatus || "נוכח",
      workStage: String(person.workStage || ""),
      magatCertified: String(person.magatCertified === true),
      department: person.department || "",
      serviceType: person.serviceType || "",
      rank: person.rank || "",
      license: person.license || "אין"
    };
    const textMatches = (key, value) => {
      const search = (attendanceFilters[key] || "").trim().toLocaleLowerCase("he");
      return !search || String(value || "").toLocaleLowerCase("he").includes(search);
    };
    return textMatches("firstName", person.firstName || parts[0])
      && textMatches("lastName", person.lastName || parts.slice(1).join(" "))
      && textMatches("personalNumber", person.personalNumber)
      && ATTENDANCE_FILTERS.every(([, key]) => !attendanceFilters[key]?.size || attendanceFilters[key].has(values[key]));
  });
}

let openFilterKey = "";
let openFilterGroup = "";
const TEXT_FILTERS = [["שם", "firstName"], ["שם משפחה", "lastName"], ["מספר אישי", "personalNumber"]];
function placeAttendanceFilter(menu, button) {
  const anchor = button.getBoundingClientRect();
  const width = Math.min(280, window.innerWidth - 24);
  menu.style.width = `${width}px`;
  menu.style.maxHeight = `${Math.min(520, window.innerHeight - 24)}px`;
  menu.style.left = `${Math.max(12, Math.min(window.innerWidth - width - 12, anchor.right - width))}px`;
  menu.style.top = `${Math.max(12, Math.min(window.innerHeight - Math.min(menu.offsetHeight, window.innerHeight - 24) - 12, anchor.bottom + 6))}px`;
}
function makeColumnHeader(title, key, accounts, groupTitle) {
  const th = document.createElement("th");
  if (!key) { th.textContent = title; return th; }
  th.className = "attendance-filter-heading";
  const button = document.createElement("button"); button.type = "button"; button.className = "attendance-filter-toggle";
  button.textContent = `${title} ▾`; button.setAttribute("aria-expanded", String(openFilterGroup === groupTitle && openFilterKey === key));
  button.addEventListener("click", () => {
    if (openFilterGroup === groupTitle && openFilterKey === key) closeAttendanceFilter();
    else { openFilterKey = key; openFilterGroup = groupTitle; renderAttendance(latestAttendanceAccounts, onAttendanceStatusChange); }
  });
  th.append(button);
  if (openFilterGroup !== groupTitle || openFilterKey !== key) return th;
  const menu = document.createElement("div"); menu.className = "attendance-column-filter";
  const textFilter = TEXT_FILTERS.find(([, filterKey]) => filterKey === key);
  if (textFilter) {
    const input = document.createElement("input"); input.type = "search"; input.placeholder = `חיפוש ${title}`; input.value = attendanceFilters[key] || "";
    input.addEventListener("input", () => { attendanceFilters[key] = input.value; const cursor = input.selectionStart; renderAttendance(latestAttendanceAccounts, onAttendanceStatusChange); const next = document.querySelector(`.attendance-column-filter input`); next?.focus(); next?.setSelectionRange(cursor, cursor); });
    menu.append(input);
  } else {
    const [, , predefined] = ATTENDANCE_FILTERS.find(([, filterKey]) => filterKey === key);
    if (key === "workStage") {
      const certificationTitle = document.createElement("strong"); certificationTitle.className = "attendance-filter-subtitle"; certificationTitle.textContent = "הסמכת מג״ת"; menu.append(certificationTitle);
      for (const [label, value] of [["מוסמך", "true"], ["ללא הסמכה", "false"]]) {
        const choice = document.createElement("label"), checkbox = document.createElement("input"); checkbox.type = "checkbox"; checkbox.checked = Boolean(attendanceFilters.magatCertified?.has(value));
        checkbox.addEventListener("change", () => { const selected = attendanceFilters.magatCertified || new Set(); checkbox.checked ? selected.add(value) : selected.delete(value); attendanceFilters.magatCertified = selected; renderAttendance(latestAttendanceAccounts, onAttendanceStatusChange); });
        choice.append(checkbox, document.createTextNode(label)); menu.append(choice);
      }
      const stageTitle = document.createElement("strong"); stageTitle.className = "attendance-filter-subtitle"; stageTitle.textContent = "שלב עבודה"; menu.append(stageTitle);
    }
    const values = predefined.map((value) => Array.isArray(value) ? value : [value, value]);
    const personValue = (person) => key === "attendanceStatus" ? person.attendanceStatus || "נוכח" : key === "workStage" ? String(person.workStage || "") : key === "magatCertified" ? String(person.magatCertified === true) : key === "license" ? person.license || "אין" : person[key] || "";
    for (const person of accounts) { const value = personValue(person); if (value && !values.some(([, optionValue]) => optionValue === value)) values.push([value, value]); }
    if (["workStage", "department", "serviceType", "rank"].includes(key)) values.push(["לא הוגדר", ""]);
    for (const [label, value] of values) {
      const choice = document.createElement("label"), checkbox = document.createElement("input"); checkbox.type = "checkbox"; checkbox.checked = Boolean(attendanceFilters[key]?.has(value));
      checkbox.addEventListener("change", () => { const selected = attendanceFilters[key] || new Set(); checkbox.checked ? selected.add(value) : selected.delete(value); attendanceFilters[key] = selected; renderAttendance(latestAttendanceAccounts, onAttendanceStatusChange); });
      choice.append(checkbox, document.createTextNode(label)); menu.append(choice);
    }
  }
  const clear = document.createElement("button"); clear.type = "button"; clear.className = "attendance-filter-clear"; clear.textContent = "נקה סינון בעמודה";
  clear.addEventListener("click", () => { delete attendanceFilters[key]; if (key === "workStage") delete attendanceFilters.magatCertified; renderAttendance(latestAttendanceAccounts, onAttendanceStatusChange); });
  menu.append(clear); document.body.append(menu); requestAnimationFrame(() => { if (menu.isConnected && button.isConnected) placeAttendanceFilter(menu, button); }); return th;
}

export function attendanceGroups(accounts) {
  const people = (Array.isArray(accounts) ? accounts : []).filter((person) => person && !person.deleted && person.active !== false);
  const mandatory = people.filter((person) => /חובה/.test(person.serviceType || ""));
  const remaining = mandatory.filter((person) => String(person.workStage || "").trim() !== "11");
  const groups = [
    { title: "כפלים · חובה · שלב 11", people: mandatory.filter((person) => String(person.workStage || "").trim() === "11").sort(nameSort), style: "trainees" },
    ...DEPARTMENTS.map((department) => ({
      title: `מחלקת ${department}`,
      people: remaining.filter((person) => String(person.department || "").trim() === department).sort(nameSort),
      style: "regular"
    })),
    { title: "חובה · מחלקות נוספות", people: remaining.filter((person) => !DEPARTMENTS.includes(String(person.department || "").trim())).sort(nameSort), style: "regular" },
    { title: "קבע", people: people.filter((person) => permanentService(person.serviceType)).sort((a, b) => rankIndex(a.rank) - rankIndex(b.rank) || nameSort(a, b)), style: "permanent" },
    { title: "ללא סוג שירות", people: people.filter((person) => !/חובה|קבע/.test(person.serviceType || "")).sort(nameSort), style: "regular" }
  ];
  return groups.filter((group) => group.people.length);
}

export function renderAttendance(accounts, onStatusChange = () => {}) {
  latestAttendanceAccounts = accounts;
  onAttendanceStatusChange = onStatusChange;
  document.querySelectorAll(".attendance-column-filter").forEach((menu) => menu.remove());
  const root = document.querySelector("#attendance-groups");
  const clearAll = document.querySelector("#attendance-clear-filters");
  if (clearAll) clearAll.onclick = () => { attendanceFilters = {}; openFilterKey = ""; renderAttendance(latestAttendanceAccounts, onAttendanceStatusChange); };
  const previousScroll = new Map([...root.querySelectorAll(".attendance-group")].map(section => [section.dataset.groupTitle, section.querySelector(".table-wrap")?.scrollLeft || 0]));
  root.replaceChildren();
  const groups = attendanceGroups(filteredPeople(accounts));
  if (openFilterKey && !groups.some(group => group.title === openFilterGroup)) openFilterGroup = groups[0]?.title || "";
  if (!groups.length) {
    root.append(document.createTextNode("אין טכנאים שתואמים לסינון. "));
    const reset = document.createElement("button"); reset.type = "button"; reset.className = "attendance-filter-clear attendance-no-results-clear"; reset.textContent = "נקה את כל הסינונים";
    reset.addEventListener("click", () => { attendanceFilters = {}; openFilterKey = ""; renderAttendance(latestAttendanceAccounts, onAttendanceStatusChange); }); root.append(reset); return;
  }
  for (const group of groups) {
    const section = document.createElement("section"); section.className = "attendance-group"; section.dataset.groupTitle = group.title;
    const heading = document.createElement("h3"); heading.textContent = `${group.title} · ${group.people.length}`;
    const wrap = document.createElement("div"); wrap.className = "table-wrap";
    const table = document.createElement("table"); table.className = "attendance-table";
    const thead = document.createElement("thead");
    const head = document.createElement("tr");
    const headers = [["שם", "firstName"], ["שם משפחה", "lastName"], ["מספר אישי", "personalNumber"], ["נוכחות", "attendanceStatus"], ["שלב עבודה / הסמכה", "workStage"], ["מחלקה", "department"], ["סוג שירות", "serviceType"], ["דרגה", "rank"], ["רישיון", "license"]];
    headers.forEach(([title, key]) => head.append(makeColumnHeader(title, key, accounts, group.title)));
    thead.append(head);
    const body = document.createElement("tbody");
    for (const person of group.people) {
      const row = document.createElement("tr");
      row.className = !permanentService(person.serviceType) && OFFICERS.has(person.rank) ? "attendance-officer" : `attendance-${group.style}`;
      const status = ATTENDANCE_STATUSES.find(([name]) => name === person.attendanceStatus) || ATTENDANCE_STATUSES[0];
      if (status[1]) { row.classList.add("attendance-status-row"); if (["גימלים", "רס״ר", "מחוץ ליחידה", "הרצאות", "צוות לילה"].includes(status[0])) row.classList.add("attendance-status-dark"); row.style.setProperty("--attendance-status-color", status[1]); }
      const parts = String(person.name || "").trim().split(/\s+/);
      const qualification = [person.workStage ? `שלב ${person.workStage}` : "", person.magatCertified ? "מג״ת" : ""].filter(Boolean).join(" · ");
      const values = [person.firstName || parts[0], person.lastName || parts.slice(1).join(" "), person.personalNumber, null, qualification, person.department, person.serviceType, person.rank, person.license || "אין"];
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
        } else cell.textContent = value || "—";
        row.append(cell);
      });
      body.append(row);
    }
    table.append(thead, body); wrap.append(table); section.append(heading, wrap); root.append(section); wrap.scrollLeft = previousScroll.get(group.title) || 0;
  }
}

export function closeAttendanceFilter() {
  openFilterKey = "";
  openFilterGroup = "";
  document.querySelectorAll(".attendance-column-filter").forEach(menu => menu.remove());
  document.querySelectorAll(".attendance-filter-toggle[aria-expanded='true']").forEach(button => button.setAttribute("aria-expanded", "false"));
}
document.addEventListener("click", (event) => {
  if (!openFilterKey || event.target.closest(".attendance-column-filter, .attendance-filter-toggle, #attendance-clear-filters")) return;
  closeAttendanceFilter();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && openFilterKey) closeAttendanceFilter();
});
if (typeof window !== "undefined") {
  window.addEventListener("hashchange", closeAttendanceFilter);
  window.addEventListener("popstate", closeAttendanceFilter);
  window.addEventListener("resize", closeAttendanceFilter);
  // Re-anchor on scroll, or close if the original column has scrolled out of view.
  document.addEventListener("scroll", event => {
    if (!openFilterKey || event.target?.closest?.(".attendance-column-filter")) return;
    requestAnimationFrame(() => {
      const menu = document.querySelector(".attendance-column-filter");
      const button = document.querySelector(".attendance-filter-toggle[aria-expanded='true']");
      if (!menu || !button) return;
      const rect = button.getBoundingClientRect();
      const wrap = button.closest(".table-wrap")?.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth ||
          (wrap && (rect.right < wrap.left || rect.left > wrap.right))) { closeAttendanceFilter(); return; }
      placeAttendanceFilter(menu, button);
    });
  }, true);
}
