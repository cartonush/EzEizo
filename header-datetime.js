const TIME_ZONE = "Asia/Jerusalem";

export function startHeaderDateTime(root = document) {
  const weekdayTime = root.querySelector("#header-weekday-time");
  const gregorianDate = root.querySelector("#header-gregorian-date");
  const hebrewDate = root.querySelector("#header-hebrew-date");
  if (!weekdayTime || !gregorianDate || !hebrewDate) return;

  const weekdayFormatter = new Intl.DateTimeFormat("he-IL", { weekday: "long", timeZone: TIME_ZONE });
  const timeFormatter = new Intl.DateTimeFormat("he-IL", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: TIME_ZONE });
  const gregorianFormatter = new Intl.DateTimeFormat("he-IL", { day: "numeric", month: "long", year: "numeric", timeZone: TIME_ZONE });
  const hebrewFormatter = new Intl.DateTimeFormat("he-IL-u-ca-hebrew", { day: "numeric", month: "long", year: "numeric", timeZone: TIME_ZONE });
  const update = () => {
    const now = new Date();
    weekdayTime.textContent = `${weekdayFormatter.format(now)} · ${timeFormatter.format(now)}`;
    gregorianDate.textContent = gregorianFormatter.format(now);
    hebrewDate.textContent = hebrewFormatter.format(now);
  };

  update();
  setInterval(update, 30_000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) update(); });
}
