'use strict';
const assert=require('node:assert/strict');
const {fixture}=require('./helpers/assistant-snapshot-v3-fixture');
const {snapshot,proof}=require('./helpers/assistant-deadline-proof-fixture.cjs');
const {validateFollowUpV3,projectFollowUpV3}=require('../modules/records/assistant-follow-up-v3');
const snapshots=require('../modules/records/assistant-snapshot');
const reader=require('../dashboard/workspace/assistant-follow-up-reader');
const model=require('../dashboard/workspace/assistant-model');
const options={now:'2026-11-29T16:00:00Z',today:'2026-11-29'};
const row=s=>projectFollowUpV3(s,options).rows[0];
function read(s){const store=snapshots.appendSnapshot({},Buffer.from(JSON.stringify(s)),{...options,operatorId:'synthetic',filename:'proof.json',allowV3:true});const latest=snapshots.latestSnapshot(store,{now:options.now,operatorId:'synthetic'});const dto={...projectFollowUpV3(latest.snapshot,options),snapshot_id:latest.id};return {ok:true,now:options.now,latest:{...latest,snapshot:{...latest.snapshot,properties:dto.rows.map(r=>r.property)}},follow_up_v3:dto,v3_requires_signed_session:false,capabilities:{can_import_v3:true,supported_versions:[1,2,3]}};}
const s=snapshot(),before=JSON.stringify(s),past=row(s);
assert.equal(past.status,'past_due');assert.equal(past.cadence_status,'first_contact_not_logged');assert.equal(past.deadline_resolution.resolved_iso,'2026-10-16');assert.equal(past.deadline_resolution.past_due,true);assert.equal(past.contact_commands_allowed,false);assert.equal(past.spread,null);
assert.deepEqual(past.deadline_resolution.audit,[{field:'resolver_state',old_value:'single_valid'},{field:'value',old_value:'2026-12-15'}]);
assert.equal(JSON.stringify(s),before,'No mutation of current raw or reported evidence');assert.equal(reader.read(read(s),model).follow_up_v3.rows[0].status,'past_due');
assert.equal(row(snapshot('12/16/2026')).status,'first_contact_not_logged');
assert.equal(projectFollowUpV3(s,{...options,today:'2026-10-16'}).rows[0].status,'first_contact_not_logged','Same day is not past');
assert.equal(projectFollowUpV3(snapshot('11/29/2026'),{now:'2026-11-30T02:00:00Z'}).rows[0].status,'first_contact_not_logged','UTC midnight cannot advance the existing workspace day');
for(const [raw,reason] of [['10/06/26','two_digit_year'],['10/07/2026','date_order_unproven'],['02/30/2026','invalid_calendar_date'],['2026-10-16','not_supported_numeric_date']]){const r=row(snapshot(raw));assert.equal(r.deadline_resolution.past_due,false);assert.equal(r.deadline_resolution.reason,'deadline_unproven:'+reason);assert.equal(r.status,'first_contact_not_logged');}
const named=snapshot('10/06/2026');named.properties[0].deadline.raw_proof.index_sale_date_text='Sale Date: October 6, 2026';assert.equal(row(named).deadline_resolution.resolved_iso,'2026-10-06');
const legal=snapshot('10/06/2026');legal.properties[0].deadline.raw_proof.document_text='Date of Sale: 10/06/2026';assert.equal(row(legal).deadline_resolution.resolved_iso,'2026-10-06');
const conflict=structuredClone(named);conflict.properties[0].deadline.raw_proof.document_text='Sale Date: November 3, 2026';assert.equal(row(conflict).deadline_resolution.reason,'deadline_unproven:conflicting_named_dates');
for(const change of [p=>p.source_adapter_id='forged',p=>p.source_kind='parcel',p=>p.source_url='https://wrong.example.test/proof',p=>p.raw_field='posted_at',p=>p.source_ref=100,p=>p.source_ref=-1,p=>p.source_url='https://user:secret@'+new URL(p.source_url).hostname+'/proof']){
 const data=snapshot();change(data.properties[0].deadline.raw_proof);const projected=projectFollowUpV3(data,options);assert.equal(projected.rows.length,1);assert.equal(projected.rows[0].status,'first_contact_not_logged');assert.equal(projected.rows[0].deadline_resolution.reason,'deadline_unproven:forged_or_wrong_origin');assert.equal(reader.read(read(data),model).follow_up_v3.rows.length,1);
}
const old=fixture();old.touches=[];old.properties[0].deadline.resolver_state='RESOLVED';assert.equal(row(old).status,'first_contact_not_logged');assert.equal(row(old).deadline_resolution.reason,'deadline_unproven:missing_raw_proof');
assert.deepEqual(validateFollowUpV3(old,options),old,'Old v3 still validates unchanged');
const older=snapshot();older.properties[0].source_refs[0].captured_at='2026-09-01T00:00:00Z';assert.equal(row(older).status,'past_due','Capture older than sale is valid, never invent a moved date');
const coordinate=snapshot();coordinate.properties[0].deadline.source_ref=1;assert(row(coordinate).deadline_resolution.audit.some(a=>a.field==='source_ref'&&a.old_value===1));assert.equal(reader.read(read(coordinate),model).follow_up_v3.rows[0].deadline_resolution.source.source_ref,0);
const futureCapture=snapshot();futureCapture.exported_at='2026-11-29T16:04:00Z';futureCapture.properties[0].source_refs[0].captured_at='2026-11-29T16:03:00Z';assert.equal(row(futureCapture).deadline_resolution.reason,'deadline_unproven:forged_or_wrong_origin');
const refusal=snapshot();refusal.touches=fixture().touches;assert.equal(row(refusal).status,'refusal_reported');const dnc=snapshot();dnc.properties[0].contacts[0].dnc='yes';assert.equal(row(dnc).status,'do_not_contact');
for(const change of [p=>p.extra=true,p=>p.raw_text='x'.repeat(81),p=>p.source_url='x'.repeat(2049),p=>p.source_ref='0',p=>delete p.raw_field,p=>p.document_text='x'.repeat(4001),p=>p.index_sale_date_text='x'.repeat(201)]){const data=snapshot();change(data.properties[0].deadline.raw_proof);assert.throws(()=>validateFollowUpV3(data,options),/assistant_follow_up_v3_invalid/);}
let callbacks=0;const getter=snapshot();Object.defineProperty(getter.properties[0].deadline.raw_proof,'raw_text',{enumerable:true,get(){callbacks++;return 'private';}});assert.throws(()=>validateFollowUpV3(getter,options));assert.equal(callbacks,0);
function forged(change){const data=JSON.parse(JSON.stringify(read(s)));change(data);assert.throws(()=>reader.read(data,model),/assistant_follow_up_read_invalid/);}
forged(b=>b.follow_up_v3.rows[0].deadline_resolution.source.source_ref=1);forged(b=>b.follow_up_v3.rows[0].deadline_resolution.resolved_iso='2026-02-30');forged(b=>b.follow_up_v3.rows[0].deadline_resolution.past_due=false);forged(b=>b.follow_up_v3.rows[0].deadline_resolution.today='2026-11-30');forged(b=>b.follow_up_v3.rows[0].contact_commands_allowed=true);
const all=snapshot();all.properties=[];for(let i=0;i<80;i++){const p=structuredClone(s.properties[0]);p.canonical_ref='R-'+i;p.source_refs.forEach(ref=>ref.row='raw-'+i);p.deadline.raw_proof=proof(i%2?'12/16/2026':'10/16/2026');all.properties.push(p);}const batch=projectFollowUpV3(all,options);assert.equal(batch.rows.filter(r=>r.status==='past_due').length,40);assert.equal(batch.rows.length,80);
const originals=[];function forbid(o,k){originals.push([o,k,o[k]]);o[k]=()=>{throw Error('side_effect_forbidden');};}
try{forbid(Date,'now');forbid(global,'fetch');for(const key of ['readFileSync','writeFileSync','appendFileSync'])forbid(require('node:fs'),key);for(const name of ['node:http','node:https'])for(const key of ['request','get'])forbid(require(name),key);assert.deepEqual(projectFollowUpV3(s,options).rows[0],past);}finally{for(const [o,k,v]of originals.reverse())o[k]=v;}
console.log('assistant-v3-deadline-proof: additive raw proof, origin/date/calendar/audit/80-row/reader negatives and pure injected-day spies passed');
