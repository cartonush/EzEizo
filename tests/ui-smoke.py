"""Offline Chromium smoke tests against real HTML/JS and a fake Firebase boundary.
Never connects to or changes the production database.
Run: python tests/ui-smoke.py (requires Playwright and Chromium).
"""
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
import re, json, os, sys
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
class Handler(SimpleHTTPRequestHandler):
    def __init__(self,*args,**kwargs): super().__init__(*args,directory=str(ROOT),**kwargs)
    def log_message(self,*args): pass
server = ThreadingHTTPServer(("127.0.0.1",0), Handler)
Thread(target=server.serve_forever,daemon=True).start()
url = f"http://127.0.0.1:{server.server_port}"
source = (ROOT/"firebase-sync.js").read_text()
exports = re.findall(r"export (?:async )?function (\w+)\(", source)
# Each context gets synthetic authentication and no persisted production data.
def fake_source(role):
    user = {"uid":"test-user","name":"בדיקה אוטומטית","isFullManager":role in ("manager","systemAdmin"),"isSystemAdmin":role=="systemAdmin","role":role if role in ("manager","systemAdmin") else "technician","magatCertified":role=="magat"}
    custom = {
        "gate":f"async () => ({json.dumps(user)})",
        "revealApp":"""() => {document.querySelector('main').hidden=false; document.querySelector('#app-skeleton')?.remove();}""",
        "readAircraftCatalog":"async () => ({squadrons:[],shelters:[],aircraft:[],updatedAt:'test'})",
        "watchAircraftCatalog":"() => () => {}",
        "watchToolCatalog":"(callback) => {queueMicrotask(()=>callback([], 'test')); return ()=>{};}",
        "watchDutyAssignments":"(week, callback) => {queueMicrotask(()=>callback([])); return ()=>{};}",
        "watchEditLock":"(kind,id,callback) => {queueMicrotask(()=>callback(null)); return ()=>{};}",
        "acquireEditLock":"async (kind,id,form,user,session) => { if(window.__lease && window.__lease !== session) return {held:false,ownerName:'test',ownerUid:user.uid,session:window.__lease}; window.__lease=session; return {held:true}; }",
        "releaseEditLock":"async (kind,id,session) => {if(window.__lease===session) window.__lease=null;}",
        "releaseMyEditLock":"async () => {window.__lease=null;}",
        "watchRecentAuditEvents":"(callback) => {queueMicrotask(()=>callback([])); return ()=>{};}",
        "watchErrorEvents":"(day, callback) => {queueMicrotask(()=>callback([])); return ()=>{};}",
    }
    return "\n".join(f"export const {name} = {custom.get(name, '(callback) => { if(typeof callback===\'function\') queueMicrotask(()=>callback([])); return ()=>{}; }' if name.startswith('watch') else 'async () => []')};" for name in exports)

def case(name, fn):
    try:
        fn()
        print("PASS", name,flush=True)
        results.append((name,True))
    except Exception as exc:
        print("FAIL", name, str(exc)[:1000],flush=True)
        results.append((name,False))

results=[]
with sync_playwright() as p:
    try:
        browser=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH") or None,args=["--no-sandbox"])
    except Exception as exc:
        print(f"BLOCKED: Chromium could not launch. Install Playwright Chromium or set CHROMIUM_PATH. {exc}",file=sys.stderr)
        server.shutdown()
        raise SystemExit(2)
    def open_page(role,path,width=1440):
        context=browser.new_context(viewport={"width":width,"height":900},service_workers="block")
        fake=fake_source(role)
        def intercept(route):
            request=route.request.url
            if "/firebase-sync.js" in request: route.fulfill(status=200,content_type="application/javascript",body=fake)
            elif request.startswith(url): route.continue_()
            else: route.abort()
        context.route("**/*",intercept)
        page=context.new_page()
        errors=[]
        page.on("pageerror",lambda error: errors.append(str(error)))
        page.goto(url+path,wait_until="domcontentloaded")
        return context,page,errors

    def manager(role,width):
        ctx,page,errors=open_page(role,"/Metis/",width)
        try:
            page.locator("main").wait_for(state="visible",timeout=8000)
            page.locator("#connected-user").wait_for()
            assert "בדיקה" in page.locator("#connected-user").inner_text()
            page.evaluate("location.hash='attendance'")
            page.wait_for_timeout(350)
            assert not errors,errors
            page.evaluate("location.hash='magat-reports'")
            page.locator("#daily-report-date").wait_for(state="visible",timeout=3000)
            assert page.locator("#daily-report-date").get_attribute("min")
            if role=="magat":
                page.evaluate("location.hash='management'")
                page.wait_for_function("location.hash==='#home'")
            else:
                page.evaluate("location.hash='management'")
                page.wait_for_timeout(350)
                assert page.locator('a[href="#aircraft-admin"]').is_visible()
            page.evaluate("location.hash='audit'")
            if role=="systemAdmin":
                page.locator("#audit-date").wait_for(state="visible",timeout=3000)
            else:
                page.wait_for_function("location.hash==='#home'")
            assert not errors,errors
        finally: ctx.close()
    case("system admin / journal access",lambda:manager("systemAdmin",1440))
    case("manager / attendance / daily report / management (desktop)",lambda:manager("manager",1440))
    case("magat / attendance / daily report / management denied (mobile)",lambda:manager("magat",390))
    def technician():
        ctx,page,errors=open_page("technician","/mechanic/")
        try:
            page.locator("main").wait_for(state="visible",timeout=8000)
            page.evaluate("location.hash='catalog'")
            page.locator("#catalog-view").wait_for(state="visible")
            page.locator("#catalog-back").click()
            page.locator("#catalog-view").wait_for(state="hidden")
            assert not errors,errors
        finally: ctx.close()
    case("technician queue / catalog / back",technician)
    def lock():
        ctx,page,errors=open_page("technician","/mechanic/")
        try:
            result=page.evaluate("""async () => {
              const {createEditLock}=await import('/edit-lock.js?v=1.9.68');
              const args={kind:'issue',serialOrId:'test',formId:'test',user:{uid:'same',name:'test'},onChange:()=>{}};
              const first=createEditLock(args), second=createEditLock(args);
              await first.acquire(); await second.acquire();
              const blocked=first.held&&!second.held&&first.session!==second.session;
              await first.release(); await second.acquire();
              const transferred=second.held;
              first.dispose();second.dispose();
              return {blocked,transferred};
            }""")
            assert result=={"blocked":True,"transferred":True},result
        finally:ctx.close()
    case("same-account parallel edit / release / acquire",lock)
    def dates():
        ctx,page,errors=open_page("manager","/Metis/")
        try:
            result=page.evaluate("""async () => {
              const {dailyReportEntry}=await import('/Metis/magat-pages.js?v=1.9.68');
              return dailyReportEntry({status:'open',createdAt:'2026-12-30T10:00:00Z',sheet:{serial:'synthetic'},closed:{state:{taken:[{name:'old'}]}},workDraft:{state:{taken:[{name:'current'}]}},intake:{taken:[{name:'duplicate'}]}}).lines.join(' ');
            }""")
            assert 'current' in result and 'old' not in result and 'duplicate' not in result,result
        finally:ctx.close()
    case("report renderer / reopened state / no duplicate intake",dates)
    browser.close()
server.shutdown()
print(f"{sum(passed for _,passed in results)}/{len(results)} passed")
raise SystemExit(0 if all(passed for _,passed in results) else 1)
