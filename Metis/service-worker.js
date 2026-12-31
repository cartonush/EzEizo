const CACHE_NAME = "ezeizo-metis-v1.9.68-catalog-journal7";
const ASSETS = ["./", "./index.html", "./closed.html", "./printable-fault-form.pdf", "./manifest.webmanifest", "./icon.svg", "./apple-touch-icon.png", "./styles.css?v=1.9.36", "./app.js?v=1.9.36", "./catalog-admin.js?v=1.9.33", "./catalog-data.js?v=1.9.33", "./catalog-view.js?v=1.9.33", "./attendance.js?v=1.9.18", "./duties.js?v=1.9.23", "../edit-lock.js?v=1.9.23", "./management-pages.js?v=1.9.26", "./report-pdf.js?v=1.7.6", "./form-pdf.js?v=1.9.26", "./zip.js?v=1.7.6", "./catalog.js?v=1.9.0", "./assignee-selection.js?v=1.7.6", "../styles.css?v=1.9.31", "../app.js?v=1.9.36", "../mechanic-validation.js?v=1.9.23", "../sheet-data.js?v=1.7.6", "../firebase-sync.js?v=1.9.24", "../signature-canvas.js?v=1.9.31", "../time-now.js?v=1.7.6", "../lifecycle.js?v=1.9.23", "../keys/app.js?v=1.9.33", "../keys/data.js?v=1.9.26", "../keys/styles.css?v=1.9.18"];
ASSETS.push("./fault-taxonomy.js?v=1.8.0", "./work-status.js?v=1.9.23", "./manual.html", "./manual.js?v=1.9.36", "./tool-admin.js?v=1.9.33", "./printable-tools-form.pdf", "../tool-catalog.js?v=1.9.30");
ASSETS.push("../mechanic/tool-intake-popup.js?v=1.9.31");
ASSETS.push("./filled-print.html", "./filled-print-page.js?v=1.9.30", "./filled-print.js?v=1.9.30", "./print-template-1.jpg", "./print-template-2.jpg");
ASSETS.push("../squadron-emblems.js?v=1.9.19", "../assets/emblems/101.png", "../assets/emblems/105.png", "../assets/emblems/109.png", "../assets/emblems/mant.png", "../assets/emblems/avionics-combat.jpeg");
ASSETS.push("../firebase-sync.js?v=1.9.23", "../firebase-sync.js?v=1.9.30");
ASSETS.push("../firebase-sync.js?v=1.9.33", "../firebase-sync.js?v=1.9.36");
ASSETS.push("./app.js?v=1.9.38", "../app.js?v=1.9.38", "../mechanic-validation.js?v=1.9.38", "../keys/app.js?v=1.9.38", "../firebase-sync.js?v=1.9.38", "../mechanic/tool-intake-popup.js?v=1.9.38");
ASSETS.push("./app.js?v=1.9.41", "../keys/app.js?v=1.9.41", "../firebase-sync.js?v=1.9.41");
ASSETS.push("./app.js?v=1.9.42", "../keys/app.js?v=1.9.42");
ASSETS.push("./app.js?v=1.9.43", "./management-pages.js?v=1.9.43", "./styles.css?v=1.9.43", "./search-pickers.js?v=1.9.43", "../keys/app.js?v=1.9.43");
ASSETS.push("./app.js?v=1.9.44", "./work-status.js?v=1.9.44");
ASSETS.push("./app.js?v=1.9.45", "../keys/app.js?v=1.9.45");
ASSETS.push("./app.js?v=1.9.48", "./duties.js?v=1.9.48", "./styles.css?v=1.9.48", "../keys/app.js?v=1.9.47", "../firebase-sync.js?v=1.9.48");
ASSETS.push("./app.js?v=1.9.49", "./attendance.js?v=1.9.49", "./magat-pages.js?v=1.9.49", "./styles.css?v=1.9.49", "../firebase-sync.js?v=1.9.48");
ASSETS.push("./app.js?v=1.9.59", "./attendance.js?v=1.9.59", "./magat-pages.js?v=1.9.59", "./styles.css?v=1.9.59", "../firebase-sync.js?v=1.9.59");
ASSETS.push("../header-datetime.js?v=1.9.60");
ASSETS.push("./app.js?v=1.9.60", "../keys/app.js?v=1.9.48", "../keys/data.js?v=1.9.27");
ASSETS.push("./styles.css?v=1.9.68.1", "./app.js?v=1.9.61", "./styles.css?v=1.9.60", "./management-pages.js?v=1.9.44", "./catalog.js?v=1.9.1", "./aircraft-catalog.js?v=1.0.0", "./aircraft-admin.js?v=1.0.0", "../firebase-sync.js?v=1.9.60", "../app.js?v=1.9.51", "../keys/app.js?v=1.9.49", "../keys/data.js?v=1.9.28");
ASSETS.push("./app.js?v=1.9.63", "./aircraft-catalog.js?v=1.1.0", "./aircraft-admin.js?v=1.1.0", "./magat-pages.js?v=1.9.63", "../app.js?v=1.9.53", "../firebase-sync.js?v=1.9.63", "../keys/app.js?v=1.9.50", "../keys/data.js?v=1.9.29", "../ui-unified.css?v=1.0.0");
ASSETS.push("./app.js?v=1.9.64", "../app.js?v=1.9.55", "../header-datetime.js?v=1.9.64", "../ui-unified.css?v=1.0.1");
ASSETS.push("../ui-unified.css?v=1.0.3");
const ASSET_URLS = new Set(ASSETS.map((path) => new URL(path, self.location.href).href));

ASSETS.push("./attendance.js?v=1.9.68.2", "./app.js?v=1.9.68.2", "../firebase-sync.js?v=1.9.68", "../edit-lock.js?v=1.9.68", "../app.js?v=1.9.68", "../keys/app.js?v=1.9.68", "../ui-unified.css?v=1.0.3", "./app.js?v=1.9.68", "./management-pages.js?v=1.9.68", "./duties.js?v=1.9.68", "./tool-admin.js?v=1.9.68", "./magat-pages.js?v=1.9.68");
ASSETS.push("../draft-storage.js?v=1.0.0");
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)));
  self.skipWaiting();
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("ezeizo-metis-") && key !== CACHE_NAME).map((key) => caches.delete(key)))));
  self.clients.claim();
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin || (!ASSET_URLS.has(url.href) && !url.href.startsWith(self.registration.scope))) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    if (event.request.mode === "navigate") {
      try {
        const response = await fetch(event.request);
        if (response.ok) await cache.put(event.request, response.clone());
        return response;
      } catch { return await cache.match(event.request) || await cache.match("./index.html") || Response.error(); }
    }
    const cached = await cache.match(event.request);
    if (cached) return cached;
    try {
      const response = await fetch(event.request);
      if (response.ok) await cache.put(event.request, response.clone());
      return response;
    } catch { return Response.error(); }
  })());
});


ASSETS.push("./styles.css?v=1.9.68.3", "./app.js?v=1.9.68.3", "./aircraft-admin.js?v=1.1.1");


ASSETS.push("../ui-unified.css?v=1.0.4", "../keys/app.js?v=1.9.68.4", "./app.js?v=1.9.68.4", "./catalog-admin.js?v=1.9.68.4", "./tool-admin.js?v=1.9.68.4");
ASSETS.push("./styles.css?v=1.9.68.7", "./app.js?v=1.9.68.7", "./aircraft-admin.js?v=1.1.3");
