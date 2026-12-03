'use strict';
const assert=require('node:assert/strict'),express=require('express'),http=require('node:http');
const review=require('../modules/buyers/buyer-test-records'),boundary=require('../modules/security/production-data-boundary');
const now='2026-12-03T00:00:00.000Z',path='/api/dashboard/buyer-test-records';
let store={users:[{id:'fixture-admin',role:'admin'}],buyers:[{id:'B-one',name:'Fixture buyer',email:'private@example.test',source_url:'https://source.example.test/one'}],leads:[{sentinel:true}]},reads=0,writes=0,parsed=0;
const app=express();app.use(boundary.protectRender({production:true}));
const db={readDBStrict(){reads++;return store;},writeDB(value){writes++;store=value;}};
function auth(req,res,next){
 const role=req.get('X-Fixture-Role');if(!role)return res.status(401).json({code:'SESSION_REQUIRED'});
 if(role!=='admin')return res.status(403).json({code:'ADMIN_REQUIRED'});req.currentUser={id:'fixture-admin',role};next();
}
function signed(req,res,next){auth(req,res,()=>req.get('X-Fixture-Signed')==='1'?next():res.status(401).json({code:'SESSION_REQUIRED'}));}
review.register(app,{db,requireAdmin:auth,requireSignedAdmin:signed,canManage:req=>req.get('X-Fixture-Signed')==='1',now:()=>now,
 limiter:(req,res,next)=>req.get('X-Fixture-Limited')==='1'?res.status(429).json({code:'limited'}):next()});
app.use(express.json());app.use('/api/buyers',review.protectLegacy);app.put('/api/buyers/:id',(req,res)=>{parsed++;res.json({ok:true});});
(async()=>{
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));}),origin='http://127.0.0.1:'+server.address().port;
 async function request(url,method='GET',body,extra={}){
  const response=await fetch(origin+url,{method,headers:{'X-Fixture-Role':'admin','X-Fixture-Signed':'1',Origin:origin,'X-WOS-Buyer-Test-Action':'1',...(body!==undefined?{'Content-Type':'application/json'}:{}),...extra},body:body===undefined?undefined:typeof body==='string'?body:JSON.stringify(body)});
  return {status:response.status,cache:response.headers.get('cache-control'),body:await response.json()};
 }
 try{
  let result=await request(path);assert.equal(result.status,200);assert.equal(result.cache,'no-store');assert.equal(result.body.total,0);
  const beforeReads=reads;
  for(const extra of [{'X-Fixture-Role':''},{'X-Fixture-Role':'agent'},{'X-Fixture-Signed':''}]){
   const result=await request(path+'/B-one','POST','{"private_unparsed":',{...extra});assert([401,403].includes(result.status));assert.equal(result.cache,'no-store');assert(!JSON.stringify(result.body).includes('private_unparsed'));
  }
  assert.equal(reads,beforeReads);assert.equal(writes,0);
  const bodyReadStatus=await new Promise((resolve,reject)=>{
   const req=http.request(origin+path,{method:'GET',headers:{'X-Fixture-Role':'admin','X-Fixture-Signed':'1','Content-Length':'2'}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});req.on('error',reject);req.end('{}');
  });
  assert.equal(bodyReadStatus,400);assert.equal(reads,beforeReads,'GET bodies are rejected before store reads');
  result=await request(path,'GET',undefined,{'X-Fixture-Signed':''});assert.equal(result.status,200);assert.deepEqual(result.body,{can_manage:false,items:[],total:null,offset:0,has_more:false});assert.equal(reads,beforeReads,'lock-off capability denial reads no private store');
  result=await request(path+'/B-one','POST',{test:true,expected_revision:0},{Origin:'https://evil.example'});assert.equal(result.status,403);
  result=await request(path+'/B-one','POST',{test:true,expected_revision:0},{'X-WOS-Buyer-Test-Action':''});assert.equal(result.status,403);
  result=await request(path+'/B-one','POST','[1,2]');assert.equal(result.status,400);
  result=await request(path+'/B-one','POST','{"large":"'+('x'.repeat(2100))+'"}');assert.equal(result.status,413);
  result=await request(path+'/B-one','POST',{test:true,expected_revision:0},{'Content-Type':'text/plain'});assert.equal(result.status,415);
  result=await request(path,'GET',undefined,{'X-Fixture-Limited':'1'});assert.equal(result.status,429);
  result=await request(path+'/B-one','POST',{test:true,expected_revision:0},{'X-Fixture-Limited':'1'});assert.equal(result.status,429);assert.equal(writes,0);
  for(const method of ['DELETE','PATCH','PUT'])assert.equal((await request(path+'/B-one',method)).status,405);
  const stored=JSON.stringify(store);
  result=await request(path+'/B-one','POST',{test:true,expected_revision:0,by:'forged'});assert.equal(result.status,400);assert.equal(JSON.stringify(store),stored);
  result=await request(path+'/B-one','POST',{test:true,expected_revision:0});assert.equal(result.status,200);assert.equal(result.body.record.marked,true);assert.equal(writes,1);
  result=await request(path);assert.equal(result.body.items.length,1);assert.equal(result.body.items[0].history[0].by,'fixture-admin');assert(!JSON.stringify(result.body).includes('private@example.test'));
  result=await request(path+'/B-one','POST',{test:false,expected_revision:0});assert.equal(result.status,409);assert.equal(writes,1);
  result=await request(path+'/B-one','POST',{test:false,expected_revision:1});assert.equal(result.status,200);assert.equal(store.buyers[0].test,false);assert.equal(writes,2);assert.equal(store.buyers[0].email,'private@example.test');assert.deepEqual(store.leads,[{sentinel:true}]);
  for(const body of [{test:false},{test:true},{test_record_review:{revision:0}}])assert.equal((await request('/api/buyers/B-one','PUT',body)).status,400);
  assert.equal(parsed,0);assert.equal((await request('/api/buyers/B-one','PUT',{name:'unchanged legacy field'})).status,200);assert.equal(parsed,1);
  assert.equal((await request(path+'?offset=-1')).status,400);
  const originalRead=db.readDBStrict;db.readDBStrict=()=>{throw Error('PRIVATE fixture parse text');};
  result=await request(path);assert.equal(result.status,503);assert.equal(result.body.code,'buyer_test_unavailable');assert(!JSON.stringify(result).includes('PRIVATE'));db.readDBStrict=originalRead;
  const downgraded=store.users[0];store.users=[{...downgraded,role:'agent'}];
  assert.equal((await request(path+'/B-one','POST',{test:true,expected_revision:2})).status,403);assert.equal(writes,2);
  console.log('Buyer test HTTP: admin/signed/origin/intent before parsing, no lock-off fallback data, no-store, malformed/size/method/429 refusal, revision writes/audit, legacy bypass denial, role recheck and generic private-error masking PASS');
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
