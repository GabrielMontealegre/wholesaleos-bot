'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const order=require('../modules/leads/acquisition-order'),ops=require('../modules/research/operational-lead-eligibility');
const now='2026-12-03T00:00:00.000Z';
const notice={id:'fixture-notice',address:'100 Test St, Example City, TX 75001',city:'Example City',county:'Example',state:'TX',zip:'75001',
 source_kind:'official_public_record',source_family:'trustee_sale',source_url:'https://county.example.gov/notices/fixture.pdf',source_row_reference:'Page 1 row 2',
 source_structured_address_verified:true,captured_at:'2026-12-02T12:00:00.000Z',source_proof_text:'Trustee sale notice. Property address: 100 Test St, Example City, TX 75001.',owner_name:'Example Owner'};
const buyer={id:'fixture-buyer',name:'Example Investor',verified:true,verified_by:'fixture-admin',verified_at:'2026-12-02T12:00:00.000Z',source_url:'https://company.example.test/buy-box',status:'Active',states:['TX'],buyTypes:['SFR'],maxPrice:1};
const raw={...notice,id:'fixture-raw',source_family:'socrata_extra',source_proof_text:'Property address: 100 Test St, Example City, TX 75001.',hot_score:999999,acquisition_order:{rank:0,reason:'distress_in_market'}};
const other={...notice,id:'fixture-other',state:'GA',address:'200 Sample St, Example City, GA 30301',zip:'30301',source_proof_text:'Foreclosure notice. Property address: 200 Sample St, Example City, GA 30301.'};
const rows=[raw,other,notice],before=JSON.stringify(rows),authorities=rows.map(row=>ops.classify(row));
let projected=order.project(rows,[buyer],{now});
assert.deepEqual(projected.ordered.map(row=>row.id),['fixture-notice','fixture-other','fixture-raw']);
assert.equal(projected.counts.total,3);assert.equal(projected.counts.in_market,1);assert.equal(projected.counts.outside_market,1);assert.equal(projected.counts.research,1);
assert.equal(projected.ordered[0],notice);assert.equal(projected.byLead.get(raw).reason,'no_distress');
assert.equal(order.classify(notice,{buyers:[buyer],now}).reason,'distress_in_market','market coverage ignores type/price, never full buyer fit or commitment');
const both=[buyer,{...buyer,id:'fixture-other-buyer',states:['GA']}];
assert.equal(order.project(rows,both,{now}).counts.in_market,2);
const batch=[...Array.from({length:320},(_,i)=>({...raw,id:'fixture-raw-'+i})),other,notice];
const batchView=order.project(batch,both,{now});
assert.deepEqual(batchView.ordered.slice(0,2).map(row=>row.id),['fixture-other','fixture-notice']);
assert.equal(batchView.ordered.slice(0,300).length,300);assert.equal(batchView.counts.total,322);assert.equal(batchView.counts.research,320);assert.equal(batchView.ordered.length,322);
for(const changed of [
 {source_family:'constructor'},{source_family:'__proto__'},{source_family:'toString'},
 {source_family:'trustee_sale',distress_source_kind:'tax_sale'},
 {source_proof_text:'Property address: 100 Test St, Example City, TX 75001.'},
 {source_proof_text:'Trustee sale notice. Property address: 900 Other St, Example City, TX 75001.'},
 {source_row_reference:''},{captured_at:''},{captured_at:'2027-01-01T00:00:00Z'},
 {captured_at:'2026-02-30T00:00:00Z'},{source_url:'https://county.example.gov/'},
 {source_url:'https://user:secret@county.example.gov/notices/fixture.pdf'},
 {source_proof_url:'https://other.example.gov/notices/other.pdf'},{source_structured_address_verified:'true'},
 {test:true},{property_address_origin:'sale_venue'},{source_kind:'auto_generated'},
 {source_id:'tx_dallas_foreclosure_notice_dallas_tx_publicsearch_us'}
])assert.notEqual(order.classify({...notice,...changed},{buyers:[buyer],now}).rank,0,JSON.stringify(changed));
for(const changed of [{test:true},{synthetic_test_data:true},{verified:false},{status:'Inactive'},
 {assistant_find:{approval:'pending',classification:'end_buyer',states:['TX']}},
 {assistant_find:{approval:'approved',classification:'wholesaler',states:['TX']}}]){
 const state=order.classify(notice,{buyers:[{...buyer,...changed}],now});assert.notEqual(state.rank,0,JSON.stringify(changed));
}
assert.equal(order.classify(notice,{buyers:[],now}).reason,'distress_market_unknown');
for(const changed of [{states:'TX'},{cities:'Example City'},{states:['TX',null]},{states:[],cities:[]},
 {assistant_find:{approval:'approved',classification:'end_buyer',states:'TX'}},
 {assistant_find:{approval:'approved',classification:'end_buyer',buy_box:{state:'TX',areas:'Example City'}}}]){
 assert.notEqual(order.classify(notice,{buyers:[{...buyer,...changed}],now}).rank,0,'malformed or empty geography cannot broaden coverage');
}
assert.equal(order.classify({...notice,sale_date:'10/06/2026',sale_date_iso:'2099-01-01',phone:'',amount_owed:''},{buyers:[buyer],now}).rank,0,'sale/contact/money authority is independent of this ordering');
const marked=[...rows,{...notice,id:'fixture-blocked',test:true}],retained=order.project(marked,[buyer],{now});
assert.equal(retained.counts.total,4);assert.equal(retained.ordered.length,4);assert.equal(retained.ordered.at(-1).id,'fixture-blocked');assert.equal(retained.counts.property_review,1);
assert.equal(Object.values(retained.counts.reasons).reduce((a,b)=>a+b,0),4);
let getter=0;const hostile={...notice};Object.defineProperty(hostile,'source_proof_text',{get(){getter++;throw Error('accessor');}});
assert.equal(order.classify(hostile,{buyers:[buyer],now}).rank,4);assert.equal(getter,0);
assert.equal(order.classify(Object.assign(Object.create({source_family:'trustee_sale'}),notice),{buyers:[buyer],now}).rank,4);
const hostileBuyer={...buyer,assistant_find:{}};Object.defineProperty(hostileBuyer.assistant_find,'approval',{get(){getter++;throw Error('accessor');}});
assert.notEqual(order.classify(notice,{buyers:[hostileBuyer],now}).rank,0);assert.equal(getter,0);
for(const unsupported of [()=>{},Symbol('fixture'),1n,NaN,Infinity]){
 assert.notEqual(order.classify(notice,{buyers:[{...buyer,verified_by:unsupported}],now}).rank,0,'unsupported data types cannot establish buyer geography');
}
let coerced=0;const custom={toString(){coerced++;return 'fixture-admin';}};
assert.notEqual(order.classify(notice,{buyers:[{...buyer,verified_by:custom}],now}).rank,0);assert.equal(coerced,0);
const symbolic={[Symbol.toPrimitive](){coerced++;return 'fixture-admin';}};
assert.notEqual(order.classify(notice,{buyers:[{...buyer,verified_by:symbolic}],now}).rank,0);assert.equal(coerced,0);
assert.notEqual(order.classify(notice,{buyers:[{...buyer,verified_by:Object.create(null)}],now}).rank,0);
assert.equal(order.classify({...notice,city:Object.create(null)},{buyers:[buyer],now}).reason,'market_location_unconfirmed');
assert.equal(order.classify({...notice,state:'GA'},{buyers:both,now}).reason,'market_location_unconfirmed','raw aliases cannot contradict the source-bound address');
assert.equal(order.classify({...notice,city:'Other City'},{buyers:[buyer],now}).reason,'market_location_unconfirmed');
assert.equal(order.classify({...notice,zip:'30301'},{buyers:[buyer],now}).reason,'market_location_unconfirmed');
const areaBuyer={...buyer,states:[],cities:['Other City']};
assert.notEqual(order.classify({...notice,market:{city:'Other City',state:'GA'}},{buyers:[areaBuyer],now}).rank,0,'cached market aliases never provide current geography');
const profile=require('../modules/sources/distress-list-profiles').profileForSourceId('tx_dallas_foreclosure_notice_dallas_tx_publicsearch_us');
const registered={...notice,source_id:profile.source_id,source_url:profile.source_url+'doc/fixture-1234',county:profile.county};
const countyBuyer={...buyer,cities:[profile.county]};
assert.equal(order.classify(registered,{buyers:[countyBuyer],now}).rank,0,'a compatible registered source supplies county scope');
assert.notEqual(order.classify({...notice,county:profile.county},{buyers:[countyBuyer],now}).rank,0,'unbound county metadata cannot establish an area match');
assert.notEqual(order.classify({...registered,county:'Other County'},{buyers:[countyBuyer],now}).rank,0);
const crypto=require('node:crypto'),old={fetch:global.fetch,now:Date.now,write:fs.writeFileSync,hash:crypto.createHash};let effects=0;
try{global.fetch=Date.now=fs.writeFileSync=crypto.createHash=()=>{effects++;throw Error('effect');};order.project(rows,[buyer],{now});}finally{global.fetch=old.fetch;Date.now=old.now;fs.writeFileSync=old.write;crypto.createHash=old.hash;}
assert.equal(effects,0);assert.equal(JSON.stringify(rows),before);assert.deepEqual(rows.map(row=>ops.classify(row)),authorities);
assert.throws(()=>order.project(rows,[buyer],{now:'2026-02-30T00:00:00Z'}),/clock_invalid/);
console.log('Q2 ordering building block: source-bound distress/active buyer geography before raw parcels, all rows/counts retained, forged/stale/wrong-origin/missing/fixture/approval refusal, unchanged contact/date/money authority and zero network/clock/writes PASS');
