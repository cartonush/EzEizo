const TIME_ZONE = "Asia/Jerusalem";

function hebrewDay(day) {
  const units = ["", "א", "ב", "ג", "ד", "ה", "ו", "ז", "ח", "ט"];
  const tens = ["", "י", "כ", "ל"];
  const letters = day === 15 ? "טו" : day === 16 ? "טז" : `${tens[Math.floor(day / 10)]}${units[day % 10]}`;
  return letters.length === 1 ? `${letters}׳` : `${letters.slice(0, -1)}״${letters.slice(-1)}`;
}

export function startHeaderDateTime(root = document) {
  const weekdayTime = root.querySelector("#header-weekday-time");
  const time = root.querySelector("#header-clock-time");
  const gregorianDate = root.querySelector("#header-gregorian-date");
  const hebrewDate = root.querySelector("#header-hebrew-date");
  if (!weekdayTime || !time || !gregorianDate || !hebrewDate) return;

  const weekdayFormatter = new Intl.DateTimeFormat("he-IL", { weekday: "long", timeZone: TIME_ZONE });
  const timeFormatter = new Intl.DateTimeFormat("he-IL", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: TIME_ZONE });
  const gregorianFormatter = new Intl.DateTimeFormat("he-IL", { day: "numeric", month: "long", year: "numeric", timeZone: TIME_ZONE });
  const hebrewFormatter = new Intl.DateTimeFormat("he-IL-u-ca-hebrew", { day: "numeric", month: "long", timeZone: TIME_ZONE });
  const update = () => {
    const now = new Date();
    weekdayTime.textContent = weekdayFormatter.format(now);
    time.textContent = timeFormatter.format(now);
    gregorianDate.textContent = gregorianFormatter.format(now);
    const parts = hebrewFormatter.formatToParts(now);
    const day = Number(parts.find(part => part.type === "day")?.value);
    const month = parts.find(part => part.type === "month")?.value;
    hebrewDate.textContent = `${hebrewDay(day)} ב${month}`;
  };

  update();
  setInterval(update, 30_000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) update(); });
}
