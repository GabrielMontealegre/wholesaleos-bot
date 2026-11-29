'use strict';
const assert=require('node:assert/strict');
const {fixture}=require('./helpers/assistant-snapshot-fixture');
const {appendSnapshot,latestSnapshot}=require('../modules/records/assistant-snapshot');
const model=require('../dashboard/workspace/assistant-model');
const now='2026-10-26T15:00:00Z';
const data=fixture(),template=structuredClone(data.deals[0]);
data.deals=[];
for(const [id,stage,low,high] of [['unknown','dead',null,null],['zero','closed',0,0],['low','finding_buyer',0,100],['high','offer_out',1000,2000],['partial','under_contract',4000,null]]){
 const d=structuredClone(template);Object.assign(d,{id,stage});d.numbers.fee_estimate_low=low;d.numbers.fee_estimate_high=high;
 d.log=[{at:'2026-10-25',text:'Do not close from a reported label or a negated phrase: not interested in selling below asking.'},{at:'2026-10-26T12:00:00Z',text:'Synthetic latest entry.'}];data.deals.push(d);
}
for(const r of data.calls)r.deal='unknown';for(const r of data.texts)r.deal='unknown';for(const r of data.emails_waiting)r.deal='unknown';data.buyers[0].deals_sent=['unknown'];
const store=appendSnapshot({buyers:[],reviewed_deals:[]},Buffer.from(JSON.stringify(data)),{now,operatorId:'synthetic-owner',filename:'synthetic.json'});
const receipt=latestSnapshot(store,{now,operatorId:'synthetic-owner'}),before=JSON.stringify(receipt);
const rows=model.project(receipt).follow_up_review;
assert.deepEqual(rows.map(r=>r.deal.id),['high','low','partial','unknown','zero']);
assert.equal(rows.length,data.deals.length,'Every reported deal remains in review, including closed/dead and silent/low-price/no-buyer records');
assert(rows.every(r=>r.last_reported_entry.text==='Synthetic latest entry.'));
assert.equal(rows.find(r=>r.deal.id==='zero').reported_fee_floor,null,'Zero fee is not promoted to profit');
assert.equal(rows.find(r=>r.deal.id==='low').reported_fee_floor,0,'Explicit range lower bound zero is retained');
assert.equal(rows.find(r=>r.deal.id==='partial').reported_fee_floor,null,'Incomplete fee range is not ranked as complete');
assert(rows.every(r=>r.deal.provenance.reported===true));
assert(rows.every(r=>!Object.hasOwn(r,'due_on')&&!Object.hasOwn(r,'closed')&&!Object.hasOwn(r,'net_profit')),'No invented deadline, refusal or cost math');
assert.equal(JSON.stringify(receipt),before);assert.equal(store.buyers.length,0);assert.equal(store.reviewed_deals.length,0);
const duplicate=structuredClone(receipt);duplicate.snapshot.deals.push(duplicate.snapshot.deals[0]);assert.throws(()=>model.project(duplicate),/assistant_sheet_invalid/);
const sameName=structuredClone(receipt);sameName.snapshot.deals.forEach(d=>{d.name='Same reported name';d.source_file='deal-brains/same.md';});assert.equal(model.project(sameName).follow_up_review.length,5,'Names and source paths never become canonical property identity');
const missing=structuredClone(receipt);delete missing.snapshot.deals[0].numbers;assert.throws(()=>model.project(missing),/assistant_sheet_invalid/);
const forged=structuredClone(receipt);forged.source_kind='verified_property';assert.throws(()=>model.project(forged),/assistant_sheet_invalid/);
const future=structuredClone(receipt);future.snapshot.deals[0].log[0].at='2027-01-01';assert.throws(()=>model.project(future),/assistant_sheet_invalid/);
const fetchBefore=global.fetch,clockBefore=Date.now;
try{global.fetch=()=>{throw Error('network forbidden');};Date.now=()=>{throw Error('ambient clock forbidden');};assert.deepEqual(model.project(receipt).follow_up_review,rows);}
finally{global.fetch=fetchBefore;Date.now=clockBefore;}
console.log('assistant-follow-up-review: all reported stages retained, fee range order/unknown/zero, exact latest entry, nonidentity/forged/missing/future negatives and purity passed');
