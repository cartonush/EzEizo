// node --experimental-vm-modules tests/transactions.mjs
// Uses the actual application modules and an isolated in-memory transaction adapter.
// Firestore security rules and device/network behavior are NOT emulated here.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { createRequire } from "node:module";
import { webcrypto } from 'node:crypto';
const docs = new Map();
const subs = new Map();
let now = Date.now();
const ref = (_, ...parts) => parts.join('/');
const snapshot = key => ({ exists: () => docs.has(key), data: () => docs.get(key), id: key.split('/').at(-1) });
const Timestamp = { fromMillis: n => ({ toMillis: () => n }) };
const runTransaction = async (_, fn) => {
  const edits = [];
  const result = await fn({
    get: async key => snapshot(key),
    set: (key, value) => edits.push([key,value]),
    update: (key,value) => edits.push([key,{...docs.get(key),...value}]),
    delete: key => edits.push([key,undefined])
  });
  for(const [key,value] of edits) {
    if(value===undefined) docs.delete(key); else docs.set(key,value);
    for(const cb of subs.get(key)||[]) cb(snapshot(key));
  }
  return result;
};
const adapters = {
  initializeApp:()=>({}),deleteApp:async()=>{},getAuth:()=>({}),getFirestore:()=>({}),
  collection:ref,doc:ref,getDoc:async key=>snapshot(key),getDocFromServer:async key=>snapshot(key),
  getDocsFromServer:async()=>({docs:[]}),setDoc:async(key,value)=>docs.set(key,value),updateDoc:async()=>{},
  onSnapshot:(key,cb)=>{const list=subs.get(key)||new Set();list.add(cb);subs.set(key,list);return()=>list.delete(cb);},
  query:()=>{},where:()=>{},orderBy:()=>{},limit:()=>{},runTransaction,Timestamp,deleteField:()=>null,
  getFunctions:()=>({}),httpsCallable:()=>()=>{},getIdTokenResult:async()=>({}),getAuth:()=>({}),
  onAuthStateChanged:()=>{},signInWithEmailAndPassword:async()=>{},createUserWithEmailAndPassword:async()=>{},
  setPersistence:async()=>{},inMemoryPersistence:{},deleteUser:async()=>{},signOut:async()=>{}, DEFAULT_TOOLS:[]
};
const context=vm.createContext({console, crypto:webcrypto, Date, Intl, setTimeout,clearTimeout,setInterval,clearInterval, structuredClone, document:{dispatchEvent:()=>{}}, Event});
const modules=new Map();
async function load(name, parent) {
  const key=name.startsWith('https:')||name.includes('tool-catalog.js')?name:name.replace(/\?.*$/,'');
  if(modules.has(key))return modules.get(key);
  let module;
  if(key.startsWith('https:')||key.includes('tool-catalog.js')){
    module=new vm.SyntheticModule(Object.keys(adapters),function(){for(const [n,v] of Object.entries(adapters))this.setExport(n,v)},{context,identifier:key});
  }else{
    const path=key.replace(/^\.\//,'');
    module=new vm.SourceTextModule(await readFile(new URL('../'+path,import.meta.url),'utf8'),{context,identifier:key});
  }
  modules.set(key,module);return module;
}
async function getModule(name){
  const module=await load(name);
  if(module.status==='unlinked')await module.link(load);
  if(module.status==='linked')await module.evaluate();
  return module.namespace;
}
const db=await getModule('firebase-sync.js');
const locks=await getModule('edit-lock.js');
const reports=await getModule('Metis/magat-pages.js');
let passed=0,failed=0;
async function test(name,fn){
  try {await fn(); console.log('PASS',name);passed++;} catch(e){console.error('FAIL',name,e);failed++;}
}
const user={uid:'test-a',name:'Synthetic'};
function seed(){docs.clear();docs.set('issues/sample',{status:'open',sheet:{serial:'test'},teamUids:['test-a','test-b'],startedAt:'start'});}
await test('one active editor, other session refused',async()=>{
  seed();assert.equal((await db.acquireEditLock('issue','test','sample',user,'a')).held,true);
  assert.equal((await db.acquireEditLock('issue','test','sample',{uid:'test-b'},'b')).held,false);
  await db.releaseEditLock('issue','test','b');assert.equal(docs.get('editLocks/issue_test').session,'a');
});
await test('expired lease can transfer, old writer refused',async()=>{
  seed();await db.acquireEditLock('issue','test','sample',user,'a');
  docs.get('editLocks/issue_test').expiresAt=Timestamp.fromMillis(now-1);
  assert.equal((await db.acquireEditLock('issue','test','sample',{uid:'test-b'},'b')).held,true);
  await assert.rejects(db.saveIssueWorkDraft('sample','test-a',{preflightSaved:true},'a'));
});
await test('duplicate-tab tokens differ even with same user',async()=>{
  seed();const args={kind:'issue',serialOrId:'test',formId:'sample',user,onChange:()=>{}};
  const a=locks.createEditLock(args), b=locks.createEditLock(args);
  try {await a.acquire();await b.acquire();assert.notEqual(a.session,b.session);assert.equal(a.held,true);assert.equal(b.held,false);await a.release();await b.acquire();assert.equal(b.held,true);}
  finally {a.dispose();b.dispose();}
});
await test('draft save / revision conflict / closed record refusal',async()=>{
  seed();await db.acquireEditLock('issue','test','sample',user,'a');
  await db.saveIssueWorkDraft('sample','test-a',{preflightSaved:true,repair:'synthetic'},'a','version1','');
  assert.equal(docs.get('issues/sample').workDraft.state.repair,'synthetic');
  await assert.rejects(db.saveIssueWorkDraft('sample','test-a',{preflightSaved:true},'a','version2',''));
  docs.get('issues/sample').status='closed';
  await assert.rejects(db.saveIssueWorkDraft('sample','test-a',{preflightSaved:true},'a','version3','version1'));
});
await test('stale constants rejected',async()=>{
  docs.clear();await db.saveAircraftConstants('test','001',{},user.uid,'');
  const version=docs.get('aircraftConstants/aircraft_001').updatedAt;
  assert.ok(version);
  await assert.rejects(db.saveAircraftConstants('test','001',{},user.uid,'old'));
});
await test('stale tools rejected / duplicate numbers rejected',async()=>{
  docs.clear();await db.saveToolCatalog([{toolNumber:'1',toolName:'test'}],user.uid,'');
  await assert.rejects(db.saveToolCatalog([],user.uid,'old'));
  await assert.rejects(db.saveToolCatalog([{toolNumber:'1',toolName:'a'},{toolNumber:'1',toolName:'b'}],user.uid));
});
await test('stale duty assignment rejected',async()=>{
  docs.clear();await db.saveDutyAssignment('2026-12-27','0','test',['test-a'],'');
  await assert.rejects(db.saveDutyAssignment('2026-12-27','0','test',['test-b'],'old'));
  assert.equal(docs.get('dutyAssignments/2026-12-27_0_test').assignees[0],'test-a');
});
await test('report uses active draft not prior closure and avoids double counting intake',()=>{
  const lines=reports.dailyReportEntry({status:'open',sheet:{},closed:{state:{taken:[{name:'old'}]}},workDraft:{state:{taken:[{name:'current'}]}},intake:{taken:[{name:'duplicate'}]}}).lines.join(' ');
  assert.match(lines,/current/);assert.doesNotMatch(lines,/old|duplicate/);
});
const require = createRequire(import.meta.url);
const {auditRecord}=require("../functions/audit.js");
const event=(before,after)=>({id:"unique",params:{recordId:"synthetic"},time:"2026-12-30T10:00:00Z",authId:"test-a",authType:"user",data:{before:{data:()=>before},after:{data:()=>after}}});
await test('audit omits routine drafts',()=>{
  assert.equal(auditRecord('issues',event({workDraft:{a:1}},{workDraft:{a:2}})),null);
});
await test('audit does not store contents and event ID is stable',()=>{
  const first=auditRecord('roles',event({name:'secret old'},{name:'secret new'}));
  const second=auditRecord('roles',event({name:'secret old'},{name:'secret new'}));
  assert.equal(first.id,second.id);assert.deepEqual(first.data.fields,['name']);
  assert.equal(first.data.actorId,'test-a');assert.doesNotMatch(JSON.stringify(first),/secret/);
});
await test('admin and operator ranks / self-review prohibited except admin',()=>{
  const tech={role:'technician'}, magat={role:'technician',magatCertified:true}, manager={role:'manager'}, admin={role:'systemAdmin'};
  assert.equal(db.roleRank(tech),1);assert.equal(db.roleRank(magat),2);assert.equal(db.roleRank(manager),3);assert.equal(db.roleRank(admin),4);
  assert.equal(db.mayReview(manager,'u',[{uid:'u',profile:manager}]),false);
  assert.equal(db.mayReview(admin,'u',[{uid:'u',profile:admin}]),true);
  assert.equal(db.mayReview(magat,'v',[{uid:'u',profile:manager}]),false);
  assert.equal(db.mayReview(manager,'v',[{uid:'u',profile:manager}]),true);
  assert.equal(db.mayReview(magat,'v',[{uid:'u',profile:tech}]),true);
  assert.equal(db.mayReview({...manager,active:false},'v',[{uid:'u',profile:tech}]),false);
  assert.equal(db.mayReview(manager,'v',[]),false);
});
await test('approval transaction refuses same author and lower rank',async()=>{
  docs.clear();docs.set('roles/self',{role:'manager'});docs.set('roles/other',{role:'technician',magatCertified:true});
  docs.set('issues/sample',{status:'pendingReview',closed:{record:{submittedBy:'self'}},startedBy:'self'});
  await assert.rejects(db.approveIssue('sample','self','data:image/png;base64,test'));
  await assert.rejects(db.approveIssue('sample','other','data:image/png;base64,test'));
  assert.equal(docs.get('issues/sample').status,'pendingReview');
  docs.set('roles/other',{role:'manager'});await db.approveIssue('sample','other','data:image/png;base64,test');
  assert.equal(docs.get('issues/sample').status,'closed');
});
await test('admin self-review explicit exemption',async()=>{
  docs.clear();docs.set('roles/admin',{role:'systemAdmin'});
  docs.set('keyLoads/sample',{status:'pendingReview',completedBy:'admin',startedBy:'admin'});
  await db.approveKeyLoad('sample','admin','data:image/png;base64,test',{});
  assert.equal(docs.get('keyLoads/sample').reviewedBy,'admin');
});
await test('date and time formats, leap year, leading zeros',()=>{
  assert.equal(db.validIsoDate('2026-02-29'),false);assert.equal(db.validIsoDate('2024-02-29'),true);
  assert.equal(db.validIsoDate('29/12/2026'),false);assert.equal(db.validClock('24:00'),false);
  assert.equal(db.validClock('09:05'),true);assert.equal(db.validClock('9:05'),false);
  const record={date:'2026-12-30',time:'09:05',teamUids:['a','b'],aircraftIds:['001','002']};
  assert.doesNotThrow(()=>db.validateNewKeyLoad(record));
  assert.throws(()=>db.validateNewKeyLoad({...record,aircraftIds:['001','001']}));
  assert.doesNotThrow(()=>db.validateNewKeyLoad({...record,aircraftIds:['001','001'],rows:[{aircraft:'001',blue:true},{aircraft:'001',shach:true}]}));
  assert.throws(()=>db.validateNewKeyLoad({...record,aircraftIds:['001','001'],rows:[{aircraft:'001',blue:true},{aircraft:'001',blue:true}]}));
  assert.throws(()=>db.validateNewKeyLoad({...record,teamUids:['a','a']}));
  assert.throws(()=>db.validateNewKeyLoad({...record,aircraftIds:[1]}));
});
await test('daily report handles duplicate, malformed, opened and closed records',()=>{
  const data=[null,{id:'new',createdAt:'2026-12-30T00:00:00Z'}, {id:'old',createdAt:'2026-12-01T00:00:00Z',closedAt:'2026-12-30T15:00:00Z'}, {id:'new',createdAt:'2026-12-30T00:00:00Z'}, {id:'invalid',createdAt:'not a date',reopenEvents:{}}, {id:'cancelled',status:'cancelled',createdAt:'2026-12-30T00:00:00Z'}];
  assert.equal(reports.selectDailyIssues(data,'2026-12-30').length,2);
  assert.equal(reports.selectDailyIssues(data,'2026-12-31').length,0);
});
await test('stale key work draft rejected without overwriting',async()=>{
  docs.clear();docs.set('keyLoads/sample',{status:'open',teamUids:['test-a'],workDraft:{note:'new'}});
  await db.acquireEditLock('key','sample','sample',user,'one');
  await assert.rejects(db.saveKeyWorkDraft('sample','test-a',{note:'stale'},'one',JSON.stringify({note:'old'})));
  assert.equal(docs.get('keyLoads/sample').workDraft.note,'new');
  await db.saveKeyWorkDraft('sample','test-a',{note:'current'},'one',JSON.stringify({note:'new'}));
  assert.equal(docs.get('keyLoads/sample').workDraft.note,'current');
});
await test('daily journal partition respects local midnight',()=>{
  const sample=event({name:'old'},{name:'new'});sample.time='2026-12-30T22:00:00Z';
  assert.equal(auditRecord('roles',sample).data.day,'2026-12-31');
});
await test('lease is bound to exact record, not just a reused serial',async()=>{
  seed();docs.set('issues/other',{status:'open',sheet:{serial:'test'},teamUids:['test-a'],startedAt:'start'});
  await db.acquireEditLock('issue','test','sample',user,'a');
  await assert.rejects(db.saveIssueWorkDraft('other',user.uid,{preflightSaved:true},'a','v1',''));
  assert.equal(docs.get('issues/other').workDraft,undefined);
  assert.equal((await db.acquireEditLock('issue','test','other',user,'a')).held,false);
});
await test('stale same-account release cannot clear a newer lease',async()=>{
  seed();await db.acquireEditLock('issue','test','sample',user,'old');
  await db.releaseEditLock('issue','test','old');
  await db.acquireEditLock('issue','test','sample',user,'new');
  await assert.rejects(db.releaseMyEditLock('issue','test','sample',user.uid,'old'));
  assert.equal(docs.get('editLocks/issue_test').session,'new');
});
const draftStorage=await getModule('draft-storage.js');
await test('draft envelope atomically preserves state and revision on failed save',()=>{
  const data=new Map();let fail=false;
  const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>{if(fail)throw new Error('quota');data.set(k,v)},removeItem:k=>data.delete(k)};
  draftStorage.writeDraftEnvelope(storage,'test',{text:'first'},{dirty:true,base:'v1'});
  fail=true;assert.throws(()=>draftStorage.writeDraftEnvelope(storage,'test',{text:'second'},{dirty:true,base:'v2'}));
  const saved=draftStorage.readDraftEnvelope(storage,'test');
  assert.equal(saved.meta.base,'v1');assert.equal(saved.state.text,'first');
});
await test('draft storage is user-scoped and supports old scoped format',()=>{
  const data=new Map([['a',JSON.stringify({text:'legacy'})],['a:meta',JSON.stringify({base:'v1',dirty:true})]]);
  const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  assert.equal(draftStorage.readDraftEnvelope(storage,'a').state.text,'legacy');
  assert.equal(draftStorage.readDraftEnvelope(storage,'b'),null);
  draftStorage.writeDraftEnvelope(storage,'a',{text:'new'},{dirty:true,base:'v2'});
  assert.equal(draftStorage.readDraftEnvelope(storage,'a').state.text,'new');
  draftStorage.clearDraftEnvelope(storage,'a');assert.equal(draftStorage.readDraftEnvelope(storage,'a'),null);
});
console.log(passed+'/'+(passed+failed)+' passed');process.exitCode=failed?1:0;
