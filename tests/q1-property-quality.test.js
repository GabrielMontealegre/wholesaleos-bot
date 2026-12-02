'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const quality=require('../modules/leads/property-quality'),ops=require('../modules/research/operational-lead-eligibility');
const base={id:'proof',address:'100 Test St, Example City, TX 75001',city:'Example City',state:'TX',zip:'75001',source_url:'https://county.example.gov/notices/fixture.pdf',source_kind:'official_public_record',source_structured_address_verified:true,source_proof_text:'Property address: 100 Test St, Example City, TX 75001.'};
assert.equal(quality.classify(base).status,'verified');
const plausible={...base,id:'plausible',source_structured_address_verified:false};
assert.equal(quality.classify(plausible).status,'plausible');
const blocked=[{...base,id:'missing',address:''},{...base,id:'heading',address:'Column2'},
 {...base,id:'calendar',address:'2026 Trustee sale notice calendar'},
 {...base,id:'case',address:'Case 1234 probate docket lookup'},
 {...base,id:'locality',address:'100 Test St',city:'',state:'',zip:''},
 {...base,id:'venue',property_address_origin:'sale_venue'},
 {...base,id:'source-role',source_proof_text:'Sale venue: 100 Test St, Example City, TX 75001.'},
 {...base,id:'marked',test:true},{...base,id:'generated',source_kind:'auto_generated'},
 {...base,id:'markup',address:'100 Test St <img onerror=bad()>',property_quality:{status:'verified',rank:0}}];
for(const row of blocked){const value=quality.classify(row);assert.equal(value.status,'blocked',row.id);assert(value.reason_text);assert.equal(value.not_property_proof,true);}
assert.equal(quality.classify({...base,owner_name:'Column2',id:'Column2'}).status,'verified','unrelated import-like labels do not erase real property evidence');
assert.equal(quality.classify({...base,property_quality:{status:'blocked'}}).status,'verified','derived quality never vetoes raw source proof');
assert.equal(quality.classify({...base,source_structured_address_verified:'true'}).status,'plausible');
const mixed={...base,property_address:base.address,address:'Case 1234 probate docket lookup'};
const mixedQuality=quality.classify(mixed);assert.equal(mixedQuality.status,'verified');assert.equal(mixedQuality.reported_address,base.address);assert.equal(mixedQuality.address_origin,'property_address');
for(const field of ['source_structured_address_verified','source_proof_text','source_url']){
 const inherited=Object.assign(Object.create({[field]:base[field]}),base);delete inherited[field];
 assert.equal(quality.classify(inherited).status,'plausible','inherited '+field+' is not source proof');
}
const addressEvidence=require('../modules/research/property-address-evidence');
for(let pass=0;pass<3;pass++)for(const label of ['Trustee address','Mortgage servicer address','Mortgagee address','Mail to','Sale venue','Auction location']){
 const recovered=addressEvidence.extractPropertyAddressEvidence(label+': Property Address: 2023 100 Test St, Example City, TX 75001.');
 assert.equal(recovered.subject_address,'',label+' non-property guard remains stateless');
}
const html=fs.readFileSync(path.join(__dirname,'../dashboard/index.html'),'utf8'),helperStart=html.indexOf('function leadQueueRawPropertyAddress('),helperEnd=html.indexOf('function leadQueueState(',helperStart);
const browser={};vm.runInNewContext(html.slice(helperStart,helperEnd),browser);
assert.equal(browser.leadQueueAddress(mixed),base.address);assert.equal(mixed.address,'Case 1234 probate docket lookup');
const rows=[...blocked,plausible,base],before=JSON.stringify(rows),authority=rows.map(row=>ops.classify(row));
const old={fetch:global.fetch,now:Date.now,write:fs.writeFileSync};let effects=0;
function deny(){effects++;throw Error('pure projection side effect');}
try{global.fetch=deny;Date.now=deny;fs.writeFileSync=deny;const counts=quality.counts(rows);assert.equal(counts.total,12);assert.equal(counts.verified,1);assert.equal(counts.plausible,1);assert.equal(counts.blocked,10);assert.equal(Object.values(counts.reasons).reduce((a,b)=>a+b,0),10);}finally{global.fetch=old.fetch;Date.now=old.now;fs.writeFileSync=old.write;}
assert.equal(ops.verifiedPropertyAddress({...base,source_kind:'auto_generated'}),false);
assert.equal(effects,0);assert.equal(JSON.stringify(rows),before);assert.deepEqual(rows.map(row=>ops.classify(row)),authority);
const source=fs.readFileSync(path.join(__dirname,'../server.js'),'utf8'),start=source.indexOf("app.get('/api/leads',"),end=source.indexOf('\n});',start)+4;
let handler;
const context={require:require('node:module').createRequire(path.join(__dirname,'../server.js')),app:{get:(_url,fn)=>{handler=fn;}},db:{getLeads:()=>rows},
 classifyLeadQualityForList:()=>({rank:0,flags:[]}),parseLeadListLimit:()=>2,parseLeadListOffset:()=>0,
 withLeadIntelligence:row=>row,sanitizeLeadForList:row=>({...row}),isDallasLeadForList:()=>false,isDallasSheriffTaxSaleLeadForList:()=>false,
 contactSummaryAuthorized:()=>false,operationalLeads:ops,buildLeadIntakeStatus:()=>({}),console:{error(){throw Error('route failed');}}};
vm.runInNewContext(source.slice(start,end),context);
let response;handler({query:{sort:'newest',limit:'2'}},{json:value=>{response=value;},status(){throw Error('unexpected status');}});
assert.deepEqual(Array.from(response.leads,row=>row.id),['proof','plausible'],'quality precedes paging, not only client sorting');
assert.equal(response.totalAll,12);assert.equal(response.totalFiltered,12);assert.equal(response.property_quality_counts.blocked,10);assert.equal(response.has_more,true);
assert.equal(JSON.stringify(rows),before);
console.log('Q1 plausible vs source-proved vs retained blocked, missing/heading/case/date-text/venue/test/forged/stale negatives, full counts and pre-page ordering, unchanged authority and zero network/clock/writes PASS');
