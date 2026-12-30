import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-app.js";
import { DEFAULT_TOOLS } from "./tool-catalog.js?v=1.9.23";
import { getAuth, onAuthStateChanged, getIdTokenResult, signInWithEmailAndPassword, createUserWithEmailAndPassword, setPersistence, inMemoryPersistence, deleteUser, signOut } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, getDocFromServer, getDocsFromServer, setDoc, updateDoc, onSnapshot, query, where, orderBy, limit, runTransaction, Timestamp, deleteField } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-firestore.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-functions.js";

export function roleRank(profile) {
  if (!profile) return 0;
  return profile.role === "systemAdmin" ? 4 : profile.role === "manager" ? 3 : profile.role === "technician" ? (profile.magatCertified === true ? 2 : 1) : 0;
}
export function mayReview(profile, reviewer, contributors) {
  if (profile?.active === false || profile?.passwordResetRequired === true) return false;
  const rank = roleRank(profile);
  if (rank < 2) return false;
  if (rank === 4) return true;
  return contributors.length > 0 && contributors.every(({ uid, profile: author }) => uid !== reviewer && roleRank(author) > 0 && rank >= roleRank(author));
}
async function requireIndependentReview(transaction, uid, contributorIds) {
  const ids = [...new Set(contributorIds.filter(Boolean))];
  const reviewer = (await transaction.get(doc(db, "roles", uid))).data();
  const contributors = await Promise.all(ids.map(async author => ({ uid: author, profile: (await transaction.get(doc(db, "roles", author))).data() })));
  if (!mayReview(reviewer, uid, contributors)) throw new Error("נדרש בודק אחר בעל הרשאה זהה או גבוהה יותר.");
}

const firebaseConfig = {
  apiKey: "AIzaSyDOFQALbwB8LTkdV3MSLE2BV7y6L0Tj1_g",
  authDomain: "ezeizo.firebaseapp.com",
  projectId: "ezeizo",
  storageBucket: "ezeizo.firebasestorage.app",
  messagingSenderId: "773744111322",
  appId: "1:773744111322:web:978661ed4127c4c91a7fe3"
};
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const counterRef = doc(db, "metadata", "serial");
const keyCounterRef = doc(db, "metadata", "keySerial");
const leaseMillis = 90000;
const technicianDeviceLeaseMillis = 5 * 60 * 1000;
const accountDeviceHeartbeatMillis = 30 * 1000;
const technicianIdleTimeoutMillis = 60 * 60 * 1000;
const deviceIdStorageKey = "ezeizo-device-id";
const technicianSessionMessageKey = "ezeizo-technician-session-message";
const ephemeralDeviceId = crypto.randomUUID();
const editLockRef = (kind, serialOrId) => doc(db, "editLocks", `${kind}_${serialOrId}`);
const technicianDeviceRef = (uid) => doc(db, "loginSessions", uid);

function getDeviceId() {
  try {
    let id = localStorage.getItem(deviceIdStorageKey);
    if (!id) { id = crypto.randomUUID(); localStorage.setItem(deviceIdStorageKey, id); }
    return id;
  } catch { return ephemeralDeviceId; }
}

async function claimTechnicianDevice(uid, deviceId = getDeviceId(), { takeover = false } = {}) {
  const ref = technicianDeviceRef(uid);
  return runTransaction(db, async (transaction) => {
    const current = await transaction.get(ref);
    const now = Date.now();
    const displacedActiveDevice = current.exists() && current.data().deviceId !== deviceId && current.data().expiresAt?.toMillis() > now;
    if (displacedActiveDevice && !takeover) {
      const error = new Error("החשבון כבר מחובר ממכשיר אחר. התנתק שם, או המתן עד שהחיבור יפוג, ואז נסה שוב.");
      error.code = "auth/device-already-active";
      throw error;
    }
    transaction.set(ref, {
      deviceId,
      expiresAt: Timestamp.fromMillis(now + technicianDeviceLeaseMillis),
      updatedAt: Timestamp.fromMillis(now)
    });
    return displacedActiveDevice;
  });
}

function showTechnicianSessionNotice(message) {
  const notice = document.createElement("div");
  notice.className = "session-takeover-notice";
  notice.setAttribute("role", "status");
  notice.setAttribute("aria-live", "polite");
  notice.dir = "rtl";
  notice.textContent = message;
  Object.assign(notice.style, { position: "fixed", zIndex: "1000", top: "16px", left: "50%", transform: "translateX(-50%)", width: "min(560px, calc(100vw - 32px))", padding: "13px 18px", border: "1px solid #a5d5c0", borderRadius: "12px", background: "#edf9f2", color: "#15563d", boxShadow: "0 8px 28px #173b5d38", textAlign: "center", fontWeight: "700" });
  document.body.append(notice);
  setTimeout(() => notice.remove(), 9000);
}

async function releaseTechnicianDevice(uid, deviceId = getDeviceId()) {
  const ref = technicianDeviceRef(uid);
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(ref);
    if (current.exists() && current.data().deviceId === deviceId) transaction.delete(ref);
  });
}

function technicianLastActivityKey(uid) { return `ezeizo-last-activity:${uid}`; }
function getTechnicianLastActivity(uid) {
  try { return Number(localStorage.getItem(technicianLastActivityKey(uid))) || 0; }
  catch { return 0; }
}
function setTechnicianLastActivity(uid, at) {
  try { localStorage.setItem(technicianLastActivityKey(uid), String(at)); } catch { /* Timer still works in memory. */ }
}
function clearTechnicianLastActivity(uid) {
  try { localStorage.removeItem(technicianLastActivityKey(uid)); } catch { /* Storage may be unavailable. */ }
}

// A short renewable lease survives a crashed tab without blocking the form forever.
export function watchEditLock(kind, serialOrId, onChange, onError) {
  return onSnapshot(editLockRef(kind, serialOrId), (snapshot) => onChange(snapshot.exists() ? snapshot.data() : null), onError);
}

export async function acquireEditLock(kind, serialOrId, formId, user, session, manager = false) {
  const ref = editLockRef(kind, serialOrId);
  return runTransaction(db, async (transaction) => {
    const [current, form] = await Promise.all([transaction.get(ref), transaction.get(doc(db, kind === "key" ? "keyLoads" : "issues", formId))]);
    if (!form.exists() || form.data().status !== "open") throw new Error("הטופס אינו פתוח לעריכה.");
    if (!manager && (kind === "key" ? !form.data().teamUids.includes(user.uid) : !(form.data().teamUids || [form.data().assigneeUid]).includes(user.uid) || form.data().sheet.serial !== serialOrId)) throw new Error("אינך משויך לטופס הזה.");
    if (manager && kind !== "issue") throw new Error("עריכת מטיס נתמכת כרגע רק בתקלה.");
    const lock = current.data(), now = Date.now();
    if (lock && lock.expiresAt.toMillis() > now && (lock.session !== session || lock.ownerUid !== user.uid || lock.formId !== formId)) return { held: false, ownerName: lock.ownerName, ownerUid: lock.ownerUid, session: lock.session, expiresAt: lock.expiresAt.toMillis() };
    transaction.set(ref, { kind, formId, serial: serialOrId, ownerUid: user.uid, ownerName: user.name || user.email || "טכנאי", session, expiresAt: Timestamp.fromMillis(now + leaseMillis) });
    return { held: true };
  });
}

export async function releaseEditLock(kind, serialOrId, session) {
  const ref = editLockRef(kind, serialOrId);
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(ref);
    if (current.exists() && current.data().session === session) transaction.delete(ref);
  });
}

export async function releaseMyEditLock(kind, serialOrId, formId, uid, expectedSession) {
  const ref = editLockRef(kind, serialOrId);
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(ref);
    if (!current.exists()) return;
    if (current.data().ownerUid !== uid || current.data().formId !== formId || (expectedSession && current.data().session !== expectedSession)) throw new Error("הנעילה כבר שייכת לעורך אחר.");
    transaction.delete(ref);
  });
}

export async function refreshManagerIssues() {
  const snapshot = await getDocsFromServer(collection(db, "issues"));
  return snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data(), sheet: restoredSheet(entry.data().sheet) }));
}

async function requireEditLock(transaction, kind, serialOrId, session, uid, formId = serialOrId) {
  const current = await transaction.get(editLockRef(kind, serialOrId));
  if (!current.exists() || current.data().session !== session || current.data().ownerUid !== uid || current.data().formId !== formId || current.data().expiresAt.toMillis() <= Date.now()) throw new Error("נעילת העריכה אבדה. פתח את הטופס מחדש ונסה שוב.");
}

// Firestore cannot store an array inside another array. Keep the UI's [label, value]
// pairs and store each group as a map of scalar values instead.
function storedSheet(sheet) {
  return {
    ...sheet,
    constants: Object.fromEntries(Object.entries(sheet.constants || {}).map(([group, entries]) => [group, Object.fromEntries(entries)]))
  };
}

function restoredSheet(sheet) {
  if (!sheet) return sheet;
  return {
    ...sheet,
    constants: Object.fromEntries(Object.entries(sheet.constants || {}).map(([group, entries]) => [group, Array.isArray(entries) ? entries : Object.entries(entries)]))
  };
}

export function gate(role) {
  const main = document.querySelector("main");
  if (!document.querySelector("#server-connection-warning")) {
    const warning = document.createElement("div");
    warning.id = "server-connection-warning";
    warning.className = "server-connection-warning";
    warning.setAttribute("role", "alert");
    warning.textContent = "אבדה התקשורת עם השרת. נסה להפעיל מחדש את האפליקציה או את המכשיר.";
    warning.hidden = navigator.onLine;
    document.body.prepend(warning);
    window.addEventListener("offline", () => { warning.hidden = false; });
    window.addEventListener("online", () => { warning.hidden = true; });
    document.addEventListener("ezeizo:connection-lost", () => { warning.hidden = false; });
  }
  main.hidden = true;
  const panel = document.createElement("section");
  panel.className = "card auth-card";
  panel.hidden = true;
  panel.innerHTML = '<h2>כניסה למערכת</h2><p>התחבר לחשבון שלך.</p><form><label class="input-field">דואר אלקטרוני<input type="email" required autocomplete="username"></label><label class="input-field">סיסמה<input type="password" required autocomplete="current-password"></label><button class="primary-button" type="submit">התחבר</button></form><p class="copy-status" role="status" aria-live="polite">בודק התחברות…</p>';
  main.before(panel);
  const status = panel.querySelector('[role="status"]');
  const help = document.createElement("div");
  help.className = "auth-help";
  help.hidden = true;
  panel.append(help);
  function showSetup(user, reason) {
    document.querySelector("#app-skeleton")?.remove();
    status.textContent = reason;
    status.dataset.state = "error";
    help.replaceChildren();
    if (reason === "המשתמש אינו מורשה גישה.") { help.hidden = true; return; }
    if (role === "manager" && reason !== "המשתמש אינו מורשה גישה.") {
      const instructions = document.createElement("p");
      instructions.textContent = "ההזדהות ב־Firebase הצליחה. ודא שקיים מסמך הרשאת מטיס פעיל ב־Firestore עבור ה־UID הזה, פרסם את הכללים המעודכנים ולחץ ״בדוק שוב״. ה־UID שלך:";
      const uid = document.createElement("code"); uid.textContent = user.uid;
      const copy = document.createElement("button"); copy.type = "button"; copy.className = "secondary-button"; copy.textContent = "העתק UID";
      copy.addEventListener("click", async () => { await navigator.clipboard.writeText(user.uid); copy.textContent = "הועתק"; });
      const rules = document.createElement("a"); rules.href = "https://github.com/cartonush/EzEizo/blob/main/firestore.rules"; rules.target = "_blank"; rules.rel = "noopener"; rules.textContent = "הכללים להדבקה";
      const consoleLink = document.createElement("a"); consoleLink.href = "https://console.firebase.google.com/project/ezeizo/firestore/rules"; consoleLink.target = "_blank"; consoleLink.rel = "noopener"; consoleLink.textContent = "פתח את Rules ב־Firebase";
      help.append(instructions, uid, copy, rules, document.createTextNode(" · "), consoleLink);
    }
    const retry = document.createElement("button"); retry.type = "button"; retry.className = "primary-button"; retry.textContent = "בדוק שוב";
    retry.addEventListener("click", () => location.reload());
    help.append(retry);
    help.hidden = false;
  }
  function requireNewPassword(user) {
    document.querySelector("#app-skeleton")?.remove();
    panel.hidden = false; help.hidden = true;
    const loginForm = panel.querySelector("form"); loginForm.hidden = true;
    panel.querySelector("h2").textContent = "בחירת סיסמה חדשה";
    status.textContent = "נכנסת עם סיסמה זמנית. בחר סיסמה חדשה בת 8 ספרות.";
    delete status.dataset.state;
    let form = panel.querySelector("#password-change-form");
    if (!form) {
      form = document.createElement("form"); form.id = "password-change-form";
      form.innerHTML = '<label class="input-field">סיסמה חדשה<input name="password" type="password" inputmode="numeric" pattern="[0-9]{8}" minlength="8" maxlength="8" required autocomplete="new-password"></label><label class="input-field">אימות סיסמה<input name="confirm" type="password" inputmode="numeric" pattern="[0-9]{8}" minlength="8" maxlength="8" required autocomplete="new-password"></label><button class="primary-button" type="submit">שמור סיסמה חדשה</button><button class="secondary-button" type="button" id="password-change-logout">החלף משתמש</button>';
      form.querySelector("#password-change-logout").addEventListener("click", () => signOut(auth));
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const password = form.elements.password.value;
        if (!/^[0-9]{8}$/.test(password) || password !== form.elements.confirm.value) { status.textContent = "הסיסמאות צריכות להיות זהות ולהכיל בדיוק 8 ספרות."; status.dataset.state = "error"; return; }
        form.querySelector("button").disabled = true;
        try { await completeTemporaryPassword(password); status.textContent = "הסיסמה הוחלפה. טוען את המערכת…"; location.reload(); }
        catch (error) { status.textContent = `לא ניתן לשנות סיסמה: ${error.message}`; status.dataset.state = "error"; form.querySelector("button").disabled = false; }
      });
      panel.append(form);
    }
  }
  panel.querySelector("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    help.hidden = true;
    status.textContent = "מתחבר…";
    delete status.dataset.state;
    try {
      await signInWithEmailAndPassword(auth, panel.querySelector('[type="email"]').value.trim(), panel.querySelector('[type="password"]').value);
      if (status.textContent === "מתחבר…") status.textContent = "ההזדהות הצליחה. בודק הרשאות Firestore…";
    } catch (error) {
      status.textContent = error.code === "auth/invalid-credential" ? "הפרטים אינם נכונים." : `ההתחברות נכשלה: ${error.code || error.message}`;
      status.dataset.state = "error";
    }
  });
  return new Promise((resolve) => {
    let active = false;
    let resetSessionPending = false;
    let sessionEndMessage = "";
    let sessionStartMessage = "";
    let technicianHeartbeat;
    let technicianIdleTimer;
    let technicianSessionUnsubscribe;
    let activityWriteAt = 0;
    let technicianSessionEnding = false;
    let trackedTechnicianUid = "";
    let lastTechnicianActivityAt = 0;
    const trackedDeviceId = getDeviceId();
    const activityStorageListener = (event) => {
      if (event.key === technicianLastActivityKey(trackedTechnicianUid)) {
        lastTechnicianActivityAt = Math.max(lastTechnicianActivityAt, Number(event.newValue) || 0);
        scheduleTechnicianIdleLogout();
      }
    };
    const scheduleTechnicianIdleLogout = () => {
      if (!trackedTechnicianUid || technicianSessionEnding) return;
      clearTimeout(technicianIdleTimer);
      const lastActivity = Math.max(lastTechnicianActivityAt, getTechnicianLastActivity(trackedTechnicianUid));
      const remaining = technicianIdleTimeoutMillis - (Date.now() - lastActivity);
      if (remaining <= 0) {
        sessionEndMessage = "נותקת לאחר שעה ללא פעילות. התחבר מחדש כדי להמשיך.";
        void endTechnicianSession({ release: true });
      } else technicianIdleTimer = setTimeout(() => scheduleTechnicianIdleLogout(), remaining);
    };
    const noteTechnicianActivity = () => {
      if (!trackedTechnicianUid || technicianSessionEnding) return;
      const now = Date.now();
      lastTechnicianActivityAt = now;
      if (now - activityWriteAt >= 30000) {
        activityWriteAt = now;
        setTechnicianLastActivity(trackedTechnicianUid, now);
      }
      scheduleTechnicianIdleLogout();
    };
    const checkTechnicianActivityOnReturn = () => {
      if (document.visibilityState === "visible") scheduleTechnicianIdleLogout();
    };
    const stopAccountSessionWatchers = () => {
      clearInterval(technicianHeartbeat);
      clearTimeout(technicianIdleTimer);
      technicianSessionUnsubscribe?.();
      technicianSessionUnsubscribe = null;
      for (const eventName of ["pointerdown", "keydown", "touchstart", "click", "scroll", "wheel"]) {
        window.removeEventListener(eventName, noteTechnicianActivity);
      }
      window.removeEventListener("storage", activityStorageListener);
      document.removeEventListener("visibilitychange", checkTechnicianActivityOnReturn);
    };
    const endAccountSession = async ({ release = false, signOutUser = true } = {}) => {
      if (technicianSessionEnding) return;
      technicianSessionEnding = true;
      stopAccountSessionWatchers();
      if (sessionEndMessage) {
        try { sessionStorage.setItem(technicianSessionMessageKey, sessionEndMessage); } catch { /* The sign-out still takes effect if session storage is unavailable. */ }
      }
      const uid = trackedTechnicianUid;
      trackedTechnicianUid = "";
      if (release && uid) {
        clearTechnicianLastActivity(uid);
        await releaseTechnicianDevice(uid, trackedDeviceId).catch(() => {});
      }
      if (signOutUser) await signOut(auth).catch(() => {});
    };
    const startAccountSessionWatchers = (user, { enforceIdleTimeout = false } = {}) => {
      trackedTechnicianUid = user.uid;
      technicianSessionEnding = false;
      technicianSessionUnsubscribe = onSnapshot(technicianDeviceRef(user.uid), (snapshot) => {
        if (active && (!snapshot.exists() || snapshot.data().deviceId !== trackedDeviceId)) {
          sessionEndMessage = "החיבור נותק כי החשבון התחבר ממכשיר אחר.";
          void endAccountSession();
        }
      }, () => { /* Keep the existing sign-in while offline; the lease will be checked on reconnect. */ });
      technicianHeartbeat = setInterval(() => {
        void claimTechnicianDevice(user.uid, trackedDeviceId).catch((error) => {
          if (error.code === "auth/device-already-active") {
            sessionEndMessage = "החיבור נותק כי החשבון התחבר ממכשיר אחר.";
            void endAccountSession();
          }
        });
      }, accountDeviceHeartbeatMillis);
      if (!enforceIdleTimeout) return;
      activityWriteAt = Date.now();
      lastTechnicianActivityAt = activityWriteAt;
      setTechnicianLastActivity(user.uid, activityWriteAt);
      for (const eventName of ["pointerdown", "keydown", "touchstart", "click", "scroll", "wheel"]) {
        window.addEventListener(eventName, noteTechnicianActivity, { passive: true });
      }
      window.addEventListener("storage", activityStorageListener);
      document.addEventListener("visibilitychange", checkTechnicianActivityOnReturn);
      scheduleTechnicianIdleLogout();
    };
    onAuthStateChanged(auth, async (user) => {
      if (!user) {
        if (active) { location.reload(); return; }
        document.querySelector("#app-skeleton")?.remove(); panel.hidden = false; help.hidden = true; panel.querySelector("h2").textContent = "כניסה למערכת"; panel.querySelector("form").hidden = false; panel.querySelector("#password-change-form")?.setAttribute("hidden", "");
        let savedSessionMessage = "";
        try { savedSessionMessage = sessionStorage.getItem(technicianSessionMessageKey) || ""; sessionStorage.removeItem(technicianSessionMessageKey); } catch { /* Continue with the regular sign-in message. */ }
        status.textContent = savedSessionMessage || sessionEndMessage || (resetSessionPending ? "הסיסמה אופסה. התחבר עם הסיסמה הזמנית שקיבלת מהמטיס." : "יש להתחבר כדי לראות תקלות."); sessionEndMessage = ""; resetSessionPending = false; delete status.dataset.state; return;
      }
      status.textContent = "ההזדהות הצליחה. בודק הרשאות Firestore…";
      delete status.dataset.state;
      try {
        const roleRef = doc(db, "roles", user.uid);
        const roleDoc = await Promise.race([
          getDoc(roleRef),
          new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 15000))
        ]);
        const allowed = role === "operations" ? roleRank(roleDoc.data()) >= 3 || (roleDoc.data()?.role === "technician" && roleDoc.data()?.magatCertified === true) : role === "technician-faults" ? ["technician", "manager", "systemAdmin"].includes(roleDoc.data()?.role) : role === "manager" ? roleRank(roleDoc.data()) >= 3 : roleDoc.data()?.role === role;
        if (!allowed || roleDoc.data()?.active === false) {
          panel.hidden = false;
          showSetup(user, "המשתמש אינו מורשה גישה.");
          return;
        }
        if (roleDoc.data()?.passwordResetRequired === true) {
          const token = await getIdTokenResult(user);
          if (Math.floor(new Date(token.authTime).getTime() / 1000) < Math.ceil(new Date(roleDoc.data().passwordResetAt).getTime() / 1000)) { resetSessionPending = true; await signOut(auth); return; }
          requireNewPassword(user); return;
        }
        const isTechnicianSession = role === "technician-faults" || roleDoc.data().role === "technician";
        if (isTechnicianSession) {
          const lastActivity = getTechnicianLastActivity(user.uid);
          if (lastActivity && Date.now() - lastActivity >= technicianIdleTimeoutMillis) {
            sessionEndMessage = "נותקת לאחר שעה ללא פעילות. התחבר מחדש כדי להמשיך.";
            await releaseTechnicianDevice(user.uid, trackedDeviceId).catch(() => {});
            clearTechnicianLastActivity(user.uid);
            await signOut(auth);
            return;
          }
        }
        try {
          const displacedActiveDevice = await claimTechnicianDevice(user.uid, trackedDeviceId, { takeover: true });
          if (displacedActiveDevice) sessionStartMessage = "התחברת במכשיר הזה. החיבור במכשיר הקודם נותק.";
        } catch (error) {
          if (error.code === "auth/device-already-active") {
            sessionEndMessage = error.message;
            await signOut(auth);
            return;
          }
          throw error;
        }
        if (active) return;
        active = true;
        startAccountSessionWatchers(user, { enforceIdleTimeout: isTechnicianSession });
        if (sessionStartMessage) { showTechnicianSessionNotice(sessionStartMessage); sessionStartMessage = ""; }
        panel.remove();
        const logout = document.createElement("button");
        logout.type = "button"; logout.className = "secondary-button auth-logout"; logout.textContent = "התנתק";
        logout.addEventListener("click", async () => {
          logout.disabled = true;
          const tasks = [];
          document.dispatchEvent(new CustomEvent("ezeizo:before-logout", { detail: { waitUntil: task => tasks.push(Promise.resolve(task)) } }));
          try {
            await Promise.race([Promise.all(tasks), new Promise((_, reject) => setTimeout(() => reject(new Error("זמן השמירה חלף")), 12000))]);
            await endAccountSession({ release: true });
          } catch {
            logout.disabled = false;
            if (window.confirm("לא ניתן לאשר שמירה בשרת. הטיוטה עשויה להישאר במכשיר בלבד. להתנתק בכל זאת?")) await endAccountSession({ release: true });
          }
        });
        const headerActions = document.querySelector(".header-actions");
        if (headerActions) headerActions.append(logout);
        else document.querySelector(".topbar").append(logout);
        onSnapshot(doc(db, "roles", user.uid), (snapshot) => {
          const stillAllowed = role === "operations" ? roleRank(snapshot.data()) >= 3 || (snapshot.data()?.role === "technician" && snapshot.data()?.magatCertified === true) : role === "technician-faults" ? ["technician", "manager", "systemAdmin"].includes(snapshot.data()?.role) : role === "manager" ? roleRank(snapshot.data()) >= 3 : snapshot.data()?.role === role;
          if (!snapshot.exists() || snapshot.data().active === false || !stillAllowed || snapshot.data().passwordResetRequired === true || roleRank(snapshot.data()) !== roleRank(roleDoc.data())) location.reload();
        }, () => { main.hidden = true; location.reload(); });
        resolve({ uid: user.uid, email: user.email, name: roleDoc.data().name || "", isFullManager: roleRank(roleDoc.data()) >= 3, isSystemAdmin: roleDoc.data().role === "systemAdmin" });
      } catch (error) {
        panel.hidden = false;
        showSetup(user, error.code === "permission-denied" ? "הסיסמה נכונה, אבל כללי Firestore עדיין חוסמים את בדיקת ההרשאה." : error.message === "timeout" ? "ההזדהות הצליחה, אך בדיקת ההרשאה מתעכבת. בדוק חיבור אינטרנט או נסה שוב." : `לא ניתן לבדוק הרשאה: ${error.message}`);
      }
    }, (error) => { document.querySelector("#app-skeleton")?.remove(); panel.hidden = false; status.textContent = `שגיאת התחברות: ${error.message}`; });
  });
}

export function revealApp() {
  document.querySelector("#app-skeleton")?.remove();
  document.querySelector("main").hidden = false;
}

export function watchIssues(onChange, onError, technicianUid = null) {
  const source = collection(db, "issues");
  const mapDocs = (snapshot) => snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data(), sheet: restoredSheet(entry.data().sheet) }));
  if (!technicianUid) return onSnapshot(source, (snapshot) => onChange(mapDocs(snapshot)), onError);
  const snapshots = [null, null];
  const errors = [null, null];
  const merge = () => onChange([...new Map(snapshots.flatMap((items) => items || []).map((item) => [item.id, item])).values()], errors.filter(Boolean).map((error) => error.message).join(" · "));
  const unsubs = [query(source, where("assigneeUid", "==", technicianUid)), query(source, where("teamUids", "array-contains", technicianUid))]
    .map((queryRef, index) => onSnapshot(queryRef, (snapshot) => { snapshots[index] = mapDocs(snapshot); errors[index] = null; merge(); }, (error) => { errors[index] = error; merge(); onError?.(error); }));
  return () => unsubs.forEach((unsubscribe) => unsubscribe());
}

export async function refreshTechnicianTasks(uid) {
  const issues = collection(db, "issues");
  const [assigned, team, keys] = await Promise.all([
    getDocsFromServer(query(issues, where("assigneeUid", "==", uid))),
    getDocsFromServer(query(issues, where("teamUids", "array-contains", uid))),
    getDocsFromServer(query(collection(db, "keyLoads"), where("teamUids", "array-contains", uid)))
  ]);
  const faultItems = [...new Map([...assigned.docs, ...team.docs].map((entry) => [entry.id, { id: entry.id, ...entry.data(), sheet: restoredSheet(entry.data().sheet) }])).values()];
  return { issues: faultItems, keyLoads: keys.docs.map((entry) => ({ id: entry.id, ...entry.data() })) };
}

export function watchAircraftConstants(onChange, onError) {
  return onSnapshot(collection(db, "aircraftConstants"), (snapshot) => {
    onChange(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
  }, onError);
}

const aircraftCatalogRef = doc(db, "aircraftCatalog", "main");
export async function readAircraftCatalog() {
  const snapshot = await getDocFromServer(aircraftCatalogRef);
  return snapshot.exists() ? snapshot.data() : null;
}
export function watchAircraftCatalog(onChange, onError) {
  return onSnapshot(aircraftCatalogRef, (snapshot) => onChange(snapshot.exists() ? snapshot.data() : null), onError);
}
function aircraftCatalogPayload(catalog, managerUid) {
  if (!Array.isArray(catalog?.squadrons) || !Array.isArray(catalog?.shelters) || !Array.isArray(catalog?.aircraft)) throw new Error("נתוני הקטלוג אינם תקינים.");
  if (catalog.squadrons.some((item) => !item.id?.trim() || item.id.length > 40) || new Set(catalog.squadrons.map((item) => item.id.trim().toLocaleLowerCase())).size !== catalog.squadrons.length) throw new Error("יש לוודא ששמות הטייסות מלאים וייחודיים.");
  if (catalog.shelters.some((item) => !item.id?.trim() || !item.name?.trim() || item.name.length > 40) || new Set(catalog.shelters.map((item) => item.id)).size !== catalog.shelters.length) throw new Error("יש לוודא ששמות ופרטי הדת״קים תקינים.");
  const assignedShelterKeys = catalog.shelters.filter((item) => item.squadronId && !item.archived).map((item) => `${item.squadronId}\u0000${item.name.trim().toLocaleLowerCase()}`);
  if (new Set(assignedShelterKeys).size !== assignedShelterKeys.length) throw new Error("לא ניתן לשייך שני דת״קים באותו שם לאותה טייסת.");
  if (catalog.aircraft.some((item) => !/^[0-9]{3}$/.test(item.tail || "")) || new Set(catalog.aircraft.map((item) => item.tail)).size !== catalog.aircraft.length) throw new Error("מספרי המטוסים חייבים להיות בני שלוש ספרות וייחודיים.");
  const squadronIds = new Set(catalog.squadrons.filter(item => !item.archived).map((item) => item.id));
  if ([...catalog.shelters, ...catalog.aircraft].some((item) => !item.archived && item.squadronId && !squadronIds.has(item.squadronId))) throw new Error("נמצא שיוך לטייסת שאינה קיימת.");
  return { squadrons: catalog.squadrons, shelters: catalog.shelters, aircraft: catalog.aircraft, updatedAt: new Date(Math.max(Date.now(), (Date.parse(catalog.updatedAt) || 0) + 1)).toISOString(), updatedBy: managerUid };
}
export async function saveAircraftCatalog(catalog, managerUid) {
  const payload = aircraftCatalogPayload(catalog, managerUid);
  const existing = await getDocFromServer(aircraftCatalogRef);
  const prior = existing.data();
  if ((prior?.updatedAt || "") !== (catalog.updatedAt || "")) throw new Error("הקטלוג עודכן במכשיר אחר. נסה שוב לאחר הרענון.");
  const changes = (oldItems, newItems, field) => (oldItems || []).filter(old => {
    const next = newItems.find(item => item[field] === old[field]);
    if (!next) throw new Error("לא ניתן למחוק רשומות מהקטלוג. יש להעביר לארכיון.");
    return !old.archived && (next.archived || (old.squadronId || "") !== (next.squadronId || ""));
  });
  const planes = changes(prior?.aircraft, payload.aircraft, "tail");
  const squads = changes(prior?.squadrons, payload.squadrons, "id");
  const shelters = changes(prior?.shelters, payload.shelters, "id");
  let counters = null;
  if (planes.length || squads.length || shelters.length) {
    counters = await Promise.all([getDocFromServer(counterRef), getDocFromServer(keyCounterRef)]);
    const [faults, loads] = await Promise.all([getDocsFromServer(query(collection(db, "issues"), where("status", "in", ["open", "pendingReview"]))), getDocsFromServer(query(collection(db, "keyLoads"), where("status", "in", ["open", "pendingReview"]))) ]);
    const affected = (squadron, shelter, tails) => squads.some(item => item.id === squadron) || shelters.some(item => item.squadronId === squadron && item.name === shelter) || planes.some(item => tails.includes(item.tail));
    if (faults.docs.some(doc => { const sheet = doc.data().sheet || {}; return affected(sheet.squadron, sheet.shelter, [String(sheet.aircraft || "")]); }) || loads.docs.some(doc => { const load = doc.data(); return affected(load.squadron, load.shelter, [...(load.aircraftIds || []), ...(load.rows || []).map(row => row.aircraft)].map(String)); })) throw new Error("קיימת תקלה או הטענה פתוחה או ממתינה לסגירה הקשורה לרשומה. יש לסיים אותה לפני השינוי.");
  }
  return runTransaction(db, async transaction => {
    const latest = await transaction.get(aircraftCatalogRef);
    if ((latest.data()?.updatedAt || "") !== (catalog.updatedAt || "")) throw new Error("הקטלוג עודכן במכשיר אחר. נסה שוב לאחר הרענון.");
    if (counters) {
      const current = await Promise.all([transaction.get(counterRef), transaction.get(keyCounterRef)]);
      if (current.some((entry, index) => entry.data()?.last !== counters[index].data()?.last)) throw new Error("נפתח טופס חדש בזמן השינוי. נסה שוב.");
    }
    transaction.set(aircraftCatalogRef, payload);
    return payload;
  });
}

async function assertActiveCatalogSelection(transaction, squadron, shelter, tails) {
  const snapshot = await transaction.get(aircraftCatalogRef);
  if (!snapshot.exists()) return;
  const catalog = snapshot.data();
  if (!catalog.squadrons?.some(item => item.id === squadron && !item.archived) || !catalog.shelters?.some(item => item.name === shelter && item.squadronId === squadron && !item.archived) || tails.some(tail => !catalog.aircraft?.some(item => item.tail === String(tail) && !item.archived))) throw new Error("בחירת הטייסת, הדת״ק או המטוס אינה עדכנית. יש לבחור מחדש.");
}

export async function getAircraftConstants(squadron, aircraft) {
  if (!squadron || !aircraft) return null;
  const current = await getDocFromServer(doc(db, "aircraftConstants", `aircraft_${aircraft}`));
  if (current.exists()) return current.data().constants || null;
  const legacy = await getDocFromServer(doc(db, "aircraftConstants", `${squadron}_${aircraft}`));
  if (legacy.exists()) return legacy.data().constants || null;
  const older = await getDocsFromServer(query(collection(db, "aircraftConstants"), where("aircraft", "==", aircraft)));
  return older.docs.map(entry => entry.data()).sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")))[0]?.constants || null;
}

export async function saveAircraftConstants(squadron, aircraft, constants, managerUid, expectedUpdatedAt) {
  const ref = doc(db, "aircraftConstants", `aircraft_${aircraft}`);
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(ref);
    if (expectedUpdatedAt !== undefined && (current.data()?.updatedAt || "") !== expectedUpdatedAt)
      throw new Error("הנתונים עודכנו בחלון אחר. סגור את העריכה ופתח מחדש לפני שמירה.");
    transaction.set(ref, { squadron, aircraft, constants, updatedAt: new Date().toISOString(), updatedBy: managerUid });
  });
}

export async function getIssue(id) {
  if (!id) return null;
  const snapshot = await getDocFromServer(doc(db, "issues", id));
  return snapshot.exists() ? { id: snapshot.id, ...snapshot.data(), sheet: restoredSheet(snapshot.data().sheet) } : null;
}

export async function getAccountName(uid) {
  if (!uid) return "";
  const snapshot = await getDoc(doc(db, "roles", uid));
  return snapshot.exists() ? String(snapshot.data().name || "") : "";
}

export function watchToolCatalog(onChange, onError) {
  return onSnapshot(doc(db, "toolCatalog", "catalog"),
    (snapshot) => onChange(snapshot.exists() ? snapshot.data().items || [] : null, snapshot.data()?.updatedAt || ""), onError);
}

function duplicateToolNumbers(tools) {
  const numbers = tools.map((tool) => String(tool.toolNumber || "").trim().toLocaleLowerCase()).filter(Boolean);
  return new Set(numbers).size !== numbers.length;
}

async function requireCatalogTools(transaction, tools, previous = []) {
  if (!tools.length) return;
  const catalog = await transaction.get(doc(db, "toolCatalog", "catalog"));
  const available = catalog.exists() ? catalog.data().items || [] : DEFAULT_TOOLS;
  if (tools.some((tool) => !available.some((entry) => entry.toolNumber === tool.toolNumber && entry.toolName === tool.toolName)
      && !previous.some((entry) => entry.toolNumber === tool.toolNumber && entry.toolName === tool.toolName))) {
    throw new Error("יש לבחור מספר כלי מעודכן מתוך הרשימה.");
  }
}

export async function saveToolCatalog(items, managerUid, expectedUpdatedAt) {
  if (!Array.isArray(items) || items.length > 100 || items.some((item) => !item.toolNumber?.trim() || !item.toolName?.trim() || item.toolNumber.length > 50 || item.toolName.length > 100)) throw new Error("יש למלא שם ומספר לכל כלי.");
  if (new Set(items.map((item) => item.toolNumber.trim().toLocaleLowerCase())).size !== items.length) throw new Error("מספר כלי מופיע יותר מפעם אחת.");
  const ref = doc(db, "toolCatalog", "catalog");
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(ref);
    if (expectedUpdatedAt !== undefined && (current.data()?.updatedAt || "") !== expectedUpdatedAt)
      throw new Error("רשימת הכלים השתנתה בחלון אחר. נסה שוב לאחר טעינת הרשימה המעודכנת.");
    transaction.set(ref, { items: items.map((item) => ({ toolNumber: item.toolNumber.trim(), toolName: item.toolName.trim() })), updatedAt: new Date().toISOString(), updatedBy: managerUid });
  });
}

export async function createIssue(sheet, assignee, preserveSerial = false) {
  const issueRef = doc(db, "issues", sheet.id);
  return runTransaction(db, async (transaction) => {
    const [existing, counter] = await Promise.all([transaction.get(issueRef), transaction.get(counterRef)]);
    if (existing.exists()) return existing.data().sheet.serial;
    await assertActiveCatalogSelection(transaction, sheet.squadron, sheet.shelter, [sheet.aircraft]);
    const last = Number(counter.data()?.last) || 0;
    const candidate = preserveSerial ? Number(sheet.serial) : 0;
    const next = candidate > last && candidate <= 9999999999 ? candidate : last + 1;
    if (next > 9999999999) throw new Error("מספרי התקלות אזלו.");
    const serial = String(next).padStart(10, "0");
    transaction.set(counterRef, { last: next });
    transaction.set(issueRef, { sheet: storedSheet({ ...sheet, serial }), status: "open", assigneeUid: assignee.uid, assigneeName: assignee.name, createdAt: new Date().toISOString() });
    return serial;
  });
}

// One serial and one document represent the team's shared form.
export async function createAssignedIssues(sheet, assignees) {
  if (assignees.length < 2 || new Set(assignees.map(({ uid }) => uid)).size !== assignees.length) throw new Error("יש לבחור לפחות שני טכנאים, ללא כפילויות.");
  const ref = doc(collection(db, "issues"));
  return runTransaction(db, async (transaction) => {
    const counter = await transaction.get(counterRef);
    await assertActiveCatalogSelection(transaction, sheet.squadron, sheet.shelter, [sheet.aircraft]);
    const next = (Number(counter.data()?.last) || 0) + 1;
    if (next > 9999999999) throw new Error("מספרי התקלות אזלו.");
    const serial = String(next).padStart(10, "0");
    transaction.set(counterRef, { last: next });
    const createdAt = new Date().toISOString();
    transaction.set(ref, {
      sheet: storedSheet({ ...sheet, id: ref.id, serial, technicians: assignees.map(({ name }) => name).join(" · ") }),
      status: "open", assigneeUid: assignees[0].uid, assigneeName: assignees[0].name,
      teamUids: assignees.map(({ uid }) => uid), teamNames: assignees.map(({ name }) => name), createdAt
    });
    return { serial, id: ref.id, createdAt };
  });
}

// A paper fault is recorded in the review queue immediately. The paper original
// remains the signature record; the operator transcribes the treatment separately.
export async function createManualIssue(sheet, managerUid) {
  const ref = doc(collection(db, "issues"));
  return runTransaction(db, async (transaction) => {
    const counter = await transaction.get(counterRef);
    await assertActiveCatalogSelection(transaction, sheet.squadron, sheet.shelter, [sheet.aircraft]);
    const next = (Number(counter.data()?.last) || 0) + 1;
    if (next > 9999999999) throw new Error("מספרי התקלות אזלו.");
    const serial = String(next).padStart(10, "0");
    const createdAt = new Date().toISOString();
    transaction.set(counterRef, { last: next });
    transaction.set(ref, {
      sheet: storedSheet({ ...sheet, id: ref.id, serial }), status: "pendingReview",
      assigneeUid: "", assigneeName: "", createdAt, manualPaper: true,
      manualCreatedBy: managerUid,
      closed: { record: { id: ref.id, serial, aircraft: sheet.aircraft || "", location: sheet.location || "", fault: sheet.fault || "", closedAt: "", actionsComplete: false, paper: true }, state: { paper: true } }
    });
    return { id: ref.id, serial, createdAt };
  });
}

export async function saveManualIssueDetails(id, uid, details) {
  const ref = doc(db, "issues", id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists() || !snapshot.data().manualPaper || snapshot.data().status !== "pendingReview") throw new Error("התקלה הידנית כבר אינה ממתינה לסגירה.");
    if (!details.repair?.trim()) throw new Error("יש למלא תיאור תיקון לפני שמירה.");
    if (duplicateToolNumbers(details.tools || [])) throw new Error("כלי זה כבר תועד בטופס התקלה.");
    await requireCatalogTools(transaction, details.tools || [], snapshot.data().manualDetails?.tools || []);
    transaction.update(ref, { manualDetails: details, manualUpdatedAt: new Date().toISOString(), manualUpdatedBy: uid });
  });
}

export async function approveManualIssue(id, uid, signature, managerReview) {
  const ref = doc(db, "issues", id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists() || !snapshot.data().manualPaper || snapshot.data().status !== "pendingReview") throw new Error("התקלה הידנית כבר אינה ממתינה לסגירה.");
    await requireIndependentReview(transaction, uid, [snapshot.data().manualUpdatedBy || snapshot.data().manualCreatedBy]);
    if (!snapshot.data().manualDetails?.repair?.trim()) throw new Error("יש לשמור תחילה את תיאור התיקון והטיפול.");
    if (!signature?.startsWith("data:image/png;base64,") || signature.length <= 100) throw new Error("יש לחתום על בדיקת הדף.");
    const permits = [managerReview.trackingPermit, Boolean(managerReview.flightPermitUntil), Boolean(managerReview.approvalUntil)].filter(Boolean);
    if (permits.length > 1 || (managerReview.trackingPermit && (!Number.isSafeInteger(managerReview.trackingFlights) || managerReview.trackingFlights < 1))) throw new Error("ניתן לבחור לכל היותר היתר אחד ולמלא מספר גיחות או תאריך בהתאם.");
    transaction.update(ref, { status: "closed", reviewedAt: new Date().toISOString(), reviewedBy: uid, reviewerSignature: signature, managerReview });
  });
}

export function watchTechnicians(onChange, onError) {
  return onSnapshot(collection(db, "roles"), (snapshot) => {
    onChange(snapshot.docs.filter((entry) => ["technician", "manager", "systemAdmin"].includes(entry.data().role)).map((entry) => ({ uid: entry.id, ...entry.data() })));
  }, onError);
}
export function watchAccounts(onChange, onError) {
  return onSnapshot(collection(db, "roles"), (snapshot) => onChange(snapshot.docs.filter((entry) => ["technician", "manager", "systemAdmin"].includes(entry.data().role)).map((entry) => ({ uid: entry.id, ...entry.data() }))), onError);
}

export async function setAttendanceStatus(uid, status) {
  await updateDoc(doc(db, "roles", uid), { attendanceStatus: status });
}

export function watchDutyAssignments(week, onChange, onError) {
  return onSnapshot(query(collection(db, "dutyAssignments"), where("week", "==", week)),
    (snapshot) => onChange(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }))), onError);
}

export async function saveDutyAssignment(week, day, role, assignees, expectedUpdatedAt) {
  const ref = doc(db, "dutyAssignments", `${week}_${day}_${role}`);
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(ref);
    if (expectedUpdatedAt !== undefined && (current.data()?.updatedAt || "") !== expectedUpdatedAt)
      throw new Error("השיבוץ השתנה בחלון אחר. בחר מחדש.");
    transaction.set(ref, { week, day, role, assignees, updatedAt: new Date().toISOString() });
  });
}
export function watchSystems(onChange, onError) {
  return onSnapshot(collection(db, "systemCatalog"), (snapshot) => onChange(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }))), onError);
}
export function watchComponents(onChange, onError) {
  return onSnapshot(collection(db, "componentCatalog"), (snapshot) => onChange(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }))), onError);
}
export async function saveSystem(id, name, code, volume) {
  if (!name.trim() || !code.trim()) throw new Error("שם וקוד מערכת הם שדות חובה.");
  await setDoc(doc(db, "systemCatalog", id), { name: name.trim(), code: code.trim(), volume: volume.trim(), updatedAt: new Date().toISOString() });
}
export async function archiveSystem(item) {
  await setDoc(doc(db, "systemCatalog", item.id), { name: item.name, code: item.code, volume: item.volume || "", deleted: true, updatedAt: new Date().toISOString() });
}
export async function saveComponent(id, name, systemId) {
  if (!name.trim() || !systemId) throw new Error("בחר מכלול ומערכת.");
  await setDoc(doc(db, "componentCatalog", id), { name: name.trim(), systemId, updatedAt: new Date().toISOString() });
}
export async function archiveComponent(item) {
  await setDoc(doc(db, "componentCatalog", item.id), { name: item.name, systemId: item.systemId, deleted: true, updatedAt: new Date().toISOString() });
}

export function watchKeyLoads(onChange, onError, technicianUid = null) {
  const source = technicianUid ? query(collection(db, "keyLoads"), where("teamUids", "array-contains", technicianUid)) : collection(db, "keyLoads");
  return onSnapshot(source, (snapshot) => onChange(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))), onError);
}

export async function getKeyLoad(id) {
  const snapshot = await getDocFromServer(doc(db, "keyLoads", id));
  return snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null;
}

export function watchKeyHistory(onChange, onError) {
  return onSnapshot(collection(db, "keyHistory"), (snapshot) => onChange(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))), onError);
}

export function validIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export function validClock(value) {
  return typeof value === "string" && /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value);
}
export function validateNewKeyLoad(load) {
  if (!validIsoDate(load?.date) || !validClock(load?.time)) throw new Error("יש להזין תאריך ושעה תקינים.");
  if (!Array.isArray(load.teamUids) || load.teamUids.length < 2 || load.teamUids.some(uid => typeof uid !== "string" || !uid.trim()) || new Set(load.teamUids).size !== load.teamUids.length) throw new Error("יש להזין צוות ללא משתמשים כפולים.");
  const ids = load.aircraftIds || (Array.isArray(load.rows) ? load.rows.map(row => row.aircraft) : []);
  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== "string" || !/^\d{3}$/.test(id)) ) throw new Error("יש להזין מזהים תקינים.");
  if (Array.isArray(load.rows)) {
    const pairs = load.rows.flatMap(row => [row.blue && `${row.aircraft}:blue`, row.shach && `${row.aircraft}:shach`].filter(Boolean));
    if (load.rows.some(row => !row.blue && !row.shach) || new Set(pairs).size !== pairs.length) throw new Error("יש לבחור ערך בכל שורה ולהימנע מכפילויות.");
  } else if (new Set(ids).size !== ids.length) throw new Error("יש להימנע מכפילויות.");
}
export async function createKeyLoad(load) {
  validateNewKeyLoad(load);
  const ref = doc(collection(db, "keyLoads"));
  return runTransaction(db, async (transaction) => {
    const counter = await transaction.get(keyCounterRef);
    await assertActiveCatalogSelection(transaction, load.squadron, load.shelter, load.aircraftIds || (load.rows || []).map(row => row.aircraft));
    const next = (Number(counter.data()?.last) || 0) + 1;
    if (next > 999999999) throw new Error("מספרי ההטענות אזלו.");
    const serial = `K-${String(next).padStart(9, "0")}`;
    transaction.set(keyCounterRef, { last: next });
    transaction.set(ref, { ...load, intakeRequired: true, serial, status: "open", createdAt: new Date().toISOString() });
    return { id: ref.id, serial };
  });
}

export async function saveKeyInitialIntake(id, uid, intake, session) {
  const ref = doc(db, "keyLoads", id);
  await runTransaction(db, async (transaction) => {
    await requireEditLock(transaction, "key", id, session, uid);
    const snap = await transaction.get(ref);
    if (!snap.exists() || snap.data().status !== "open" || snap.data().intake || !snap.data().teamUids.includes(uid)) throw new Error("שלב הקליטה כבר נשמר או שההטענה אינה פתוחה.");
    const tools = intake.tools || [], taken = intake.taken || [];
    if (!["yes", "no"].includes(intake.choice) || (intake.choice === "yes") !== Boolean(tools.length || taken.length)) throw new Error("יש לבחור כן או לא ולתעד לפחות פריט אחד אם נלקחו כלים או קשיחים.");
    if (duplicateToolNumbers(tools)) throw new Error("כלי מופיע פעמיים.");
    await requireCatalogTools(transaction, tools);
    if (tools.length && (!intake.entryTechnicianSignature?.startsWith("data:image/png;base64,") || !intake.entryInspectorSignature?.startsWith("data:image/png;base64,") || !/^[1-9][0-9]{6}$/.test(intake.entryInspectorNumber || ""))) throw new Error("יש להשלים ביקורת כניסה לכלים ומספר אישי תקין.");
    if (taken.length && (!intake.takenSignature?.startsWith("data:image/png;base64,") || !intake.takenFullName?.trim() || !/^[1-9][0-9]{6}$/.test(intake.takenPersonalNumber || "") || !intake.takenRank?.trim())) throw new Error("יש להשלים את פרטי החתימה על קשיחים.");
    transaction.update(ref, { intake: { ...intake, by: uid, at: new Date().toISOString() } });
  });
}

export async function startKeyWork(id, uid, signature, session) {
  if (!signature?.startsWith("data:image/png;base64,") || signature.length < 100) throw new Error("יש לחתום על מטוס בטוח לאחזקה.");
  const ref = doc(db, "keyLoads", id);
  await runTransaction(db, async (transaction) => {
    await requireEditLock(transaction, "key", id, session, uid);
    const snap = await transaction.get(ref);
    if (!snap.exists() || snap.data().status !== "open" || !snap.data().intake || !snap.data().teamUids.includes(uid)) throw new Error("יש לשמור קליטה לפני חתימת בטיחות.");
    if (snap.data().startedAt) return;
    transaction.update(ref, { startedAt: new Date().toISOString(), startedBy: uid, safetySignature: signature });
  });
}

export async function addKeyToolIntake(id, uid, batch, session) {
  const ref = doc(db, "keyLoads", id);
  await runTransaction(db, async (transaction) => {
    await requireEditLock(transaction, "key", id, session, uid);
    const snap = await transaction.get(ref);
    if (!snap.exists() || snap.data().status !== "open" || !snap.data().startedAt || !snap.data().teamUids.includes(uid)) throw new Error("ההטענה אינה פתוחה לקליטת כלים.");
    const tools = batch.tools || [];
    const accepted = snap.data().acceptedTools || snap.data().intake?.tools || [];
    if (!tools.length || tools.some((tool) => !tool.toolName?.trim() || !tool.toolNumber?.trim()) || duplicateToolNumbers(tools) || duplicateToolNumbers([...accepted, ...tools])) throw new Error("יש לבחור כלים תקינים שאינם מופיעים כבר בהטענה.");
    if (!batch.technicianSignature?.startsWith("data:image/png;base64,") || !batch.inspectorSignature?.startsWith("data:image/png;base64,") || !/^[1-9][0-9]{6}$/.test(batch.inspectorNumber || "")) throw new Error("יש להשלים ביקורת כניסה ומספר אישי תקין.");
    await requireCatalogTools(transaction, tools);
    transaction.update(ref, { acceptedTools: [...accepted, ...tools], toolIntakes: [...(snap.data().toolIntakes || []), { ...batch, at: new Date().toISOString(), by: uid }] });
  });
}

// Assign a stable number to older key loads while keeping their document IDs and links.
export async function assignLegacyKeyLoadSerial(id) {
  const ref = doc(db, "keyLoads", id);
  return runTransaction(db, async (transaction) => {
    const [existing, counter] = await Promise.all([transaction.get(ref), transaction.get(keyCounterRef)]);
    if (!existing.exists()) return null;
    if (existing.data().serial) return existing.data().serial;
    const next = (Number(counter.data()?.last) || 0) + 1;
    if (next > 999999999) throw new Error("מספרי ההטענות אזלו.");
    const serial = `K-${String(next).padStart(9, "0")}`;
    transaction.set(keyCounterRef, { last: next });
    transaction.update(ref, { serial });
    return serial;
  });
}

export async function closeKeyLoad(id, completedBy, work, session) {
  const ref = doc(db, "keyLoads", id);
  await runTransaction(db, async (transaction) => {
    await requireEditLock(transaction, "key", id, session, completedBy);
    const current = await transaction.get(ref);
    if (!current.exists() || current.data().status !== "open") throw new Error("ההטענה כבר נסגרה או אינה קיימת.");
    const load = current.data();
    if (!load.teamUids.includes(completedBy)) throw new Error("אינך משויך לצוות ההטענה.");
    if (load.intakeRequired && (!load.startedAt || !load.intake || !work.preflightSaved || work.safetyTechnicianSignature !== load.safetySignature)) throw new Error("יש לשמור קליטה וחתימת בטיחות לפני הגשת ההטענה.");
    if (load.toolIntakes?.length && (work.finalInspectionToolCount !== (load.acceptedTools || []).length || !work.finalInspectorSignature || !work.finalTechnicianSignature || !work.finalLeadSignature)) throw new Error("נוספו כלים. יש לבצע ביקורת יציאה חדשה על כל הכלים לפני הגשה.");
    if (duplicateToolNumbers(work.tools || [])) throw new Error("כלי זה כבר תועד בטופס המפתחות.");
    const completedAt = new Date().toISOString();
    transaction.update(ref, { status: "pendingReview", work, completedAt, completedBy, workDraft: deleteField() });
  });
}

export async function approveKeyLoad(id, managerUid, signature, managerReview) {
  const ref = doc(db, "keyLoads", id);
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(ref);
    if (!current.exists() || current.data().status !== "pendingReview") throw new Error("ההטענה אינה ממתינה עוד לבדיקת מטיס.");
    await requireIndependentReview(transaction, managerUid, [current.data().completedBy, current.data().startedBy]);
    if (!signature.startsWith("data:image/png;base64,")) throw new Error("יש לחתום לפני סגירת ההטענה.");
    transaction.update(ref, { status: "closed", reviewedAt: new Date().toISOString(), reviewedBy: managerUid, reviewerSignature: signature, managerReview });
  });
}

export async function saveKeyManagerReview(id, managerUid, managerReview) {
  const ref = doc(db, "keyLoads", id);
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(ref);
    if (!current.exists() || current.data().status !== "pendingReview") throw new Error("הטענה חתומה וסגורה מוצגת לקריאה בלבד.");
    transaction.update(ref, { managerReview, reviewUpdatedAt: new Date().toISOString(), reviewUpdatedBy: managerUid });
  });
}

export async function saveKeyWorkDraft(id, uid, work, session, expectedDraft) {
  const ref = doc(db, "keyLoads", id);
  await runTransaction(db, async (transaction) => {
    await requireEditLock(transaction, "key", id, session, uid);
    const current = await transaction.get(ref);
    if (!current.exists() || current.data().status !== "open" || !current.data().teamUids.includes(uid)) throw new Error("ההטענה אינה פתוחה עוד לעריכה.");
    if (expectedDraft !== undefined && JSON.stringify(current.data().workDraft || null) !== expectedDraft) throw new Error("הטיוטה השתנתה במערכת. פתח מחדש לפני שמירה.");
    transaction.update(ref, { workDraft: work, draftBy: uid });
  });
}

export async function appendKeyLoadManagerNote(id, note) {
  const text = note.trim();
  if (!text || text.length > 500) throw new Error("יש להזין הערה של עד 500 תווים.");
  const ref = doc(db, "keyLoads", id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists() || snapshot.data().status !== "open") throw new Error("אפשר להוסיף הערות רק להטענה פתוחה.");
    const previous = snapshot.data().managerNotes || "";
    const next = [previous, text].filter(Boolean).join("\n");
    if (next.length > 2000) throw new Error("הגעת למגבלת ההערות בהטענה זו.");
    transaction.update(ref, { managerNotes: next });
  });
}

export async function reopenKeyLoad(id, managerUid) {
  const ref = doc(db, "keyLoads", id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists() || snapshot.data().status !== "pendingReview") throw new Error("אפשר להחזיר לעריכה רק הטענה שטרם נחתמה ונסגרה.");
    const load = snapshot.data();
    const reopenedAt = new Date().toISOString();
    transaction.update(ref, {
      status: "open", reopenedAt, reopenedBy: managerUid,
      reopenEvents: [...(load.reopenEvents || []), { at: reopenedAt, by: managerUid, priorCompletedAt: load.completedAt }]
    });
  });
}

export async function createTechnician(name, email, password, personalNumber, profile = {}) {
  if (!/^[1-9][0-9]{6}$/.test(personalNumber)) throw new Error("מספר אישי חייב להכיל שבע ספרות ולהתחיל בספרה שאינה 0.");
  if (!/^[0-9]{8}$/.test(password)) throw new Error("הסיסמה חייבת להכיל בדיוק 8 ספרות.");
  const secondary = initializeApp(firebaseConfig, `provision-${crypto.randomUUID()}`);
  const provisioningAuth = getAuth(secondary);
  let createdUser = null;
  try {
    await setPersistence(provisioningAuth, inMemoryPersistence);
    const credential = await createUserWithEmailAndPassword(provisioningAuth, email.trim(), password);
    createdUser = credential.user;
    await runTransaction(db, async (transaction) => {
      const numberRef = doc(db, "personalNumbers", personalNumber);
      if ((await transaction.get(numberRef)).exists()) throw new Error("המספר האישי כבר משויך למשתמש אחר.");
      transaction.set(doc(db, "roles", createdUser.uid), { role: "technician", name: name.trim(), email: email.trim(), personalNumber, firstName: profile.firstName || "", lastName: profile.lastName || "", workStage: profile.workStage || "", magatCertified: profile.magatCertified === true, department: profile.department || "", serviceType: profile.serviceType || "", rank: profile.rank || "", license: profile.license || "אין", active: true, createdAt: new Date().toISOString() });
      transaction.set(numberRef, { uid: createdUser.uid });
    });
    return createdUser.uid;
  } catch (error) {
    if (createdUser) await deleteUser(createdUser).catch(() => {});
    throw error;
  } finally {
    await signOut(provisioningAuth).catch(() => {});
    await deleteApp(secondary);
  }
}

export async function setTechnicianPersonalNumber(uid, personalNumber) {
  if (!/^[1-9][0-9]{6}$/.test(personalNumber)) throw new Error("מספר אישי חייב להכיל שבע ספרות ולהתחיל בספרה שאינה 0.");
  await runTransaction(db, async (transaction) => {
    const roleRef = doc(db, "roles", uid), numberRef = doc(db, "personalNumbers", personalNumber);
    const [role, number] = await Promise.all([transaction.get(roleRef), transaction.get(numberRef)]);
    if (!role.exists() || !["technician", "manager", "systemAdmin"].includes(role.data().role)) throw new Error("המשתמש אינו קיים.");
    if (role.data().personalNumber && role.data().personalNumber !== personalNumber) throw new Error("מספר אישי שכבר נקבע אינו ניתן לשינוי.");
    if (number.exists() && number.data().uid !== uid) throw new Error("המספר האישי כבר משויך למשתמש אחר.");
    if (role.data().personalNumber === personalNumber) return;
    transaction.update(roleRef, { personalNumber });
    if (!number.exists()) transaction.set(numberRef, { uid });
  });
}

export async function updateAccountProfile(uid, profile) {
  const fields = ["firstName", "lastName", "workStage", "department", "serviceType", "rank", "license"];
  const changes = Object.fromEntries(fields.map((key) => [key, String(profile[key] || "").trim().slice(0, 80)]));
  if (!changes.firstName || !changes.lastName) throw new Error("יש להזין שם ושם משפחה.");
  if (!["", "1", "7", "9", "11"].includes(changes.workStage)) throw new Error("שלב העבודה אינו תקין.");
  await updateDoc(doc(db, "roles", uid), { ...changes, magatCertified: profile.magatCertified === true, name: `${changes.firstName} ${changes.lastName}` });
}

export async function updateOpenIssueDefinition(id, sheet, team, session) {
  if (team.length < 2 || new Set(team.map((person) => person.uid)).size !== team.length) throw new Error("בחר לפחות שני טכנאים שונים.");
  const ref = doc(db, "issues", id);
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(ref);
    if (!current.exists() || current.data().status !== "open") throw new Error("התקלה כבר אינה פתוחה לעריכה.");
    const issue = current.data();
    const lock = await transaction.get(editLockRef("issue", issue.sheet.serial));
    if (!lock.exists() || lock.data().ownerUid !== auth.currentUser?.uid || lock.data().session !== session || lock.data().formId !== id || lock.data().expiresAt.toMillis() <= Date.now()) throw new Error("נעילת המטיס אבדה. פתח את העריכה מחדש.");
    transaction.update(ref, {
      sheet: storedSheet({ ...restoredSheet(issue.sheet), ...sheet, id, serial: issue.sheet.serial, technicians: team.map((person) => person.name).join(" · ") }),
      assigneeUid: team[0].uid, assigneeName: team[0].name,
      teamUids: team.map((person) => person.uid), teamNames: team.map((person) => person.name),
      definitionUpdatedAt: new Date().toISOString()
    });
  });
}

export async function setTechnicianActive(uid, active) {
  await updateDoc(doc(db, "roles", uid), { active });
}

export async function resetUserPassword(uid) {
  const callable = httpsCallable(getFunctions(app, "us-central1"), "resetUserPassword");
  return (await callable({ uid })).data.temporaryPassword;
}

export async function completeTemporaryPassword(password) {
  const callable = httpsCallable(getFunctions(app, "us-central1"), "completeTemporaryPassword");
  return (await callable({ password })).data;
}

export async function deleteTechnicianPermanently(uid) {
  const callable = httpsCallable(getFunctions(app, "us-central1"), "deleteTechnicianPermanently");
  return (await callable({ uid })).data;
}

export async function assignIssue(id, uid, name) {
  await updateDoc(doc(db, "issues", id), { assigneeUid: uid, assigneeName: name });
}

export async function cancelIssueDispatch(id, managerUid, reason) {
  const trimmed = reason.trim();
  if (!trimmed || trimmed.length > 500) throw new Error("יש להזין סיבת ביטול עד 500 תווים.");
  const ref = doc(db, "issues", id);
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(ref);
    if (!current.exists() || current.data().status !== "open") throw new Error("השילוח כבר אינו פתוח. רענן את הרשימה.");
    transaction.update(ref, { status: "cancelled", cancelledAt: new Date().toISOString(), cancelledBy: managerUid, cancellationReason: trimmed });
  });
}

export async function cancelKeyDispatch(id, managerUid, reason) {
  const trimmed = reason.trim();
  if (!trimmed || trimmed.length > 500) throw new Error("יש להזין סיבת ביטול עד 500 תווים.");
  const ref = doc(db, "keyLoads", id);
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(ref);
    if (!current.exists() || current.data().status !== "open") throw new Error("השילוח כבר אינו פתוח. רענן את הרשימה.");
    transaction.update(ref, { status: "cancelled", cancelledAt: new Date().toISOString(), cancelledBy: managerUid, cancellationReason: trimmed });
  });
}

export async function submitForReview(id, record, state, session) {
  const issueRef = doc(db, "issues", id);
  await runTransaction(db, async (transaction) => {
    await requireEditLock(transaction, "issue", record.serial, session, auth.currentUser?.uid, id);
    const current = await transaction.get(issueRef);
    if (!current.exists() || current.data().status !== "open") throw new Error("התקלה כבר נשלחה לבדיקה או אינה קיימת. רענן את הדף.");
    if (current.data().sheet.serial !== record.serial) throw new Error("מספר התקלה אינו תואם.");
    if (!(current.data().teamUids || [current.data().assigneeUid]).includes(auth.currentUser?.uid)) throw new Error("השיוך לטכנאי השתנה. לא ניתן לשמור את הדף הזה.");
    if (!current.data().startedAt || !state.preflightSaved || !["verified", "notVerified", "notFault"].includes(state.repairClassification)) throw new Error("יש להשלים את בדיקת הבטיחות ואת סיווג התקלה לפני שליחה לבקרה.");
    transaction.update(issueRef, { status: "pendingReview", closed: { record: { ...record, submittedBy: auth.currentUser?.uid }, state }, workDraft: deleteField() });
  });
}

export async function startIssueWork(id, uid, signature, session) {
  if (!signature?.startsWith("data:image/png;base64,") || signature.length < 100) throw new Error("יש לחתום על מטוס בטוח לאחזקה.");
  const ref = doc(db, "issues", id);
  return runTransaction(db, async (transaction) => {
    const issue = await transaction.get(ref);
    if (!issue.exists() || issue.data().status !== "open" || !(issue.data().teamUids || [issue.data().assigneeUid]).includes(uid)) throw new Error("התקלה אינה זמינה לצוות.");
    await requireEditLock(transaction, "issue", issue.data().sheet.serial, session, uid, id);
    if (issue.data().startedAt) return issue.data().startedAt;
    if (!issue.data().intake && issue.data().createdAt >= "2026-11-26T21:33:53.000Z") throw new Error("יש לשמור את קליטת הכלים והקשיחים לפני חתימת בטיחות המטוס.");
    const startedAt = new Date().toISOString();
    transaction.update(ref, { startedAt, startedBy: uid, safetySignature: signature });
    return startedAt;
  });
}

export async function saveInitialIntake(id, uid, intake, session) {
  const ref = doc(db, "issues", id);
  return runTransaction(db, async (transaction) => {
    const snap = await transaction.get(ref);
    if (!snap.exists() || snap.data().status !== "open" || snap.data().startedAt || snap.data().intake) throw new Error("שלב הקליטה כבר נשמר או שהתקלה אינה פתוחה.");
    if (!(snap.data().teamUids || [snap.data().assigneeUid]).includes(uid)) throw new Error("אינך משויך לצוות התקלה.");
    await requireEditLock(transaction, "issue", snap.data().sheet.serial, session, uid, id);
    if (!["yes", "no"].includes(intake.choice)) throw new Error("יש לבחור אם נלקחו כלים או קשיחים.");
    const tools = intake.tools || [], taken = intake.taken || [];
    if (intake.choice === "no" && (tools.length || taken.length)) throw new Error("סומנה קליטה ללא ציוד אך קיימים פריטים.");
    if (intake.choice === "yes" && !tools.length && !taken.length) throw new Error("יש למלא לפחות כלי או קשיח אחד.");
    if (tools.some((row) => !row.toolName?.trim() || !row.toolNumber?.trim()) ||
        taken.some((row) => !row.description?.trim() || !row.quantityIn || Number(row.quantityIn) <= 0)) throw new Error("יש להשלים פרטי כל כלי וקשיח שנקלטו.");
    if (duplicateToolNumbers(tools)) throw new Error("מספר כלי מופיע יותר מפעם אחת.");
    await requireCatalogTools(transaction, tools);
    if (tools.length && (!intake.entryTechnicianSignature?.startsWith("data:image/png;base64,") || !intake.entryInspectorSignature?.startsWith("data:image/png;base64,") || !/^[1-9][0-9]{6}$/.test(intake.entryInspectorNumber || ""))) throw new Error("יש להשלים ביקורת כניסה לכלים ומספר אישי תקין בן שבע ספרות שאינו מתחיל ב־0.");
    if (taken.length && (!intake.takenSignature?.startsWith("data:image/png;base64,") || !intake.takenFullName?.trim() || !/^[1-9][0-9]{6}$/.test(intake.takenPersonalNumber || "") || !intake.takenRank?.trim())) throw new Error("יש להשלים חתימה ומספר אישי תקין בן שבע ספרות שאינו מתחיל ב־0 על קשיחים שנלקחו.");
    const at = new Date().toISOString();
    transaction.update(ref, { intake: { ...intake, at, by: uid }, acceptedTools: tools });
    return at;
  });
}

export async function addToolIntake(id, uid, batch, session) {
  const ref = doc(db, "issues", id);
  return runTransaction(db, async (transaction) => {
    const snap = await transaction.get(ref);
    if (!snap.exists() || snap.data().status !== "open" || !snap.data().startedAt || !snap.data().intake) throw new Error("אפשר להוסיף כלים רק לתקלה במהלך עבודה.");
    if (!(snap.data().teamUids || [snap.data().assigneeUid]).includes(uid)) throw new Error("אינך משויך לצוות התקלה.");
    await requireEditLock(transaction, "issue", snap.data().sheet.serial, session, uid, id);
    const tools = batch.tools || [];
    if (!tools.length || tools.some((row) => !row.toolName?.trim() || !row.toolNumber?.trim())) throw new Error("יש למלא שם ומספר לכל כלי חדש.");
    if (!batch.technicianSignature?.startsWith("data:image/png;base64,") || !batch.inspectorSignature?.startsWith("data:image/png;base64,") || !/^[1-9][0-9]{6}$/.test(batch.inspectorNumber || "")) throw new Error("יש להשלים ביקורת כניסה חדשה ומספר אישי תקין בן שבע ספרות שאינו מתחיל ב־0.");
    const accepted = snap.data().acceptedTools || [];
    if (duplicateToolNumbers(tools)) throw new Error("לא ניתן לקלוט פעמיים את אותו מספר כלי.");
    if (tools.some((row) => accepted.some((old) => String(old.toolNumber || "").trim().toLocaleLowerCase() === row.toolNumber.trim().toLocaleLowerCase()))) throw new Error("מספר כלי זה כבר נקלט בתקלה.");
    await requireCatalogTools(transaction, tools);
    const at = new Date().toISOString();
    transaction.update(ref, { acceptedTools: [...accepted, ...tools], toolIntakes: [...(snap.data().toolIntakes || []), { ...batch, at, by: uid }] });
    return at;
  });
}

export async function saveIssueWorkDraft(id, uid, state, session, savedAt = new Date().toISOString(), expectedDraftAt) {
  const ref = doc(db, "issues", id);
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(ref);
    if (!current.exists() || current.data().status !== "open") throw new Error("התקלה אינה פתוחה עוד.");
    if (!(current.data().teamUids || [current.data().assigneeUid]).includes(uid)) throw new Error("אינך משויך לצוות התקלה.");
    await requireEditLock(transaction, "issue", current.data().sheet.serial, session, uid, id);
    if (expectedDraftAt !== undefined && (current.data().workDraft?.savedAt || "") !== expectedDraftAt) throw new Error("הטיוטה עודכנה בחלון אחר. יש לפתוח מחדש לפני שמירה.");
    if (state.preflightSaved && !current.data().startedAt) throw new Error("יש לחתום על מטוס בטוח לאחזקה לפני שמירת העבודה.");
    transaction.update(ref, { workDraft: { state, savedAt, savedBy: uid } });
  });
  return savedAt;
}

export async function approveIssue(id, reviewerUid, signature, managerReview = {}) {
  const issueRef = doc(db, "issues", id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(issueRef);
    if (!snapshot.exists() || snapshot.data().status !== "pendingReview") throw new Error("הדף אינו ממתין עוד לבדיקת בודק.");
    await requireIndependentReview(transaction, reviewerUid, [snapshot.data().closed?.record?.submittedBy || snapshot.data().assigneeUid, snapshot.data().startedBy]);
    if (!signature.startsWith("data:image/png;base64,")) throw new Error("יש לחתום על בדיקת הדף.");
    transaction.update(issueRef, { status: "closed", reviewedAt: new Date().toISOString(), reviewedBy: reviewerUid, reviewerSignature: signature, managerReview });
  });
}

export async function updateClosedIssueReview(id, reviewerUid, managerReview) {
  const issueRef = doc(db, "issues", id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(issueRef);
    if (!snapshot.exists() || snapshot.data().status !== "pendingReview") throw new Error("תקלה חתומה וסגורה מוצגת לקריאה בלבד.");
    transaction.update(issueRef, { managerReview, reviewUpdatedAt: new Date().toISOString(), reviewUpdatedBy: reviewerUid });
  });
}

export async function reopenIssue(id, managerUid) {
  const issueRef = doc(db, "issues", id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(issueRef);
    if (!snapshot.exists() || snapshot.data().status !== "pendingReview") throw new Error("אפשר להחזיר לעריכה רק תקלה שטרם נחתמה ונסגרה.");
    const issue = snapshot.data();
    if (!issue.assigneeUid) throw new Error("לא הוגדר טכנאי לתקלה.");
    const reopenedAt = new Date().toISOString();
    transaction.update(issueRef, {
      status: "open", reopenedAt, reopenedBy: managerUid,
      reopenEvents: [...(issue.reopenEvents || []), { at: reopenedAt, by: managerUid, priorClosedAt: issue.closed.state.closedAt, priorReviewedAt: issue.reviewedAt || null }],
      ...(issue.paperClosure ? { paperClosure: deleteField() } : {})
    });
  });
}

export async function appendIssueManagerNote(id, note) {
  const text = note.trim();
  if (!text || text.length > 500) throw new Error("יש להזין הערה של עד 500 תווים.");
  const ref = doc(db, "issues", id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists() || snapshot.data().status !== "open") throw new Error("אפשר להוסיף הערות רק לתקלה פתוחה.");
    const previous = snapshot.data().sheet.managerNotes || "";
    const next = [previous, text].filter(Boolean).join("\n");
    if (next.length > 2000) throw new Error("הגעת למגבלת ההערות בתקלה זו.");
    transaction.update(ref, { "sheet.managerNotes": next });
  });
}

export function watchRecentAuditEvents(onChange, onError, day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date())) {
  return onSnapshot(query(collection(db, "auditEvents"), where("day", "==", day), limit(200)),
    snapshot => onChange(snapshot.docs.map(entry => ({ id: entry.id, ...entry.data() }))), onError);
}

export function logClientError(uid, screen, kind) {
  const at = new Date().toISOString();
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date(at));
  return setDoc(doc(db, "errorEvents", crypto.randomUUID()), { uid, day, at, screen, kind });
}

// Do not record error text, URLs, form data, stack traces or other user-provided contents.
export function installErrorJournal(user, screen) {
  let count = 0, last = 0;
  const record = kind => {
    if (!user?.uid || count >= 20 || Date.now() - last < 5000) return;
    last = Date.now(); count++;
    void logClientError(user.uid, screen, kind).catch(() => {});
  };
  window.addEventListener("error", () => record("runtime"));
  window.addEventListener("unhandledrejection", () => record("promise"));
  document.addEventListener("ezeizo:connection-lost", () => record("connection"));
}
export function watchErrorEvents(day, onChange, onError) {
  return onSnapshot(query(collection(db, "errorEvents"), where("day", "==", day), limit(200)), snapshot => onChange(snapshot.docs.map(entry => ({ id: entry.id, ...entry.data() }))), onError);
}
