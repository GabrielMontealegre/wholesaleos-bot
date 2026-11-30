'use strict';
const assert=require('node:assert/strict'),express=require('express'),crypto=require('node:crypto');
const {fixture}=require('./helpers/assistant-snapshot-v3-fixture'),{lead}=require('./helpers/lead-contact-fixture');
const {appendSnapshot,latestSnapshot}=require('../modules/records/assistant-snapshot');
const {registerContactHandoff}=require('../modules/records/assistant-contact-handoff');
const {registerAssistantSnapshotRoutes}=require('../modules/records/assistant-snapshot-routes');
const {read}=require('../dashboard/workspace/assistant-follow-up-reader'),model=require('../dashboard/workspace/assistant-model');
const now='2026-11-29T16:00:00Z',actor='synthetic-admin';
function snapshot(){const s=fixture();s.touches=[];s.properties[0].contacts[0].value='+15550101234';s.properties[0].record_binding={record_ref:'WOS-TX-1031',bound_at:'2026-11-29T14:00:00Z'};return s;}
function database(s=snapshot()){return appendSnapshot({users:[{id:actor,role:'admin'}],leads:[{...lead(),record_ref:'WOS-TX-1031'}]},Buffer.from(JSON.stringify(s)),{now,operatorId:actor,filename:'synthetic-handoff.json',allowV3:true});}
async function main(){let store=database(),writes=0,reads=0,broken=false,limited=false;const app=express();
const admin=(req,res,next)=>{if(req.get('X-Synthetic-Admin')!=='yes')return res.status(401).json({code:'SESSION_REQUIRED'});req.currentUser={id:actor,role:'admin'};next();};
const deps={db:{readDBStrict(){reads++;if(broken)throw Error('PRIVATE_SECRET');return store;},writeDB(value){if(broken)throw Error();writes++;store=value;}},requireAdmin:admin,requireV3Admin:admin,canUseV3:()=>true,now:()=>now};
registerContactHandoff(app,{...deps,limiter(req,res,next){if(limited)return res.status(429).json({code:'limited'});next();}});registerAssistantSnapshotRoutes(app,deps);
const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));}),base='http://127.0.0.1:'+server.address().port;
const input=()=>({confirm:true,channel:'call',number:'+15550101234',request_id:crypto.randomUUID(),receipt_id:latestSnapshot(store,{now,operatorId:actor}).id,row_key:snapshot().properties[0].canonical_ref,record_ref:'WOS-TX-1031'});
async function post(value=input(),options={}){const r=await fetch(base+'/api/assistant/v3/contact-handoff'+(options.query||''),{method:options.method||'POST',headers:{'Content-Type':'application/json','Origin':base,'X-WOS-Contact-Handoff':'1',...(options.admin===false?{}:{'X-Synthetic-Admin':'yes'}),...options.headers},body:options.raw===undefined?JSON.stringify(value):options.raw});assert.equal(r.headers.get('cache-control'),'no-store');const body=await r.json();if(r.status!==200)assert.deepEqual(Object.keys(body),['code']);assert(!JSON.stringify(body).includes('5550101234'));assert(!JSON.stringify(body).includes('PRIVATE_SECRET'));return {status:r.status,body};}
function reset(s){store=database(s);writes=0;broken=false;limited=false;}
try{
assert.equal((await post(input(),{admin:false,raw:'{'})).status,401);assert.equal(reads,0);assert.equal(writes,0);
for(const patch of [{confirm:'true'},{channel:'email'},{number:['+15550101234']},{request_id:'forged'},{extra:true},{row_key:null},{receipt_id:'bad'},{record_ref:'synthetic-contact'}])assert.equal((await post({...input(),...patch})).status,400);
assert.equal((await post(input(),{query:'?now=2099'})).status,400);assert.equal((await post(input(),{headers:{Origin:'https://wrong.example'}})).status,403);assert.equal((await post(input(),{raw:'{'})).status,503);assert.equal(writes,0);
const get=await fetch(base+'/api/dashboard/assistant-snapshots',{headers:{'X-Synthetic-Admin':'yes'}}),dto=await get.json();assert.equal(read(dto,model).follow_up_v3.rows[0].local_handoff.number,'+15550101234');
const before=structuredClone(store),request=input();const first=await post(request);assert.equal(first.status,200);assert.equal(first.body.duplicate,false);assert.equal(writes,1);assert.equal((await post(request)).body.activity_id,first.body.activity_id);assert.equal(writes,1);assert.equal((await post({...request,channel:'text'})).status,409);
const event=store.activities[0];assert.equal(event.type,'local_contact_requested');assert.equal(event.assistant_receipt_id,request.receipt_id);assert.equal(event.assistant_row_key,request.row_key);assert.equal(event.outcome,undefined);assert.equal(event.sent,undefined);assert.match(event.summary,/no call outcome/);
for(const key of Object.keys(before))assert.deepEqual(store[key],before[key],'Unrelated data preserved: '+key);
for(const mutate of [s=>s.leads[0].do_not_contact=true,s=>s.leads[0].do_not_call=true,s=>s.leads[0].deleted=true,s=>s.leads[0].duplicate=true,s=>s.leads.push({...s.leads[0]}),s=>s.reviewed_deals=[{...s.leads[0],id:'deal'}],s=>s.leads[0].free_contact_routes[0].value='5550109999',s=>s.leads[0].free_contact_routes[0].status='possible',s=>s.leads[0].free_contact_routes[0].status='rejected',s=>s.leads=[],s=>{s.reviewed_deals=s.leads;s.leads=[];}]){reset();mutate(store);assert.equal((await post()).status,409);assert.equal(writes,0);}
for(const mutate of [s=>delete s.properties[0].record_binding,s=>s.properties[0].record_binding.record_ref='WOS-TX-9999',s=>s.properties[0].record_binding.bound_at='2026-11-29T16:01:00Z',s=>s.properties[0].contacts[0].dnc='yes',s=>s.touches.push({event_id:'refused',canonical_ref:s.properties[0].canonical_ref,channel:'sms',direction:'in',at:'2026-11-29T14:30:00Z',kind:'refusal',speaker_role:'owner',quote:'Do not contact me',source:{file:'synthetic/refusal.txt',line:1}})]){const s=snapshot();mutate(s);reset(s);assert.equal((await post()).status,409);assert.equal(writes,0);}
reset();const stale=input();store=appendSnapshot(store,Buffer.from(JSON.stringify({...snapshot(),generated_at:'2026-11-29T15:01:00Z',exported_at:'2026-11-29T15:02:00Z'})),{now,operatorId:actor,filename:'new.json',allowV3:true});assert.equal((await post(stale)).status,409);
reset();store.users.push({...store.users[0]});assert.equal((await post()).status,403);assert.equal(writes,0);reset();store.users=[];assert.equal((await post()).status,403);
reset();limited=true;assert.equal((await post()).status,429);assert.equal(writes,0);reset();broken=true;assert.equal((await post()).status,503);assert.equal(writes,0);
console.log('assistant-contact-handoff: actual route authority/auth-before-parse/current receipt/lead-only/provenance/idempotency/refusal/DNC/forged/stale/privacy/no outcomes PASS');
}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}}
main().catch(e=>{console.error(e);process.exitCode=1;});
