'use strict';
const assert=require('node:assert/strict'),express=require('express'),review=require('../modules/buyers/buyer-test-records');
const ui=require('../dashboard/wos-buyer-test-records');
assert.equal(ui.toolbar(),'','optional toolbar without a browser stays empty');
assert.equal(ui.cardAction('fixture-buyer'),'');
const app=express(),base='/api/dashboard/buyer-test-records';let reads=0,writes=0,ready=true;
function admin(req,res,next){if(req.get('X-Fixture-Role')!=='admin')return res.status(403).json({code:'ADMIN_REQUIRED'});next();}
review.register(app,{db:{readDBStrict(){reads++;throw Error('private store must stay unread');},writeDB(){writes++;}},requireAdmin:admin,
 requireSignedAdmin:(req,res,next)=>admin(req,res,()=>req.get('X-Fixture-Signed')==='1'?next():res.status(401).json({code:'SESSION_REQUIRED'})),
 canManage:req=>req.get('X-Fixture-Signed')==='1',signInAvailable:()=>ready,
 limiter:(req,res,next)=>req.get('X-Fixture-Limited')==='1'?res.status(429).json({code:'limited'}):next()});
(async()=>{
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));}),origin='http://127.0.0.1:'+server.address().port;
 async function get(suffix='',headers={}){const response=await fetch(origin+base+'/capabilities/current'+suffix,{headers:{'X-Fixture-Role':'admin',...headers}});return {status:response.status,cache:response.headers.get('cache-control'),body:await response.json()};}
 try{
  assert.deepEqual(await get(),{status:200,cache:'no-store',body:{can_manage:false,sign_in_available:true}});
  assert.deepEqual((await get('',{'X-Fixture-Signed':'1'})).body,{can_manage:true,sign_in_available:true});
  ready=false;assert.deepEqual((await get()).body,{can_manage:false,sign_in_available:false});
  assert.equal((await get('?can_manage=true')).status,400);
  assert.equal((await get('',{'X-Fixture-Role':'agent'})).status,403);
  assert.equal((await get('',{'X-Fixture-Role':''})).status,403);
  assert.equal((await get('',{'X-Fixture-Limited':'1'})).status,429);
  const denied=await fetch(origin+base+'/B-one',{method:'POST',headers:{'X-Fixture-Role':'admin','Content-Type':'application/json'},body:'{"test":true,"expected_revision":0}'});assert.equal(denied.status,401);
  assert.equal(reads,0);assert.equal(writes,0);
  console.log('Buyer test capability: exact global booleans only, no private store, no-store/admin/query/rate guards, signed POST unchanged PASS');
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
