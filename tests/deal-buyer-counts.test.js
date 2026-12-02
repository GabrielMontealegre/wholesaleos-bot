'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), https = require('node:https');
const { now, buyer, deal, canonical, file, options } = require('./helpers/deal-buyer-counts-fixture');
const counts = require('../modules/buyers/deal-buyer-counts');
const adapter = require('../modules/records/assistant-buyer-counts');
const { projectFollowUpV3 } = require('../modules/records/assistant-follow-up-v3');
const { projectContactReadiness } = require('../modules/records/assistant-contact-readiness');
const { handoffForRow } = require('../modules/records/assistant-contact-handoff');
const money = require('../modules/records/assistant-money-view');
const snapshots = require('../modules/records/assistant-snapshot');
const reader = require('../dashboard/workspace/assistant-follow-up-reader'), model = require('../dashboard/workspace/assistant-model');
const today = now.slice(0, 10), project = (d, buyers) => counts.project(d, buyers, { today });
const initial = project(deal(), [buyer()]);
assert.equal(initial.fit, 1); assert.equal(initial.proof_of_funds, 1);
assert.equal(initial.signed, null); assert.equal(initial.picked, null);
assert.equal(initial.signed_reason, 'not_tracked'); assert.equal(initial.picked_reason, 'not_tracked');
assert.throws(() => counts.project(deal(), [], { today: '2026-02-30' }), /buyer_counts_clock_invalid/);
// Five synthetic deal spot checks, with no real exports or provider requests.
for (const [d, fit, unknown] of [[deal(),1,0],[deal({state:'CA'}),0,0],[deal({state:''}),0,1],[deal({asking_price:null}),0,1],[deal({city:'Other city',county:''}),0,0]]) {
  const result = project(d, [buyer()]); assert.equal(result.fit, fit); assert.equal(result.unknown, unknown);
}
for (const change of [b=>{b.do_not_contact=true;},b=>{b.removed=true;},b=>{b.refused=true;},b=>{b.deleted=true;},b=>{b.deleted_at=now;},b=>{b.assistant_find.status='do_not_contact';},b=>{b.assistant_find.approval='rejected';}]) {
  const b=buyer(); change(b); assert.equal(project(deal(),[b]).fit,0);
  assert.equal(project(deal(),[buyer(),b]).fit,0,'Restricted duplicate wins');
}
for (const profile of [{funding:['hard_money'],pof_date:today},{funding:['dscr'],pof_date:today},{funding:['lender_preapproval'],pof_date:today},{funding:['cash'],pof_date:'2026-08-30'},{funding:['cash'],pof_date:'2026-11-30'},{funding:['cash'],pof_date:'2026-02-30'},{funding:['cash']}]) {
  const b=buyer();b.assistant_find.strategy_profile=profile;const result=project(deal(),[b]);assert.equal(result.fit,1);assert.equal(result.proof_of_funds,0);
}
const boundary=buyer();boundary.assistant_find.strategy_profile.pof_date='2026-08-31';assert.equal(project(deal(),[boundary]).proof_of_funds,1);
assert.equal(project(deal(),[buyer(),structuredClone(buyer())]).fit,1);
const conflict=buyer();conflict.assistant_find.buy_box.price_max=90000;assert.equal(project(deal(),[buyer(),conflict]).unknown,1);
const incomplete=buyer();delete incomplete.assistant_find.buy_box.price_max;delete incomplete.assistant_find.buy_box.price_min;assert.equal(project(deal(),[incomplete]).unknown,1);
const identities=Array.from({length:6},(_,i)=>buyer('buyer-'+i,{company:'Same reported company'}));
identities[0].assistant_find.strategy_profile.pof_date='2026-01-01';
const ordered=project(deal(),identities);assert.equal(ordered.fit,6,'No invented company identity');
assert.deepEqual(ordered.best_fits,identities.slice(1,5).map(b=>b.name));assert.deepEqual(project(deal(),identities.slice().reverse()),ordered);
assert.equal(ordered.company_dedupe,'not_tracked');assert.equal(ordered.trust_rank,'not_tracked');

const store=canonical(), snapshot=file(), before=JSON.stringify(store);
const receiptStore=snapshots.appendSnapshot(store,Buffer.from(JSON.stringify(snapshot)),options);
const latest=snapshots.latestSnapshot(receiptStore,options), preview={...projectFollowUpV3(latest.snapshot,{now}),snapshot_id:latest.id};
const readiness=projectContactReadiness(preview.rows,store,{now,exported_at:snapshot.exported_at,operatorId:options.operatorId,canReadRecords:true});
const rows=preview.rows.map((row,i)=>({...row,contact_readiness:readiness[i]}));
const authorities=rows.map(row=>({row:structuredClone(row),handoff:handoffForRow(row,store)}));
const priorMoney=money.projectRows(rows,store,{now,receipt:latest,operatorId:options.operatorId,canReadMoney:true});
function adapt(db=store, settings={}) { return adapter.projectRows(rows,db,{now,operatorId:options.operatorId,canReadBuyers:true,...settings}); }
const projected=adapt();assert.equal(projected[0].buyer_counts.fit,2);assert.equal(projected[0].buyer_counts.proof_of_funds,1);
assert.deepEqual(projected.map(({buyer_counts,...row})=>row),rows);
assert.deepEqual(projected.map(row=>({row:(({buyer_counts,...r})=>r)(row),handoff:handoffForRow(row,store)})),authorities);
assert.deepEqual(money.projectRows(projected,store,{now,receipt:latest,operatorId:options.operatorId,canReadMoney:true}),priorMoney);
const noBuyerData=structuredClone(store);delete noBuyerData.buyers;assert.strictEqual(adapt(noBuyerData),rows,'Old DTO stays unchanged');
for(const settings of [{canReadBuyers:false},{canReadBuyers:'true'},{operatorId:'missing'}]) {const result=adapt(store,settings)[0].buyer_counts;assert.equal(result.available,false);assert.deepEqual(result.best_fits,[]);assert.equal(result.fit,null);}
for(const edit of [db=>{db.users=[];},db=>{db.users.push({...db.users[0]});},db=>{db.reviewed_deals=[];},db=>{db.reviewed_deals.push({...db.reviewed_deals[0]});},db=>{db.reviewed_deals[0].deal_kind='jv';}]) {const db=structuredClone(store);edit(db);const value=adapt(db)[0].buyer_counts;assert.equal(value.available,false);assert.equal(value.fit,null);assert.deepEqual(value.best_fits,[]);}
const reply={ok:true,now,latest:{...latest,snapshot:{...latest.snapshot,properties:rows.map(r=>r.property)}},follow_up_v3:{...preview,rows:projected},v3_requires_signed_session:false,capabilities:{can_import_v3:true,supported_versions:[1,2,3]}};
assert.equal(reader.read(reply,model).follow_up_v3.rows[0].buyer_counts.fit,2);
for(const edit of [c=>{c.signed=0;},c=>{c.picked=0;},c=>{c.fit=-1;},c=>{c.fit=1.5;},c=>{c.proof_of_funds=3;},c=>{c.as_of='2026-11-30';},c=>{c.extra=true;},c=>{c.best_fits=Array(5).fill('masked');},c=>{c.available=false;},c=>{c.source_kind='verified';}]) {const body=structuredClone(reply);edit(body.follow_up_v3.rows[0].buyer_counts);assert.throws(()=>reader.read(body,model),/assistant_follow_up_read_invalid/);}
const unbound=structuredClone(reply);delete unbound.follow_up_v3.rows[0].property.record_binding;unbound.latest.snapshot.properties=unbound.follow_up_v3.rows.map(r=>r.property);assert.throws(()=>reader.read(unbound,model));
const spies=[[Date,'now'],[globalThis,'fetch'],[http,'get'],[http,'request'],[https,'get'],[https,'request'],[fs,'readFileSync'],[fs,'writeFileSync'],[fs,'appendFileSync']].map(([object,key])=>({object,key,original:object[key]}));
try{for(const s of spies)s.object[s.key]=()=>{throw Error('Impure access '+s.key);};assert.deepEqual(project(deal(),identities),ordered);assert.deepEqual(adapt(),projected);assert.equal(JSON.stringify(store),before);}finally{for(const s of spies)s.object[s.key]=s.original;}
console.log('buyer evidence counts: five synthetic deals, fit reuse, restrictions/dedupe, cash POF90d/future/lender exclusions, null signed/picked, auth/visibility/reader and authority invariance/no network-clock-file-write PASS');
