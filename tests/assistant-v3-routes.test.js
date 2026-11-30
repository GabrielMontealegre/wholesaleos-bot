'use strict';
const assert=require('node:assert/strict'),express=require('express'),crypto=require('node:crypto'),http=require('node:http');
const {registerAssistantSnapshotRoutes}=require('../modules/records/assistant-snapshot-routes');
const {fixture}=require('./helpers/assistant-snapshot-v3-fixture');
const {fixture:v2}=require('./helpers/assistant-snapshot-v2-fixture');
const {appendSnapshot,appendKeySnapshot,latestSnapshot}=require('../modules/records/assistant-snapshot');
const {appendAnswer}=require('../modules/records/assistant-decision-answers');
const now='2026-11-29T16:00:00Z';
async function main(){
 let store={},writes=0,denyRecheck=false,unavailable=false,onRead=null;
 const app=express();
 function legacy(req,res,next){if(req.get('X-Role')==='user')return res.status(403).json({code:'ADMIN_REQUIRED'});req.currentUser={id:req.get('X-Actor')||'synthetic-owner',role:'admin'};next();}
 function signed(req,res,next){req.fixtureChecks=(req.fixtureChecks||0)+1;if(req.get('X-Signed')!=='admin'||denyRecheck&&req.fixtureChecks===2)return res.status(401).json({code:'SESSION_REQUIRED'});req.currentUser={id:req.get('X-Actor')||'synthetic-owner',role:'admin'};next();}
 registerAssistantSnapshotRoutes(app,{db:{readDBStrict(){if(unavailable)throw Error('PRIVATE_STORAGE');if(onRead){const done=onRead;onRead=null;done();}return store;},writeDB(value){writes++;store=value;}},requireAdmin:legacy,requireV3Admin:signed,canUseV3:req=>req.get('X-Signed')==='admin'?true:req.get('X-Signed')==='string'?'true':false,now:()=>now});
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));}),base='http://127.0.0.1:'+server.address().port,url=base+'/api/dashboard/assistant-snapshots';
 const data=fixture();data.properties[0].contacts[0].value='SYNTHETIC_UNSOURCED_PHONE';delete data.properties[0].contacts[0].source_ref;
 const raw=Buffer.from(JSON.stringify(data)),headers={Origin:base,'Content-Type':'application/octet-stream','X-WOS-Assistant-Import':'1','X-WOS-Assistant-Filename':'synthetic.json','X-WOS-Assistant-Version':'3'};
 async function request(init,status){const response=await fetch(url,init);assert.equal(response.status,status);assert.equal(response.headers.get('cache-control'),'no-store');return response.json();}
 try{
  await request({method:'POST',headers,body:raw},401);await request({method:'POST',headers:{...headers,'X-Signed':'forged'},body:raw},401);assert.equal(writes,0);
  await request({method:'POST',headers:{...headers,'X-Signed':'admin','X-Role':'user'},body:raw},403);assert.equal(writes,0);
  const noMarker={...headers,'X-Signed':'admin'};delete noMarker['X-WOS-Assistant-Version'];await request({method:'POST',headers:noMarker,body:raw},400);assert.equal(writes,0);
  denyRecheck=true;await request({method:'POST',headers:{...headers,'X-Signed':'admin'},body:raw},401);denyRecheck=false;assert.equal(writes,0,'Revocation after raw body read wins');
  const legacyOptions={now,operatorId:'synthetic-owner',filename:'legacy.json'};store=appendSnapshot(store,Buffer.from(JSON.stringify(v2())),legacyOptions);const old=latestSnapshot(store,legacyOptions);
  const beforeRace=store,legacyBytes=Buffer.from(JSON.stringify(v2())),raceHeaders={...headers,'Content-Length':String(legacyBytes.length)};delete raceHeaders['X-WOS-Assistant-Version'];
  const gateRead=new Promise(resolve=>{onRead=resolve;});let pending;
  const raceResult=new Promise((resolve,reject)=>{pending=http.request(url,{method:'POST',headers:raceHeaders},res=>{res.resume();res.once('end',()=>resolve(res.statusCode));});pending.once('error',reject);pending.write(legacyBytes.subarray(0,10));});
  await Promise.race([gateRead,new Promise((_,reject)=>setTimeout(()=>reject(Error('synthetic_prebody_guard_not_reached')),5000))]);
  store=appendSnapshot(store,raw,{...legacyOptions,allowV3:true});pending.end(legacyBytes.subarray(10));assert.equal(await raceResult,401,'A new protected receipt arriving during the body read wins over legacy fallback');assert.equal(writes,0);store=beforeRace;
  const requestId=crypto.randomUUID(),validHeaders={...headers,'X-Signed':'admin','X-WOS-Assistant-Request':requestId};
  const result=await request({method:'POST',headers:validHeaders,body:raw},200);assert.equal(writes,1);assert.equal(store.assistant_snapshots.length,2);
  assert.deepEqual(Object.keys(store.assistant_snapshots[1]).sort(),Object.keys(old).sort(),'Receipt schema remains append-only and unchanged');
  await request({method:'POST',headers:validHeaders,body:raw},200);assert.equal(writes,1,'Exact UUID replay is not another append');
  assert.throws(()=>appendAnswer(store,{snapshot_id:old.id,item_id:v2().open_items[0].id,choice:'A',note:'',request_id:crypto.randomUUID()},legacyOptions),/assistant_answer_snapshot_stale/,'Old v2 answer context cannot ignore a newer v3 receipt');
  const masked=await request({},200);assert.equal(masked.latest,null);assert.equal(masked.follow_up_v3,null);assert.equal(masked.v3_requires_signed_session,true);assert.equal(masked.capabilities.can_import_v3,false);
  assert.equal(masked.capabilities.can_import,false);
  const fallbackLegacy={...headers};delete fallbackLegacy['X-WOS-Assistant-Version'];
  await request({method:'POST',headers:fallbackLegacy,body:JSON.stringify(v2())},401);assert.equal(writes,1,'Fallback cannot shadow the protected v3 context with a legacy file');
  await request({method:'POST',headers:{...fallbackLegacy,'X-Signed':'admin'},body:raw},400);assert.equal(writes,1,'Protected-context auth never substitutes for the explicit v3 marker');
  assert.equal((await request({headers:{'X-Signed':'string'}},200)).latest,null,'Only exact signed boolean authorization exposes v3');
  const read=await request({headers:{'X-Signed':'admin'}},200);assert.equal(read.latest.id,result.id);assert.deepEqual(read.capabilities.supported_versions,[1,2,3]);assert.equal(read.follow_up_v3.rows[0].status,'refusal_reported');
  assert.equal(read.latest.snapshot.properties[0].contacts[0].value,null);assert.equal(JSON.stringify(read).includes('SYNTHETIC_UNSOURCED_PHONE'),false);assert.equal(store.assistant_snapshots[1].snapshot.properties[0].contacts[0].value,'SYNTHETIC_UNSOURCED_PHONE','Original evidence retained, not promoted or overwritten');
  assert.equal((await request({headers:{'X-Signed':'admin','X-Actor':'other-owner'}},200)).latest,null,'Signed actors remain isolated');
  const stale=fixture();stale.generated_at='2026-11-29T14:00:00Z';stale.exported_at=stale.generated_at;
  await request({method:'POST',headers:{...validHeaders,'X-WOS-Assistant-Request':crypto.randomUUID()},body:JSON.stringify(stale)},409);assert.equal(writes,1);
  const bad=fixture();bad.properties.push({...structuredClone(bad.properties[0]),canonical_ref:'P-0002'});
  await request({method:'POST',headers:{...validHeaders,'X-WOS-Assistant-Request':crypto.randomUUID()},body:JSON.stringify(bad)},400);assert.equal(writes,1);
  await request({method:'POST',headers:{...validHeaders,Origin:'https://wrong.example.test'},body:raw},403);assert.equal(writes,1);
  assert.throws(()=>appendKeySnapshot(store,raw,{...legacyOptions,allowV3:true,fileSha256:crypto.createHash('sha256').update(raw).digest('hex')}),/assistant_snapshot_version_invalid/,'Upload keys do not gain v3 authority');
  unavailable=true;const error=await request({headers:{'X-Signed':'admin'}},503);assert.equal(JSON.stringify(error).includes('PRIVATE_STORAGE'),false);unavailable=false;
  assert.equal(writes,1);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
 console.log('assistant-v3-routes: synthetic strict v3 marker/two-phase admin guard, D069 fallback masking, actor isolation, normalized contacts, append/replay/stale/old-answer/key-scope/privacy negatives passed');
}
main().catch(error=>{console.error(error.stack);process.exitCode=1;});
