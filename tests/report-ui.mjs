// Tests the real report DOM creation + print document generation through minimal
// DOM/window doubles. It does NOT render CSS, PDF pages, or a real browser.
import assert from 'node:assert/strict';
class Element {
  constructor(tag) {this.tag=tag;this.children=[];this.textContent='';this.events={};this.value='';}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=[...nodes];this.textContent='';}
  addEventListener(name,fn){this.events[name]=fn;}
  click(){this.events.click?.();}
  all(tag){return [...(this.tag===tag?[this]:[]),...this.children.flatMap(node=>node.all?.(tag)||[])];}
}
const ids = Object.fromEntries(['daily-report-date','daily-report-preview','daily-report-print','daily-report-status','permit-tracking-table'].map(id=>[id,new Element('root')]));
let html='',opened=0,blocked=false;
globalThis.document={querySelector:selector=>ids[selector.slice(1)]||null,createElement:tag=>new Element(tag)};
globalThis.window={open:()=>{opened++;return blocked?null:{document:{open(){},write(v){html=v;},close(){}}};}};
const report=await import('../Metis/magat-pages.js');
report.initMagatPages();
const today=ids['daily-report-date'].value;
const stamp=today+'T12:00:00Z';
let passed=0;
function test(name,fn){fn();passed++;console.log('PASS',name);}
test('empty result does not open print window',()=>{ids['daily-report-print'].click();assert.equal(opened,0);assert.match(ids['daily-report-status'].textContent,/אין/);});
const records=[
  {id:'synthetic-1',status:'open',createdAt:stamp,sheet:{serial:'001',fault:'<script>demo</script>'},workDraft:{state:{taken:[{description:'Synthetic material'}]}}},
  {id:'synthetic-2',manualPaper:true,status:'closed',createdAt:stamp,closed:{state:{paper:true}},manualDetails:{removed:[{name:'Synthetic manual'}]}},
  {id:'synthetic-1',status:'open',createdAt:stamp,sheet:{serial:'001'}},
  {id:'synthetic-3',status:'closed',createdAt:stamp,sheet:{serial:'003'},closed:{state:{removed:'invalid'}}}
];
test('preview contains 3 unique records, manual details and invalid data warning',()=>{
  report.updateMagatPageData({faults:records,loads:[]});
  const articles=ids['daily-report-preview'].all('article');
  assert.equal(articles.length,3);
  const lines=articles.flatMap(a=>a.all('p').map(n=>n.textContent)).join(' ');
  assert.match(lines,/Synthetic manual/);assert.match(lines,/נתונים בפורמט לא תקין/);
});
test('print uses same records, escapes hostile text and retains blank notes',()=>{
  ids['daily-report-print'].click();assert.equal(opened,1);
  assert.equal((html.match(/<article>/g)||[]).length,3);
  assert.equal((html.match(/class="notes"/g)||[]).length,3);
  assert.match(html,/&lt;script&gt;demo&lt;\/script&gt;/);
  assert.doesNotMatch(html,/<script>demo<\/script>/);
  assert.match(html,/Synthetic manual/);assert.match(html,/נתונים בפורמט לא תקין/);
});
test('invalid date and blocked popup are reported',()=>{
  ids['daily-report-date'].value='';ids['daily-report-print'].click();assert.equal(opened,1);
  ids['daily-report-date'].value=today;blocked=true;ids['daily-report-print'].click();
  assert.match(ids['daily-report-status'].textContent,/חסם/);blocked=false;
});
test('permit rendering handles repeated IDs, null and malformed old records',()=>{
  report.updateMagatPageData({faults:[null,{status:'closed',managerReview:null}],loads:[null,{status:'closed',aircraftIds:['001','001'],managerReview:{approvalUntil:'2027-01-01'}},{status:'closed',rows:'invalid',managerReview:null}]});
  const rows=ids['permit-tracking-table'].all('tbody')[0].all('tr');
  assert.equal(rows.length,2);
});
console.log(passed+'/'+passed+' passed (DOM doubles, not visual rendering)');
