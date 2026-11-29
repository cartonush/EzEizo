export function resolveAssignees(uids, technicians) {
  const selected = uids.filter(Boolean);
  if (selected.length < 2) return { assignees: [], error: "יש לבחור לפחות שני אנשי צוות פעילים מהרשימות." };
  if (new Set(selected).size !== selected.length) return { assignees: [], error: "כל טכנאי יכול להיבחר פעם אחת בלבד." };
  const assignees = selected.map((uid) => technicians.find((person) => person.uid === uid && person.active !== false && !person.deleted));
  if (assignees.some((person) => !person)) return { assignees: [], error: "יש לבחור אנשי צוות פעילים מתוך הרשימות." };
  return { assignees, error: null };
}
