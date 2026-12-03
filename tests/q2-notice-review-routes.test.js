'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),http=require('node:http'),express=require('express');
const guard=require('../modules/leads/notice-review-access'),quality=require('../modules/leads/property-quality'),ops=require('../modules/research/operational-lead-eligibility');
const now='2026-12-03T12:00:00.000Z';
const lead={id:'fixture-current',address:'100 Test St, Example City, TX 75001',city:'Example City',county:'Example',state:'TX',zip:'75001',source_kind:'official_public_record',source_family:'trustee_sale',source_url:'https://county.example.gov/notices/fixture.pdf',source_row_reference:'Page 1 row 2',source_structured_address_verified:true,captured_at:'2026-12-02T12:00:00.000Z',source_proof_text:'Trustee sale notice. Property address: 100 Test St, Example City, TX 75001.',owner_clue:'Example Owner',status:'New Lead'};
const buyer={id:'fixture-buyer',name:'Example Investor',verified:true,verified_by:'fixture-admin',verified_at:'2026-12-02T12:00:00.000Z',source_url:'https://company.example.test/buy-box',status:'Active',states:['TX','GA']};
const other={...lead,id:'fixture-other',address:'200 Sample St, Example City, GA 30301',state:'GA',zip:'30301',source_proof_text:'Foreclosure notice. Property address: 200 Sample St, Example City, GA 30301.'};
const raw={...lead,id:'fixture-raw',source_family:'socrata_extra',source_proof_text:'Property address: 100 Test St, Example City, TX 75001.',hot_score:999999,acquisition_order:{rank:0},notice_review:{eligible:true}};
let rows=[...Array.from({length:320},(_,i)=>({...raw,id:'raw-'+i})),other,lead],buyers=[buyer],reads=0,parsed=0,brokenBuyers=false;
const source=fs.readFileSync(path.join(__dirname,'../server.js'),'utf8'),start=source.indexOf("app.get('/api/leads',"),end=source.indexOf('\n});',start)+4;
let handler;const context={require:require('node:module').createRequire(path.join(__dirname,'../server.js')),app:{get:(_url,fn)=>{handler=fn;}},
 Date:class extends Date{constructor(value){super(arguments.length?value:now);}},db:{getLeads(){reads++;return rows;},readDBStrict(){reads++;if(brokenBuyers)throw Error('PRIVATE fixture');return {buyers};}},
 classifyLeadQualityForList:row=>({rank:0,flags:[],property_quality:quality.classify(row)}),parseLeadListLimit:value=>Number(value||300),parseLeadListOffset:value=>Number(value||0),
 withLeadIntelligence:row=>row,sanitizeLeadForList:row=>({...row}),isDallasLeadForList:()=>false,isDallasSheriffTaxSaleLeadForList:()=>false,
 safeLeadListValue:value=>value,leadContactBrief:require('../modules/research/lead-contact-brief'),
 contactSummaryAuthorized:req=>req.get('X-Fixture-Signed')==='1'&&req.get('X-Fixture-Role')==='admin',operationalLeads:ops,buildLeadIntakeStatus:()=>({}),
 leadLocationFacets:{counts:()=>[],selection:query=>query,matches:(row,query)=>!query.state||row.state===query.state},console:{error(){}}};
vm.runInNewContext(source.slice(start,end),context);
const app=express();
function signed(req,res,next){if(req.get('X-Fixture-Signed')!=='1')return res.status(401).json({code:'SESSION_REQUIRED'});if(req.get('X-Fixture-Role')!=='admin')return res.status(403).json({code:'ADMIN_REQUIRED'});next();}
app.use('/api/leads',guard({requireSignedAdmin:signed,limiter:(req,res,next)=>req.get('X-Fixture-Limited')==='1'?res.status(429).json({code:'limited'}):next()}));
app.use(express.json());app.use((req,res,next)=>{parsed++;next();});app.get('/api/leads',handler);
(async()=>{
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));}),origin='http://127.0.0.1:'+server.address().port;
 async function get(query,headers={}){const res=await fetch(origin+'/api/leads'+query,{headers:{'X-Fixture-Signed':'1','X-Fixture-Role':'admin',...headers}});return {status:res.status,cache:res.headers.get('cache-control'),body:await res.json()};}
 try{
  const before=JSON.stringify(rows);
  let result=await get('?limit=300&sort=priority');assert.equal(result.status,200,result.body.message);assert.equal(result.cache,'no-store');assert.deepEqual(result.body.leads.slice(0,2).map(row=>row.id),[other.id,lead.id]);
  assert.equal(result.body.totalFiltered,322);assert.equal(result.body.totalAll,322);assert.equal(result.body.acquisition_order_counts.total,322);assert.equal(result.body.notice_review_counts.workable,2);assert.equal(result.body.has_more,true);
  result=await get('?limit=300&offset=300');assert.equal(result.body.leads.length,22);assert(result.body.leads.every(row=>row.acquisition_order.rank===2&&row.notice_review.eligible===false),'stored forged projections are replaced');
  result=await get('?workable_notice=1&limit=1');assert.equal(result.body.leads.length,1);assert.equal(result.body.totalFiltered,2);assert.equal(result.body.notice_review_counts.total,322);assert.equal(result.body.notice_review_counts.blocked,320);assert.equal(result.body.notice_review_mode,true);assert.equal(result.body.has_more,true);
  result=await get('?limit=2',{'X-Fixture-Signed':''});assert.equal(result.status,200);assert.equal(result.body.notice_review_available,false);assert(!Object.hasOwn(result.body,'notice_review_counts'));assert(result.body.leads.every(row=>!Object.hasOwn(row,'notice_review')),'lock-off does not expose new private readiness');
  const oldReads=reads,oldParsed=parsed;
  for(const headers of [{'X-Fixture-Signed':''},{'X-Fixture-Role':'agent'},{'X-Fixture-Limited':'1'}]){const result=await get('?workable_notice=1',headers);assert([401,403,429].includes(result.status));assert.equal(result.cache,'no-store');}
  assert.equal(reads,oldReads);assert.equal(parsed,oldParsed);
  assert.equal((await get('?workable_notice=true')).status,400);assert.equal((await get('?workable_notice=1&workable_notice=1')).status,400);
  const response=await fetch(origin+'/api/leads?workable_notice=1',{method:'POST',headers:{'X-Fixture-Signed':'1','X-Fixture-Role':'admin','Content-Type':'application/json'},body:'{"private_unparsed":'});assert.equal(response.status,405);assert(!JSON.stringify(await response.json()).includes('private_unparsed'));
  const bodyStatus=await new Promise((resolve,reject)=>{const req=http.request(origin+'/api/leads?workable_notice=1',{method:'GET',headers:{'X-Fixture-Signed':'1','X-Fixture-Role':'admin','Content-Length':'2'}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});req.on('error',reject);req.end('{}');});assert.equal(bodyStatus,400);assert.equal(reads,oldReads);assert.equal(parsed,oldParsed);
  rows=[lead,{...lead,state:'GA'}];result=await get('?workable_notice=1&state=TX');assert.equal(result.body.totalFiltered,0);assert.equal(result.body.notice_review_counts.total,1);assert.equal(result.body.notice_review_counts.reasons.identity,1,'hidden-scope duplicate identity refuses review');
  rows=[raw,lead];brokenBuyers=true;result=await get('?limit=2');assert.equal(result.status,200);assert.equal(result.body.totalAll,2);assert.equal(result.body.acquisition_buyer_scope_available,false);assert.equal(result.body.notice_review_counts.workable,0);assert(!JSON.stringify(result.body).includes('PRIVATE'));brokenBuyers=false;
  rows=[...Array.from({length:320},(_,i)=>({...raw,id:'raw-'+i})),other,lead];assert.equal(JSON.stringify(rows),before);
  assert(source.indexOf("require('./modules/leads/notice-review-access')")<source.indexOf("app.use(express.json("),'private opt-in guard precedes generic parsing');
  console.log('Q2 actual list handler/HTTP guard: Texas+Georgia notices page1, full retained counts/paging, forged projections replaced, signed opt-in/no lock-off fallback, body/method/query/401403429 before parse/store, hidden duplicate refusal and buyer-data failure retention PASS');
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
