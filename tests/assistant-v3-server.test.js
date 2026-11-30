'use strict';
const assert=require('node:assert/strict');
const {createFixture}=require('./helpers/remembered-device-server.cjs');
const session=require('../modules/security/dashboard-session');
const {fixture}=require('./helpers/assistant-snapshot-v3-fixture');
async function main(){
 const server=await createFixture(),oldHosted=process.env.RAILWAY_ENVIRONMENT_NAME,oldLock=process.env.WOS_LOGIN_LOCK;
 try{
  process.env.RAILWAY_ENVIRONMENT_NAME='synthetic-hosted';process.env.WOS_LOGIN_LOCK='';await server.start();
  const data=fixture(),at=new Date().toISOString();data.generated_at=at;data.exported_at=at;
  const raw=Buffer.from(JSON.stringify(data)),path='/api/dashboard/assistant-snapshots';
  const headers={Origin:server.base,'Content-Type':'application/octet-stream','X-WOS-Assistant-Import':'1','X-WOS-Assistant-Filename':'synthetic.json','X-WOS-Assistant-Version':'3'};
  const cookie=role=>'wos_session='+session.issueSession({userId:role==='admin'?'admin':'synthetic-user',role,scope:'dashboard'},{secret:server.secret}).token;
  const open=await server.request('GET','/api/auth/session');assert.equal(open.body.authenticated,true,'Hosted owner lock-off remains unchanged');
  let response=await fetch(server.base+path,{method:'POST',headers,body:raw});assert.equal(response.status,401,'Hosted fallback cannot write v3');
  response=await fetch(server.base+path,{method:'POST',headers:{...headers,Cookie:'wos_session=forged'},body:raw});assert.equal(response.status,401);
  response=await fetch(server.base+path,{method:'POST',headers:{...headers,Cookie:cookie('user')},body:raw});assert.equal(response.status,403);
  response=await fetch(server.base+path,{method:'POST',headers:{...headers,Cookie:cookie('admin')},body:raw});assert.equal(response.status,200);assert.equal(server.read().assistant_snapshots.length,1);
  const masked=await server.request('GET',path);assert.equal(masked.status,200);assert.equal(masked.body.latest,null);assert.equal(masked.body.follow_up_v3,null);assert.equal(masked.body.v3_requires_signed_session,true);
  const downgrade={...headers};delete downgrade['X-WOS-Assistant-Version'];response=await fetch(server.base+path,{method:'POST',headers:downgrade,body:JSON.stringify({...data,version:1})});assert.equal(response.status,401,'Anonymous fallback cannot replace the current private v3 receipt');assert.equal(server.read().assistant_snapshots.length,1);
  const signed=await server.request('GET',path,undefined,{Cookie:cookie('admin')});assert.equal(signed.status,200);assert.equal(signed.body.latest.snapshot.version,3);assert.equal(signed.body.follow_up_v3.rows.length,1);
  const nonAdmin=await server.request('GET',path,undefined,{Cookie:cookie('user')});assert.equal(nonAdmin.status,403);
  assert.equal(server.read().leads.length,0,'No saved lead promotion');assert.equal(server.logsContain(['Owner A (synthetic)','owner.a@example.test','+15550100001']),false,'No raw contact values in server logs');
 }finally{
  if(oldHosted===undefined)delete process.env.RAILWAY_ENVIRONMENT_NAME;else process.env.RAILWAY_ENVIRONMENT_NAME=oldHosted;
  if(oldLock===undefined)delete process.env.WOS_LOGIN_LOCK;else process.env.WOS_LOGIN_LOCK=oldLock;
  await server.close();
 }
 console.log('assistant-v3-server: real isolated server/D069 lock-off, actual signed admin/user/forged/anonymous v3 gates, private fallback masking and no contact logging passed');
}
main().catch(error=>{console.error(error.stack);process.exitCode=1;});
