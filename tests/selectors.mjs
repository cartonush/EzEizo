// Isolated synthetic records, no production access.
import assert from "node:assert/strict";
import {filterIssues, unitHistory, componentHistory} from "../Metis/fault-taxonomy.js";
globalThis.document={addEventListener(){}};
const {attendanceGroups}=await import("../Metis/attendance.js");
import {periodFor,keyHistoryByAircraft,validateRows} from "../keys/data.js";
let count=0;
function test(name, fn){fn(); count++; console.log("PASS",name);}
test("date filters use Israel calendar date",()=>{ const a={createdAt:"2026-12-29T22:30:00Z",status:"open"}; assert.deepEqual(filterIssues([null,a],{mode:"date",from:"2026-12-30",to:"2026-12-30"}),[a]); });
test("invalid and reversed date filters fail closed",()=>{const a={createdAt:"2026-12-29"}; for(const options of [{from:"2026-02-30"},{from:"bad"},{from:"2026-12-30",to:"2026-12-29"}]) assert.deepEqual(filterIssues([a],{mode:"date",...options}),[]);});
test("manual history includes details, skips malformed rows",()=>{const a={manualPaper:true,manualDetails:{removed:[null,{serial:"007",name:"sample"}],installed:{broken:true}}}; assert.equal(unitHistory([null,a],"007").length,1); assert.equal(componentHistory([a],"sample").length,1);});
test("attendance accepts legacy numeric fields and null entries",()=>{const a={name:123,serviceType:"חובה",department:5};const b={name:"Test",serviceType:"חובה",department:5};assert.equal(attendanceGroups([null,a,b])[0].people.length,2);});
test("strict dates reject impossible date and huge strings",()=>{for(const date of ["2026-02-30","999999999999-02-01",null]) assert.throws(()=>periodFor(date),/תאריך אינו תקין/);assert.equal(periodFor("2026-12-30").next,"01/27");});
test("history ignores malformed rows and retains leading zero",()=>{const history=keyHistoryByAircraft([null,{status:"closed",completedAt:"2026-12-30",rows:[null,{aircraft:"001",blue:true}],work:{aircraft:[null,{blueDone:true}]}}]);assert.equal(history.size,1);assert.equal(history.get("001").blue.completedAt,"2026-12-30");});
test("invalid table data returns validation message",()=>{assert.ok(validateRows(null,[],"test"));assert.ok(validateRows([null],[{key:"a",label:"test"}],"test"));});
console.log(count+"/7 passed");
