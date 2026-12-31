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
def fake_source(role, danger_fixtures=False):
    user = {"uid":"test-user","name":"בדיקה אוטומטית","isFullManager":role in ("manager","systemAdmin"),"isSystemAdmin":role=="systemAdmin","role":role if role in ("manager","systemAdmin") else "technician","magatCertified":role=="magat"}
    people = [{"uid":f"synthetic-{i}", "name":f"משתמש דמה {i}", "firstName":"משתמש","lastName":f"דמה {i}","personalNumber":str(9000000+i),"role":"technician","active":True,"magatCertified":i%3==0,"department":department,"serviceType":"קבע" if i%4==0 else "חובה","workStage":str([1,7,9,11][i%4]),"rank":"סמל","license":["אין","אוטומטי","ידני"][i%3],"attendanceStatus":["נוכח","רענון","גימלים"][i%3]} for i,department in enumerate(["דרג א","קשר","ברקת","תחקור","חלון לוגיסטי","הטסה"]*3,1)]
    # Synthetic long names, spaces and hyphens exercise the real table layout.
    for index, (first, last) in enumerate([("משתמש","דמה"),("אלכסנדר","משפחתדוגמהארוכה"),("משתמשבדיקהארוך","בן דוגמה"),("בדיקה","דוגמה-ארוכה-במיוחד"),("יהונתן","משתמש לדוגמה")]):
        people[index].update(firstName=first,lastName=last,name=f"{first} {last}")
    if danger_fixtures: people[-1]["active"]=False
    sample_catalog={"squadrons":[{"id":"101"},{"id":"דמה ב"}],"shelters":[{"id":"demo-shelter","name":"דמה 1","squadronId":"101"},{"id":"demo-shelter-2","name":"דמה 2","squadronId":""}],"aircraft":[{"tail":"007","squadronId":"101"},{"tail":"008","squadronId":""},{"tail":"009","squadronId":"דמה ב","archived":True}],"updatedAt":"synthetic"}
    custom = {
        "gate":f"async () => ({json.dumps(user)})",
        "revealApp":"""() => {document.querySelector('main').hidden=false; document.querySelector('#app-skeleton')?.remove();}""",
        "readAircraftCatalog":f"async () => ({json.dumps(sample_catalog)})",
        "watchAccounts":f"(callback) => {{queueMicrotask(()=>callback({json.dumps(people)})); return ()=>{{}};}}",
        "watchTechnicians":f"(callback) => {{queueMicrotask(()=>callback({json.dumps(people)})); return ()=>{{}};}}",
        "watchAircraftCatalog":"() => () => {}",
        "watchToolCatalog":"(callback) => {queueMicrotask(()=>callback(" + json.dumps([{"toolNumber":"DEMO","toolName":"פריט דמה"}] if danger_fixtures else []) + ", 'test')); return ()=>{};}",
        "watchDutyAssignments":"(week, callback) => {queueMicrotask(()=>callback(" + json.dumps([{"day":"0","role":"morningDriver","assignees":["synthetic-1"]}] if danger_fixtures else []) + ")); return ()=>{};}",
        "watchEditLock":"(kind,id,callback) => {queueMicrotask(()=>callback(null)); return ()=>{};}",
        "acquireEditLock":"async (kind,id,form,user,session) => { if(window.__lease && window.__lease !== session) return {held:false,ownerName:'test',ownerUid:user.uid,session:window.__lease}; window.__lease=session; return {held:true}; }",
        "releaseEditLock":"async (kind,id,session) => {if(window.__lease===session) window.__lease=null;}",
        "releaseMyEditLock":"async () => {window.__lease=null;}",
        "watchRecentAuditEvents":"(callback) => {queueMicrotask(()=>callback([{at:new Date().toISOString(),actorId:'synthetic-1',action:'update',collection:'demo',recordId:'demo-01',fields:['status']} ])); return ()=>{};}",
        "watchErrorEvents":"(day, callback) => {queueMicrotask(()=>callback([{at:new Date().toISOString(),uid:'test-user',screen:'operations',kind:'runtime'}])); return ()=>{};}",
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
visual_results=[]
visual_output=Path(os.environ["VISUAL_OUTPUT"]) if os.environ.get("VISUAL_OUTPUT") else None
if visual_output: visual_output.mkdir(parents=True,exist_ok=True)
with sync_playwright() as p:
    try:
        browser=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH") or None,args=["--no-sandbox"])
    except Exception as exc:
        print(f"BLOCKED: Chromium could not launch. Install Playwright Chromium or set CHROMIUM_PATH. {exc}",file=sys.stderr)
        server.shutdown()
        raise SystemExit(2)
    def open_page(role,path,width=1440,danger_fixtures=False):
        context=browser.new_context(viewport={"width":width,"height":900},service_workers="block")
        fake=fake_source(role,danger_fixtures)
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
                assert page.locator('#view-management a[href="#aircraft-admin"]').is_visible()
            page.evaluate("location.hash='audit'")
            if role in ("systemAdmin","manager"):
                page.locator("#audit-date").wait_for(state="visible",timeout=3000)
                assert page.locator("#audit-title").inner_text()=="יומן פעילות"
                page.locator("#audit-rows tr").first.wait_for(state="visible")
                assert "עדכון" in page.locator("#audit-rows").inner_text()
                page.evaluate("location.hash='error-log'")
                if role=="systemAdmin":
                    page.wait_for_function("document.querySelector('#audit-title').textContent==='יומן שגיאות'")
                    page.wait_for_function("document.querySelector('#audit-rows').textContent.includes('שגיאת ריצה')")
                else:
                    page.wait_for_function("location.hash==='#home'")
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
    def attendance_popup():
        ctx,page,errors=open_page("manager","/Metis/",1440)
        try:
            page.locator("main").wait_for(state="visible",timeout=8000)
            page.evaluate("location.hash='attendance'")
            page.locator("#view-attendance").wait_for(state="visible")
            tables=page.locator(".attendance-table")
            assert tables.count()>1
            button=tables.nth(1).locator("th button").first
            button.scroll_into_view_if_needed()
            button.click()
            popup=page.locator(".attendance-column-filter")
            popup.wait_for(state="visible")
            expanded=tables.nth(1).locator("th button[aria-expanded='true']")
            assert expanded.count()==1
            page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
            a=expanded.bounding_box(); b=popup.bounding_box()
            assert a and b and abs((a["x"]+a["width"])-(b["x"]+b["width"]))<25,(a,b)
            page.keyboard.press("Escape")
            popup.wait_for(state="detached")
            button.click()
            popup.wait_for(state="visible")
            # Direct hash navigation exercises the original screenshot failure.
            page.evaluate("location.hash='new'")
            page.locator("#view-new").wait_for(state="visible")
            popup.wait_for(state="detached")
            page.go_back()
            page.locator("#view-attendance").wait_for(state="visible")
            assert popup.count()==0
            assert not errors,errors
        finally: ctx.close()
    case("attendance popup anchor / Escape / hash navigation / back",attendance_popup)
    def design_review():
        ctx,page,errors=open_page("systemAdmin","/Metis/",1440)
        try:
            def go(route):
                page.evaluate("(r)=>location.hash=r",route)
                page.locator("#view-"+route).wait_for(state="visible")
            go("open")
            date=page.locator("#fault-from")
            all_dates=page.locator("#fault-all-dates")
            a,b=date.bounding_box(),all_dates.bounding_box()
            assert abs(a["width"]-b["width"])<1 and abs(a["height"]-b["height"])<1,(a,b)
            assert b["y"]-(a["y"]+a["height"])>=8,(a,b)
            assert date.evaluate("(e)=>getComputedStyle(e).fontSize")=="16px"
            assert date.evaluate("(e)=>getComputedStyle(e).textAlign")=="center"
            for route in ("systems","components"):
                go(route)
                sel=page.locator("#"+route+"-table select").first
                assert sel.evaluate("(e)=>getComputedStyle(e).borderRadius")=="10px"
                assert sel.evaluate("(e)=>getComputedStyle(e).fontSize")=="16px"
                buttons=page.locator("#"+route+"-table tr").first.locator("button")
                a,b=[buttons.nth(i).bounding_box() for i in (0,1)]
                assert abs(a["width"]-b["width"])<1 and abs(a["height"]-b["height"])<1,(route,a,b)
            for route in ("squadrons","shelters","aircraft"):
                go(route)
                head=page.locator("#view-"+route+" .section-heading h2").bounding_box()
                back=page.locator("#view-"+route+" .catalog-back").bounding_box()
                assert back["x"]+back["width"]<head["x"] and abs(back["y"]+back["height"]/2-head["y"]-head["height"]/2)<25,(route,head,back)
                assert page.locator("#view-"+route+" .catalog-records").is_visible()
                img=page.locator("#view-"+route+" .catalog-squadron-badge img").first
                img.wait_for(state="visible")
                img.evaluate("(e)=>e.decode()")
                assert img.evaluate("(e)=>e.naturalWidth>0")
            for route in ("shelters","aircraft"):
                go(route)
                buttons=page.locator("#view-"+route+" .catalog-row-actions").first.locator("button")
                a,b=[buttons.nth(i).bounding_box() for i in (0,1)]
                assert abs(a["width"]-b["width"])<1 and abs(a["x"]-b["x"])<1 and abs(a["height"]-b["height"])<1,(route,a,b)
            assert not errors,errors
        finally: ctx.close()
    case("desktop design review / controls / cards / emblems",design_review)
    def danger_palette():
        expected="rgb(207, 32, 53)"
        white="rgb(255, 255, 255)"
        def audit(page):
            result=page.evaluate("""() => {
              const controls=[...document.querySelectorAll('button')];
              const danger=controls.filter(b=>b.matches('.danger-button,.remove-row,.clear-signature,.duty-clear') || /^(מחק|העבר לארכיון|אשר ביטול שילוח|אפס סיסמה|איפוס$|נקה חתימה|הסר$)/.test(b.textContent.trim()));
              const safe=controls.filter(b=>/^(שחזר|ביטול$|נקה סננ|נקה סינון|אפס בחירה|שמור$)/.test(b.textContent.trim()) && !b.matches('.clear-signature'));
              const info=b=>({label:b.textContent.trim(),background:getComputedStyle(b).backgroundColor,color:getComputedStyle(b).color});
              return {danger:danger.map(info),safe:safe.map(info)};
            }""")
            assert result["danger"],"no destructive controls rendered"
            errors=[b for b in result["danger"] if b["background"]!=expected or b["color"]!=white]
            assert not errors,errors
            assert not [b for b in result["safe"] if b["background"]==expected],result["safe"]
            return len(result["danger"])
        ctx,page,errors=open_page("systemAdmin","/Metis/",1440,danger_fixtures=True)
        try:
            page.locator("main").wait_for(state="visible")
            page.evaluate("location.hash='users'")
            page.locator("#user-search").fill("90000")
            page.get_by_role("button",name="מחק משתמש",exact=True).first.wait_for(state="visible")
            assert page.locator("#removed-users-list button",has_text="מחק סופית").count()>0
            assert page.locator("#tool-admin-list button",has_text="מחק כלי").count()>0
            assert page.locator(".duty-clear").count()>0
            checked=audit(page)
            page.evaluate("location.hash='aircraft'")
            page.locator("#view-aircraft [data-catalog-archive-toggle]").click()
            assert page.get_by_role("button",name="שחזר מטוס",exact=True).count()>0
            checked+=audit(page)
            assert not errors,errors
        finally: ctx.close()
        ctx,page,errors=open_page("technician","/mechanic/",1440)
        try:
            page.locator("main").wait_for(state="visible")
            checked+=audit(page)
            assert not errors,errors
        finally: ctx.close()
        print("DANGER PALETTE",checked,"controls checked across manager and technician",flush=True)
    case("destructive palette / delete, archive, reset, signature and neutral actions",danger_palette)
    if visual_output:
        def capture(page, label, errors):
            page.evaluate("document.fonts.ready")
            page.evaluate("() => Promise.all([...document.querySelectorAll('.catalog-squadron-badge img')].filter(img=>img.getClientRects().length).map(img=>{img.loading='eager';return img.decode();}))")
            # Scroll containers are intentional; flag only visible controls outside
            # the viewport without a scrollable ancestor and document overflow.
            metrics=page.evaluate("""() => {
              const root=document.documentElement;
              const controls=[...document.querySelectorAll('button,input,select,a.secondary-button,a.primary-button')].filter(e=>e.getClientRects().length && getComputedStyle(e).visibility!=='hidden');
              const outside=controls.filter(e=>{const r=e.getBoundingClientRect(); if(r.left>=-2&&r.right<=root.clientWidth+2)return false;
                for(let p=e.parentElement;p;p=p.parentElement){if(/auto|scroll/.test(getComputedStyle(p).overflowX))return false;}return true;});
              const styles={};
              for(const e of controls.filter(e=>e.matches('.primary-button,.secondary-button'))){const c=getComputedStyle(e);const key=[e.matches('.primary-button')?'primary':'secondary',c.fontFamily,c.fontSize,c.fontWeight,c.borderRadius,c.color,c.backgroundColor].join(' | ');styles[key]=(styles[key]||0)+1;}
              return {viewport:root.clientWidth,scrollWidth:root.scrollWidth,overflow:Math.max(0,root.scrollWidth-root.clientWidth),outside:outside.map(e=>({text:(e.innerText||e.getAttribute('aria-label')||e.id||e.tagName).slice(0,80),left:Math.round(e.getBoundingClientRect().left),right:Math.round(e.getBoundingClientRect().right)})),buttonStyles:styles};
            }""")
            # Capture a real viewport per image, never a stitched full-page image.
            # Long screens get overlapping scroll positions so the fixed nav
            # stays at the bottom of each picture, just as the user sees it.
            geometry=page.evaluate("() => ({y:window.scrollY,h:window.innerHeight,full:document.documentElement.scrollHeight})")
            start=geometry["y"]
            last=max(0,geometry["full"]-geometry["h"])
            offsets=[start]
            if not label.endswith("-filter") and start==0 and last>0:
                step=max(200,geometry["h"]-150)
                offsets=list(range(0,last+1,step))
                if offsets[-1]!=last:
                    if len(offsets)>1 and last-offsets[-1]<150: offsets[-1]=last
                    else: offsets.append(last)
            segments=[]
            for i,offset in enumerate(offsets,1):
                if offset!=page.evaluate("window.scrollY"):
                    page.evaluate("(y) => window.scrollTo({top:y,behavior:'instant'})",offset)
                    page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
                filename=f"{label}.png" if i==1 else f"{label}-part-{i:02d}.png"
                page.screenshot(path=str(visual_output/filename),full_page=False,animations="disabled",timeout=10000)
                segments.append({"file":filename,"scrollY":page.evaluate("window.scrollY")})
            if page.evaluate("window.scrollY")!=start:
                page.evaluate("(y) => window.scrollTo({top:y,behavior:'instant'})",start)
                page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
            visual_results.append({"screen":label,**metrics,"segments":segments,"pageErrors":list(errors)})
            print("VISUAL",label,"overflow",metrics["overflow"],"outside",len(metrics["outside"]),"errors",len(errors),flush=True)
        routes=["home","attendance","duties","catalog","work-status","permit-tracking","magat-reports","management","audit","error-log","tool-admin","print-files","keys","reports","aircraft-constants","new","open","pending","history","users","systems","components","aircraft-admin","squadrons","shelters","aircraft"]
        def visual_manager(role,width,views):
            ctx,page,errors=open_page(role,"/Metis/",width)
            try:
                page.locator("main").wait_for(state="visible",timeout=8000)
                for route in views:
                    name=f"{role}-{width}-{route}"
                    try:
                        page.evaluate("(route) => location.hash=route",route)
                        view="closed" if route=="pending" else "audit" if route=="error-log" else route
                        page.locator(f"#view-{view}").wait_for(state="visible",timeout=3000)
                        page.evaluate("window.scrollTo(0,0)")
                        assert page.locator(".attendance-column-filter").count()==0, "attendance popup leaked to another capture"
                        capture(page,name,errors)
                        if role=="systemAdmin" and width==1440 and route=="squadrons":
                            before_scroll=page.evaluate("window.scrollY")
                            page.locator("#squadrons-list .issue-item button").first.click()
                            page.locator("#squadron-detail").wait_for(state="visible")
                            assert page.locator("#squadron-detail").evaluate("el => el.matches(':modal')")
                            assert page.evaluate("window.scrollY")==before_scroll
                            assert "דמה 1" in page.locator("#squadron-shelters").inner_text()
                            assert "007" in page.locator("#squadron-aircraft").inner_text()
                            capture(page,name+"-detail",errors)
                            page.locator("#squadron-detail-close").click()
                            page.locator("#squadrons-list .issue-item button[aria-haspopup=dialog]").nth(1).click()
                            assert "דמה ב" in page.locator("#squadron-detail-title").inner_text()
                            assert "אין דת״קים משויכים" in page.locator("#squadron-shelters").inner_text()
                            capture(page,name+"-detail-secondary",errors)
                            page.keyboard.press("Escape")
                            page.locator("#squadron-detail").wait_for(state="hidden")
                        if role=="systemAdmin" and width==1440 and route=="shelters":
                            page.locator("#shelters-table tr").first.locator("button").first.click()
                            page.locator("#catalog-assignment-dialog").wait_for(state="visible")
                            capture(page,name+"-transfer-dialog",errors)
                            page.locator("#catalog-assignment-cancel").click()
                            page.locator("#shelters-table tr").nth(1).locator("button").first.click()
                            page.locator("#catalog-assignment-dialog").wait_for(state="visible")
                            capture(page,name+"-assign-dialog",errors)
                            page.locator("#catalog-assignment-cancel").click()
                        if route=="attendance":
                            name_metrics=page.evaluate("""() => {
                              const cells=[...document.querySelectorAll('.attendance-table tbody tr td:nth-child(-n+2)')];
                              const broken=cells.filter(cell=>{const range=document.createRange();range.selectNodeContents(cell);const rects=[...range.getClientRects()];const bounds=cell.getBoundingClientRect();return new Set(rects.map(r=>Math.round(r.top))).size>1 || rects.some(r=>r.left<bounds.left-1||r.right>bounds.right+1);});
                              return {checked:cells.length,broken:broken.map(c=>c.textContent),tables:[...document.querySelectorAll('.attendance-table')].map(t=>({table:Math.round(t.getBoundingClientRect().width),container:t.parentElement.clientWidth}))};
                            }""")
                            print("ATTENDANCE NAMES",role,width,json.dumps(name_metrics,ensure_ascii=False),flush=True)
                            visual_results[-1]["nameMetrics"]=name_metrics
                            assert name_metrics["checked"]>=10 and not name_metrics["broken"],name_metrics
                            button=page.locator(".attendance-table th button").first
                            if button.is_visible():
                                button.click()
                                capture(page,name+"-filter",errors)
                                page.keyboard.press("Escape")
                                page.locator(".attendance-column-filter").wait_for(state="detached",timeout=2000)
                    except Exception as exc:
                        visual_results.append({"screen":name,"error":str(exc)[:500]})
                        print("VISUAL FAIL",name,str(exc)[:500],flush=True)
                assert not errors,errors
            finally: ctx.close()
        case("visual admin desktop",lambda:visual_manager("systemAdmin",1440,routes))
        case("visual admin desktop 1280 attendance",lambda:visual_manager("systemAdmin",1280,["attendance"]))
        case("visual admin desktop 1920 attendance",lambda:visual_manager("systemAdmin",1920,["attendance"]))
        case("visual manager desktop",lambda:visual_manager("manager",1440,["management","audit"]))
        case("visual magat desktop",lambda:visual_manager("magat",1440,routes[:7]))
        case("visual admin mobile",lambda:visual_manager("systemAdmin",390,routes))
        case("visual magat tablet",lambda:visual_manager("magat",768,routes[:7]))
        def visual_technician(width):
            ctx,page,errors=open_page("technician","/mechanic/",width)
            try:
                page.locator("main").wait_for(state="visible",timeout=8000)
                capture(page,f"technician-{width}-home",errors)
                page.evaluate("location.hash='catalog'")
                page.locator("#catalog-view").wait_for(state="visible")
                capture(page,f"technician-{width}-catalog",errors)
                assert not errors,errors
            finally: ctx.close()
        case("visual technician desktop",lambda:visual_technician(1440))
        case("visual technician mobile",lambda:visual_technician(390))
        def visual_report():
            ctx,page,errors=open_page("systemAdmin","/Metis/",1440)
            try:
                page.locator("main").wait_for(state="visible",timeout=8000)
                page.evaluate("location.hash='magat-reports'")
                page.locator("#daily-report-date").wait_for(state="visible")
                awaitable="""async () => {
                   const {updateMagatPageData}=await import('/Metis/magat-pages.js?v=1.9.68');
                   const now=new Date().toISOString();
                   updateMagatPageData({faults:[{id:'synthetic-report',status:'closed',createdAt:now,sheet:{serial:'TEST-01',squadron:'דמה',aircraft:'007',fault:'תיאור דמה לבדיקת הדוח בלבד'},closed:{state:{closedAt:now,removed:[{name:'פריט דמה',serial:'000'}],installed:[{name:'פריט דמה חדש',serial:'001'}],taken:[{name:'פריט בדיקה',quantity:2}]}}}]});
                }"""
                page.evaluate(awaitable)
                capture(page,"report-preview-populated",errors)
                with page.expect_popup(timeout=5000) as popup_info:
                    page.locator("#daily-report-print").click()
                popup=popup_info.value
                popup.locator("article").wait_for(timeout=5000)
                capture(popup,"report-print-preview",[])
                popup.pdf(path=str(visual_output/"daily-report-synthetic.pdf"),format="A4",print_background=True)
                popup.close()
            finally: ctx.close()
        case("visual report print and PDF",visual_report)
        (visual_output/"visual-results.json").write_text(json.dumps(visual_results,ensure_ascii=False,indent=2),encoding="utf-8")
        if any(item.get("error") or item.get("pageErrors") or item.get("overflow",0)>2 or item.get("outside") for item in visual_results):
            results.append(("visual layout findings",False))
    browser.close()
server.shutdown()
print(f"{sum(passed for _,passed in results)}/{len(results)} passed")
raise SystemExit(0 if all(passed for _,passed in results) else 1)


