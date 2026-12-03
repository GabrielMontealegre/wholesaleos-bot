'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),express=require('express');
const order=require('../modules/leads/acquisition-order'),quality=require('../modules/leads/property-quality'),review=require('../modules/leads/notice-review'),ops=require('../modules/research/operational-lead-eligibility');
const now='2026-12-03T12:00:00.000Z',today='2026-12-03';
const notice={id:'verified-one',address:'100 Test St, Example City, TX 75001',city:'Example City',county:'Example',state:'TX',zip:'75001',source_kind:'official_public_record',source_family:'trustee_sale',source_url:'https://county.example.gov/notices/fixture.pdf',source_row_reference:'Page 1 row 2',source_structured_address_verified:true,captured_at:'2026-12-02T12:00:00.000Z',source_proof_text:'Trustee sale notice. Property address: 100 Test St, Example City, TX 75001.',owner_clue:'Example Owner',status:'New Lead'};
const buyer={id:'fixture-buyer',name:'Example Investor',verified:true,verified_by:'fixture-admin',verified_at:'2026-12-02T12:00:00.000Z',source_url:'https://company.example.test/buy-box',status:'Active',states:['TX']};
const raw={...notice,source_family:'socrata_extra',source_proof_text:'Property address: 100 Test St, Example City, TX 75001.',acquisition_order:{rank:0,reason:'distress_in_market'},notice_review:{eligible:true}};
const plausible={...notice,id:'plausible-one',source_structured_address_verified:false};
const rows=[...Array.from({length:320},(_,i)=>({...raw,id:'raw-'+i})),plausible,{...notice,id:'verified-two'},notice,{...plausible,id:'plausible-two'}];
const expected=['verified-two','verified-one','plausible-one','plausible-two'];
const before=JSON.stringify(rows),authorities=rows.map(row=>ops.classify(row));
assert.equal(quality.classify(plausible).status,'plausible');assert.equal(quality.classify(notice).status,'verified');
const projected=order.project(rows,[buyer],{now});
assert.deepEqual(projected.ordered.slice(0,4).map(row=>row.id),expected,'all confirmed notices precede every raw parcel, verified notices first');
assert.equal(projected.ordered.length,324);assert.equal(projected.counts.total,324);assert.equal(projected.counts.research,320);assert.equal(projected.counts.property_review,2);
assert.equal(Object.values(projected.counts.reasons).reduce((sum,n)=>sum+n,0),324);
assert.deepEqual(order.project(rows,[],{now}).ordered.slice(0,4).map(row=>row.id),expected,'verified notices stay first even without active buyer markets');
const crypto=require('node:crypto'),original={fetch:global.fetch,now:Date.now,write:fs.writeFileSync,hash:crypto.createHash};let effects=0;
try{global.fetch=Date.now=fs.writeFileSync=crypto.createHash=()=>{effects++;throw Error('side effect');};order.project(rows,[buyer],{now});}
finally{global.fetch=original.fetch;Date.now=original.now;fs.writeFileSync=original.write;crypto.createHash=original.hash;}
assert.equal(effects,0,'ordering has no network, ambient clock, writes or hashes');
const state=projected.byLead.get(plausible);assert.equal(state.reason,'property_unconfirmed');assert.match(state.reason_text,/verify.*address/i);assert.equal(state.not_lead_evidence,true);assert.equal(state.not_contact_permission,true);
assert.equal(review.project(rows,[buyer],{now,today}).byLead.get(plausible).eligible,false,'ordering never grants workable/contact permission');
for(const patch of [{source_proof_url:'https://other.example.gov/fixture.pdf'},{captured_at:'2027-01-01T00:00:00.000Z'},{source_row_reference:''},{source_url:'https://county.example.gov/'},{test:true}]){
 const forged={...plausible,...patch,acquisition_order:{rank:0,reason:'distress_in_market'}};
 const result=order.project([raw,forged],[buyer],{now});assert.equal(result.ordered[0],raw,'unconfirmed/blocked source cannot jump ahead of raw rows');
}
const browser={APP:{leads:[],isAdmin:true,_workableNoticeOnly:false},noticeReviewActorKey:()=> 'fixture-admin',leadQueuePropertyQuality:quality.classify,URL,WeakMap};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../dashboard/wos-notice-review.js'),'utf8'),browser);
function adopt(modelRows){browser.APP.leads=modelRows;browser.wosNoticeReview.adopt({actor:'fixture-admin',rows:modelRows,version:1,mode:false,available:true,now});}
const dto=rows.map(row=>({...row,acquisition_order:{version:1,...projected.byLead.get(row)}}));adopt(dto);
assert.deepEqual(dto.slice().sort(browser.wosNoticeReview.compare).slice(0,4).map(row=>row.id),expected,'browser re-sort preserves server notice group');
assert.equal(browser.wosNoticeReview.read(dto[320]).eligible,false);assert.match(browser.wosNoticeReview.reason(dto[320]),/verify.*address/i);
const copied={...dto[320]};assert.equal(browser.wosNoticeReview.read(copied),null,'copied cache never becomes current evidence');
dto[320].source_proof_url='https://other.example.gov/fixture.pdf';assert.equal(browser.wosNoticeReview.read(dto[320]),null,'source change invalidates current response');
const source=fs.readFileSync(path.join(__dirname,'../server.js'),'utf8'),start=source.indexOf("app.get('/api/leads',"),end=source.indexOf('\n});',start)+4;
let handler;const context={require:require('node:module').createRequire(path.join(__dirname,'../server.js')),app:{get:(_url,fn)=>{handler=fn;}},Date:class extends Date{constructor(value){super(arguments.length?value:now);}},db:{getLeads:()=>rows,readDBStrict:()=>({buyers:[buyer]})},
 classifyLeadQualityForList:row=>({rank:0,flags:[],property_quality:quality.classify(row)}),parseLeadListLimit:value=>Number(value||300),parseLeadListOffset:value=>Number(value||0),withLeadIntelligence:row=>row,sanitizeLeadForList:row=>({...row}),isDallasLeadForList:()=>false,isDallasSheriffTaxSaleLeadForList:()=>false,safeLeadListValue:value=>value,leadContactBrief:require('../modules/research/lead-contact-brief'),contactSummaryAuthorized:()=>true,operationalLeads:ops,buildLeadIntakeStatus:()=>({}),leadLocationFacets:{counts:()=>[],selection:query=>query,matches:()=>true},console:{error(){}}};
vm.runInNewContext(source.slice(start,end),context);const app=express();app.get('/api/leads',handler);
(async()=>{
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));}),origin='http://127.0.0.1:'+server.address().port;
 try{
  const response=await fetch(origin+'/api/leads?limit=300&sort=priority');assert.equal(response.status,200);const body=await response.json();
  assert.deepEqual(body.leads.slice(0,4).map(row=>row.id),expected);assert.equal(body.leads.length,300);assert.equal(body.totalAll,324);assert.equal(body.totalFiltered,324);assert.equal(body.acquisition_order_counts.total,324);assert.equal(body.has_more,true);
  assert.equal(body.property_quality_counts.plausible,2);assert.equal(body.notice_review_counts.workable,2);
  assert(body.leads.filter(row=>row.id.startsWith('plausible')).every(row=>row.property_quality.status==='plausible'&&row.notice_review.eligible===false));
  const page2=await(await fetch(origin+'/api/leads?limit=300&offset=300')).json();assert.equal(page2.leads.length,24);assert(page2.leads.every(row=>row.id.startsWith('raw-')));
  const only=await(await fetch(origin+'/api/leads?workable_notice=1')).json();assert.deepEqual(only.leads.map(row=>row.id),expected.slice(0,2));assert.equal(only.notice_review_counts.total,324);
  assert.equal(JSON.stringify(rows),before);assert.deepEqual(rows.map(row=>ops.classify(row)),authorities);
  console.log('Q2 ranking: actual API page1 and browser sort verified2/plausible2 before320raw,324 retained/counts, no contact/property promotion, forged/copy/wrong-origin/future/missing negatives PASS');
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
