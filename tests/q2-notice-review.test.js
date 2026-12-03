'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const review=require('../modules/leads/notice-review'),acquisition=require('../modules/leads/acquisition-order'),quality=require('../modules/leads/property-quality'),ops=require('../modules/research/operational-lead-eligibility');
const now='2026-12-03T12:00:00.000Z',today='2026-12-03';
const lead={id:'fixture-notice',address:'100 Test St, Example City, TX 75001',city:'Example City',county:'Example',state:'TX',zip:'75001',source_kind:'official_public_record',source_family:'trustee_sale',source_url:'https://county.example.gov/notices/fixture.pdf',source_row_reference:'Page 1 row 2',source_structured_address_verified:true,captured_at:'2026-12-02T12:00:00.000Z',source_proof_text:'Trustee sale notice. Property address: 100 Test St, Example City, TX 75001.',owner_clue:'Example Owner',status:'New Lead'};
const buyer={id:'fixture-buyer',name:'Example Investor',verified:true,verified_by:'fixture-admin',verified_at:'2026-12-02T12:00:00.000Z',source_url:'https://company.example.test/buy-box',status:'Active',states:['TX']};
const state=(row,extra={})=>review.project([row],[buyer],{now,today,...extra}).byLead.get(row);
const unknown=state(lead);assert.equal(unknown.eligible,true);assert.equal(unknown.date_status,'unconfirmed');assert.match(unknown.caution,/not confirmed/);assert.equal(unknown.not_contact_permission,true);
assert(!Object.hasOwn(unknown,'owner'));assert(!Object.hasOwn(unknown,'phone'));assert(!Object.hasOwn(unknown,'call_href'));
for(const changed of [{phone:''},{amount_or_judgment:''},{sale_date_iso:'1999-01-01'},{lifecycle_status:{status:'SALE_PASSED',quarantined:true}},{do_not_call:true}])assert.equal(state({...lead,...changed}).eligible,true);
for(const changed of [{owner_clue:''},{owner_clue:'Unknown'},{owner_clue:'County of Example'},{owner_type:'bank'},
 {sale_outcome:'SOLD_TO_THIRD_PARTY'},{sale_outcome:'REVERTED_TO_LENDER'},{do_not_contact:true},{do_not_contact:'false'},
 {contact_workflow_outcome:'not_interested'},{archived:true},{status:'Dead'},{status:{}},{duplicate:true},{duplicate:'false'},
 {duplicate_of:'other'},{duplicate_of:{}},{id:''},{test:true},{property_address_origin:'sale_venue'},
 {source_proof_text:'Trustee sale notice. Sale venue: 100 Test St, Example City, TX 75001.'}])assert.equal(state({...lead,...changed}).eligible,false,JSON.stringify(changed));
const old={...lead,id:'fixture-past',source_proof_text:lead.source_proof_text+' Sale date: December 1, 2026.',sale_date:'December 1, 2026',sale_date_origin:'sale_date',sale_date_iso:'2099-01-01',lifecycle_status:{status:'FRESH'}};
const passed=state(old);assert.equal(passed.eligible,true);assert.equal(passed.mode,'status_check');assert.equal(passed.sale_date,'2026-12-01');assert.match(passed.caution,/confirm ownership/);
const upcoming={...lead,source_proof_text:lead.source_proof_text+' Sale date: December 9, 2026.',sale_date:'December 9, 2026',sale_date_origin:'sale_date',sale_date_iso:'1999-01-01',lifecycle_status:{status:'SALE_PASSED',quarantined:true}};
assert.equal(state(upcoming).mode,'review');assert.equal(state(upcoming).sale_date,'2026-12-09');
const ambiguous={...lead,source_proof_text:lead.source_proof_text+' Sale date: 10/06/2026.',sale_date:'10/06/2026',sale_date_origin:'sale_date',sale_date_iso:'2026-10-06'};
assert.equal(state(ambiguous).eligible,true);assert.equal(state(ambiguous).date_status,'unconfirmed');assert.equal(state(ambiguous).sale_date,null);
const rawWins={...upcoming,source_proof_text:lead.source_proof_text+' Sale date: 10/06/2026.',source_normalized:{raw_payload:{sale_date:'10/06/2026',sale_date_origin:'sale_date'}}};
assert.equal(state(rawWins).sale_date,null,'current raw ambiguity cannot be cleared by stored ISO/copies');
const nonSale={...lead,sale_date_raw:'December 1, 2026',sale_date_origin:'posted_at',source_proof_text:lead.source_proof_text+' Posted: December 1, 2026.'};
assert.equal(state(nonSale).sale_date,null,'posting time is not sale time');
assert.equal(state({...upcoming,source_normalized:{raw_payload:{source_url:'https://other.example.gov/notices/other.pdf',sale_date:'December 9, 2026'}}}).sale_date,null,'wrong-source raw payload cannot corroborate sale timing');
const gone={...upcoming,source_no_longer_listed:true};assert.equal(state(gone).mode,'status_check');assert.match(state(gone).caution,/no longer listed/);
const sameDay={...lead,source_proof_text:lead.source_proof_text+' Sale date: December 2, 2026.',sale_date:'December 2, 2026',sale_date_origin:'sale_date'};
assert.equal(state(sameDay,{now:'2026-12-03T06:00:00.000Z',today:'2026-12-02'}).mode,'review','only the injected backend day compares source dates');
assert.equal(state(lead,{allRows:[lead,{...lead,state:'GA'}]}).eligible,false,'a hidden-scope duplicate ID still blocks review');
const rows=[...Array.from({length:320},(_,i)=>({...lead,id:'raw-'+i,source_family:'socrata_extra',source_proof_text:'Property address: 100 Test St, Example City, TX 75001.'})),old,lead];
const before=JSON.stringify(rows),authority=rows.map(row=>ops.classify(row));
const properties=new Map(rows.map(row=>[row,quality.classify(row)])),base=acquisition.project(rows,[buyer],{now}),cached=acquisition.project(rows,[buyer],{now,properties});
assert.deepEqual(cached.counts,base.counts);assert.deepEqual(cached.ordered.map(row=>row.id),base.ordered.map(row=>row.id));
const spies={fetch:global.fetch,now:Date.now,write:fs.writeFileSync,hash:crypto.createHash};let effects=0;
let model;try{global.fetch=Date.now=fs.writeFileSync=crypto.createHash=()=>{effects++;throw Error('effect');};model=review.project(rows,[buyer],{now,today,properties});}
finally{global.fetch=spies.fetch;Date.now=spies.now;fs.writeFileSync=spies.write;crypto.createHash=spies.hash;}
assert.equal(effects,0);assert.equal(model.counts.total,322);assert.equal(model.counts.workable,2);assert.equal(model.counts.status_check,1);assert.equal(model.counts.blocked,320);
assert.deepEqual(model.ordered.slice(0,2).map(row=>row.id),[old.id,lead.id]);assert.equal(model.ordered.length,322);
assert.equal(JSON.stringify(rows),before);assert.deepEqual(rows.map(row=>ops.classify(row)),authority);
assert.throws(()=>review.project(rows,[buyer],{now,today:'2026-02-30'}),/day_invalid/);
console.log('Q2 notice review: source-bound market priority, retained whole-scope counts, owner/institution/refusal/identity/duplicate gates, no phone/amount/date gate, raw-vs-cached date authority, status-check cautions, cached canonical per-request properties and zero effects PASS');
async function loaderCompatibility(){
 const vm=require('node:vm'),path=require('node:path'),source=fs.readFileSync(path.join(__dirname,'../dashboard/index.html'),'utf8');
 const start=source.indexOf('loadLeadsFromAPI=async function(options)'),end=source.indexOf('\n};',start)+3;
 const helper=source.match(/function leadCountOrFallback\(\) \{[\s\S]*?\n\}/)[0];let reads=0;
 const run=vm.createContext({APP:{leads:[],page:'leads'},window:{},console:{error(){}},buildLeadApiUrl:()=>'/api/leads',updateLeadsBadge(){},leadQueueRenderWhenStable(){},
  fetch:async url=>{reads++;return {ok:true,json:async()=>url==='/api/buyers'?{buyers:[]}:{leads:[],totalAll:7,totalFiltered:0}};}});
 vm.runInContext(helper+'\n'+source.slice(start,end),run);await run.loadLeadsFromAPI({});
 assert.equal(run.APP._leadsTotalAll,7);assert.equal(run.APP._leadsTotalFiltered,0);assert.equal(run.APP.leads.length,0);
 const before=reads;run.APP._workableNoticeOnly=true;await run.loadLeadsFromAPI({});
 assert.equal(reads,before,'missing review helper cannot initiate a private read');assert.match(run.APP._leadsError,/review unavailable/i);
 console.log('Q2 actual isolated loader: legacy zero counts without optional review helpers; private mode fails closed before fetch PASS');
}
loaderCompatibility().catch(error=>{console.error(error.stack);process.exitCode=1;});
