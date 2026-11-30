'use strict';
const assert=require('node:assert/strict');
const snapshots=require('../modules/records/assistant-snapshot');
const {fixture}=require('./helpers/assistant-snapshot-v3-fixture');
const {projectFollowUpV3}=require('../modules/records/assistant-follow-up-v3');
const model=require('../dashboard/workspace/assistant-model');
const reader=require('../dashboard/workspace/assistant-follow-up-reader');
const now='2026-11-29T16:00:00Z',options={now,operatorId:'synthetic-owner',filename:'synthetic.json',allowV3:true};
function reply(input=fixture()){
 const store=snapshots.appendSnapshot({},Buffer.from(JSON.stringify(input)),options),latest=snapshots.latestSnapshot(store,options);
 const dto={...projectFollowUpV3(latest.snapshot,{now}),snapshot_id:latest.id};
 return JSON.parse(JSON.stringify({ok:true,now,latest:{...latest,snapshot:{...latest.snapshot,properties:dto.rows.map(r=>r.property)}},follow_up_v3:dto,v3_requires_signed_session:false,capabilities:{can_import:true,can_import_v3:true,supported_versions:[1,2,3]}}));
}
const body=reply(),before=JSON.stringify(body),view=reader.read(body,model);
assert.equal(view.follow_up_v3.rows[0].status,'refusal_reported');assert.equal(view.follow_up_review.length,fixture().deals.length,'571 review list retained');
assert.equal(Object.hasOwn(view,'decision_desk'),false,'New v3 rows never expose the v2 answer writer');
assert.equal(view.follow_up_v3.rows[0].contact_commands_allowed,false);assert.equal(JSON.stringify(body),before);
view.follow_up_v3.rows[0].property.label='Synthetic changed copy';assert.equal(JSON.stringify(body),before);
function bad(change){const b=structuredClone(body);change(b);assert.throws(()=>reader.read(b,model),/^Error: assistant_follow_up_read_invalid$/);}
bad(b=>{b.capabilities.can_import_v3='true';});bad(b=>{b.v3_requires_signed_session=true;});bad(b=>{b.follow_up_v3.snapshot_id='0'.repeat(64);});
bad(b=>{b.follow_up_v3.rows[0].contact_commands_allowed=true;});bad(b=>{b.follow_up_v3.rows[0].spread=500;});
bad(b=>{b.follow_up_v3.rows[0].property.owner.display='Forged actor';});bad(b=>{b.follow_up_v3.rows[0].status='upcoming';});
bad(b=>{b.follow_up_v3.rows.push(b.follow_up_v3.rows[0]);});bad(b=>{b.follow_up_v3.unlinked_events=[];});
bad(b=>{b.now='2026-11-28T12:00:00Z';});bad(b=>{b.latest.snapshot.properties[0].contacts[0].source_ref=null;});
bad(b=>{b.latest.snapshot.deals[0].numbers.ask='0';});
let calls=0;const accessor=structuredClone(body);Object.defineProperty(accessor.latest.snapshot.properties[0],'label',{enumerable:true,get(){calls++;return 'private';}});
assert.throws(()=>reader.read(accessor,model),/assistant_follow_up_read_invalid/);assert.equal(calls,0);
const noSource=fixture();delete noSource.properties[0].contacts[0].source_ref;
assert.equal(reader.read(reply(noSource),model).follow_up_v3.rows[0].property.contacts[0].value,null);
assert.throws(()=>snapshots.appendSnapshot({},Buffer.from(JSON.stringify(fixture())),{...options,allowV3:'true'}),/assistant_snapshot_version_invalid/);
const inherited=Object.assign(Object.create({allowV3:true}),{now,operatorId:options.operatorId,filename:options.filename});
assert.throws(()=>snapshots.appendSnapshot({},Buffer.from(JSON.stringify(fixture())),inherited),/assistant_snapshot_version_invalid/);
const original=fixture(),store=snapshots.appendSnapshot({},Buffer.from(JSON.stringify(original)),options);
const older=fixture();older.exported_at='2026-11-29T14:00:00Z';older.generated_at=older.exported_at;
assert.throws(()=>snapshots.appendSnapshot(store,Buffer.from(JSON.stringify(older)),options),/assistant_snapshot_request_conflict/);
const corrupt=structuredClone(store);corrupt.assistant_snapshots[0].snapshot.properties[0].canonical_ref='bad ref';
assert.throws(()=>snapshots.latestSnapshot(corrupt,options),/assistant_snapshot_store_invalid/);
const batch=fixture(),template=batch.properties[0];batch.properties=[];batch.touches=[];
for(let i=0;i<600;i++){const p=structuredClone(template);p.canonical_ref='P-'+i;p.label='Synthetic property '+i;p.source_refs.forEach(s=>{s.row='N-'+i;});batch.properties.push(p);}
assert.equal(reader.read(reply(batch),model).follow_up_v3.rows.length,600,'Bounded owner batch reads without inferred merges');
console.log('assistant-v3-reader: exact signed capability/current receipt/normalized source DTO, legacy review retained, v2 writer hidden, forged/callback/stale/duplicate/600-row negatives passed');
