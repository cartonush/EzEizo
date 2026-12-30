import { SQUADRONS } from "../Metis/catalog.js?v=1.9.1";

export const KEY_SQUADRONS = [];
let catalogAircraft = [];
let unassignedAircraft = [];
export const UNASSIGNED_HISTORY = "__unassigned__";
export function updateAircraftOptions(squadrons, aircraft, unassigned = []) {
  KEY_SQUADRONS.splice(0, KEY_SQUADRONS.length, ...squadrons);
  catalogAircraft = [...aircraft];
  unassignedAircraft = [...unassigned];
}
export const KEY_TASKS = [
  'תדריך בטיחות וניהול סיכונים ע"י מ"ע המחלקה / משלח המשימה (חתימת המשלח)',
  'בדיקת מטוס בטוח לאחזקה טרם התהליך – אין קסטות מוץ, נורים וכפט"ים מורכבים על המטוס',
  'התייצב אצל אחראי / ר"צ מטוס וקבל אישור עבודה',
  'פתח פ"א לביצוע שינוי מפתחות במערכת ארז / שקנאי לפי הצורך',
  'העבר את כלי העבודה לפיקוח תורן כלים ובדוק מטוס בטוח לאחזקה לפני תחילת העבודה',
  'בדוק לניקיון מגופים זרים בסיום העבודה',
  'תעד פעולות אחזקה (ספר / להבה / תפנית / שביט...)',
  'במידת הצורך בהחלפת ציוד, תייג ציוד תקול (בר תיקון מהלהבה)',
  'הודע לאחראי / ר"צ מטוס על גמר האחזקה',
  'הזדכה על כלי העבודה ואסוף את הכלים שהבאת מהגף',
  'החזר ציוד למקומו בגף, העבר ציוד בר תיקון לעמדה',
  'סמן בדף זה ביצוע הטענה בכל המטוסים הרשומים והחזר להטסה בסיום'
];
export const KEY_TABLES = {
  tools: [{ key: "toolNumber", label: "מספר כלי" }, { key: "toolName", label: "שם כלי" }, { key: "notes", label: "הערות", optional: true }],
  taken: [{ key: "description", label: "תיאור קשיח / נצרך" }, { key: "removedFrom", label: "הוסר מרכיב / אזור" }, { key: "quantityIn", label: "כמות בכניסה" }, { key: "quantityOut", label: "כמות ביציאה" }, { key: "notes", label: "הערות", optional: true }],
  rejected: [{ key: "description", label: "תיאור הקשיח" }, { key: "quantity", label: "כמות" }, { key: "mascha", label: "מסחא" }, { key: "reason", label: "סיבת הפסילה" }]
};
export const aircraftFor = (squadron) => squadron === UNASSIGNED_HISTORY ? unassignedAircraft : SQUADRONS[squadron]?.aircraft || [];
export const allAircraft = () => [...catalogAircraft].sort((a, b) => a.localeCompare(b, "he", { numeric: true }));
export const sheltersFor = (squadron) => SQUADRONS[squadron]?.shelters || [];
export function periodFor(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("תאריך אינו תקין");
  const [year, month, day] = String(date).split("-").map(Number);
  if (!year || !month || !day || new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10) !== date) throw new Error("תאריך אינו תקין");
  const next = new Date(Date.UTC(year, month, 1));
  return { label: `${String(month).padStart(2, "0")}-${String(next.getUTCMonth() + 1).padStart(2, "0")}/${String(next.getUTCFullYear()).slice(-2)}`, year: String(year), current: `${String(month).padStart(2, "0")}/${String(year).slice(-2)}`, next: `${String(next.getUTCMonth() + 1).padStart(2, "0")}/${String(next.getUTCFullYear()).slice(-2)}` };
}
export function alreadyLoadedForPeriod(history, squadron, aircraft, date) {
  let period; try { period = periodFor(date).label; } catch { return false; }
  const previous = [history.get(String(aircraft))];
  return previous.flatMap((item) => [item?.blue, item?.shach]).some((entry) => {
    if (!entry) return false;
    if (entry.period === period) return true;
    try { return periodFor(entry.date).label === period; } catch { return false; }
  });
}
export function compactRows(rows, columns) {
  return (Array.isArray(rows) ? rows : []).filter((row) => columns.some(({ key }) => String(row?.[key] ?? "").trim())).map((row) => Object.fromEntries(columns.map(({ key }) => [key, row[key] ?? ""])));
}

// Derive each key's last completed loading independently from closed forms.
// A form that contains only one key must never advance the other key's history.
export function keyHistoryByAircraft(loads) {
  const history = new Map();
  for (const load of Array.isArray(loads) ? loads : []) {
    if (!load || load.status !== "closed" || !load.reviewedAt && !load.completedAt || !Array.isArray(load.rows)) continue;
    load.rows.forEach((row, index) => {
      if (!row || !row.aircraft) return;
      const id = String(row.aircraft);
      const entry = history.get(id) || { blue: null, shach: null };
      for (const [type, selected, done] of [
        ["blue", row.blue, load.work?.aircraft?.[index]?.blueDone],
        ["shach", row.shach, load.work?.aircraft?.[index]?.shachDone]
      ]) {
        if (selected && done && (!entry[type] || (load.completedAt || load.reviewedAt) > entry[type].completedAt)) {
          entry[type] = { date: load.date, period: load.period, completedAt: load.completedAt || load.reviewedAt, loadId: load.id };
        }
      }
      history.set(id, entry);
    });
  }
  return history;
}
export function validateRows(rows, columns, label) {
  if (!Array.isArray(rows)) return `טבלת ${label} אינה תקינה.`;
  for (const [index, row] of rows.entries()) for (const column of columns) {
    if (!column.optional && !String(row?.[column.key] ?? "").trim()) return `בטבלת ${label}, בשורה ${index + 1} חסר ${column.label}.`;
  }
  return "";
}
