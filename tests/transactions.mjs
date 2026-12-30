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
console.log(passed+'/'+(passed+failed)+' passed');process.exitCode=failed?1:0;
