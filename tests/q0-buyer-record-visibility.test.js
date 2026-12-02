'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const visibility=require('../modules/buyers/buyer-record-visibility'),fit=require('../modules/buyers/buyer-fit'),eligibility=require('../modules/research/operational-lead-eligibility');
const source=fs.readFileSync(path.join(__dirname,'../dashboard/index.html'),'utf8');
const hydrations=[...source.matchAll(/const buyers = bdata\.buyers \|\| bdata \|\| \[\];([\s\S]*?)APP\.buyers = buyers;/g)];
assert.equal(hydrations.length,2);
for(const [,body] of hydrations)assert(body.indexOf('APP._withheldTestBuyers =')>=0&&body.indexOf('APP._withheldTestBuyers =')<body.indexOf('if (buyers.length > 0)'),'empty lists still hydrate withheld count');
const client=vm.runInNewContext('('+source.slice(source.indexOf('function buyerRecordVisibility('),source.indexOf('function renderCommandBuyers(){'))+')');
let getters=0;
const inherited=Object.create({test:true,synthetic_test_data:true,fixture:true});inherited.id='inherited';
const accessor={id:'accessor'};Object.defineProperty(accessor,'test',{get(){getters++;throw new Error('getter');}});
const nestedAccessor={};Object.defineProperty(nestedAccessor,'fixture',{get(){getters++;throw new Error('getter');}});
const rows=[{id:'normal',name:'Synthetic Materials Buyer'},inherited,accessor,{id:'string',test:'true',fixture:'true'},
 {id:'false',test:false,synthetic:false},{id:'nested-accessor',metadata:nestedAccessor},
 ...['test','synthetic_test_data','test_data','synthetic','fixture'].map((key,i)=>({id:'marked-'+i,[key]:true})),
 {id:'nested',proof:{fixture:true}},{id:'nested-legacy',proof:{test:true}}];
const expected=['normal','inherited','accessor','string','false','nested-accessor','nested-legacy'];
const original=rows.slice();
assert.deepEqual(visibility.partition(rows).visible.map(r=>r.id),expected);
assert.deepEqual(Array.from(client(rows).visible,r=>r.id),expected);
assert.equal(client(rows).withheld_test_records,6);assert.equal(visibility.partition(rows).withheld_test_records,6);
assert.equal(getters,0);assert.deepEqual(rows,original);
const cycle={};cycle.self=cycle;assert.equal(visibility.isTestRecord(cycle),false);cycle.self.fixture=true;assert.equal(visibility.isTestRecord(cycle),true);
for(const key of ['test','synthetic_test_data','test_data','synthetic','fixture']){
 const buyer={id:'marked',verified:true,verified_by:'fixture',verified_at:'2026-12-01',source_url:'https://county.example.gov/proof',[key]:true};
 assert.equal(fit.approvedForMatching(buyer),false);assert.equal(eligibility.buyerEligible(buyer),false);assert.equal(fit.fitLead(buyer,{}).fits,false);
 assert.equal(fit.boxAllowed({buyer_id:buyer.id},[{...buyer,assistant_find:{approval:'approved',classification:'end_buyer'}}]),false);
}
const boundary=require('../modules/security/production-data-boundary');
assert.equal(boundary.hasExplicitTestData({name:'Synthetic Materials Buyer',fixture:'true'}),false);
assert.equal(boundary.hasExplicitTestData({proof:{fixture:true}}),true);
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'wos-q0c-'));
process.env.DB_PATH=path.join(tmp,'db.json');
fs.writeFileSync(process.env.DB_PATH,JSON.stringify({buyers:[{id:'retained-real',name:'Buyer'},{id:'retained-test',test:true,name:'WITHHELD'}]}));
const saved=fs.readFileSync(process.env.DB_PATH,'utf8'),db=require('../db');
const oldFetch=global.fetch,oldNow=Date.now,oldWrite=fs.writeFileSync;let effects=0;
function deny(){effects++;throw new Error('unexpected side effect');}
try{
 global.fetch=deny;Date.now=deny;fs.writeFileSync=deny;
 const result=db.getBuyerList();assert.deepEqual(result.buyers.map(r=>r.id),['retained-real']);assert.equal(result.withheld_test_records,1);
 assert.deepEqual(db.getBuyers().map(r=>r.id),['retained-real']);visibility.partition(rows);client(rows);
}finally{global.fetch=oldFetch;Date.now=oldNow;fs.writeFileSync=oldWrite;}
assert.equal(effects,0);assert.equal(fs.readFileSync(process.env.DB_PATH,'utf8'),saved);
assert.equal(getters,0);
const serverSource=fs.readFileSync(path.join(__dirname,'../server.js'),'utf8');
for(const expression of ["(db.readDB().buyers || []).map(b => `${b.phone||''}${b.email||''}`)","(db.readDB().buyers || []).map(b => `${b.phone||''}${b.email||''}${b.name||''}`)","(db.readDB().buyers || []).map(b => b.name||'')"])assert(serverSource.includes(expression),'import dedupe includes retained records');
const routeSource=serverSource.slice(serverSource.indexOf("app.get('/api/buyers', requireAuth"),serverSource.indexOf("app.put('/api/buyers/:id'"));
let handler;
vm.runInNewContext(routeSource,{app:{get:(url,auth,fn)=>{assert.equal(url,'/api/buyers');handler=fn;}},requireAuth(){},db:{getBuyerList:()=>({buyers:[{id:'visible',name:'Fixture buyer'}],withheld_test_records:4})},operationalLeads:eligibility});
for(const role of ['admin','agent']){
 let result,status=200;
 handler({query:{},currentUser:{role}},{json:value=>{result=value;},status:value=>{status=value;return {json:value=>{result=value;}};}});
 assert.equal(status,200);assert.equal(result.total,1);assert.equal(result.buyers[0].id,'visible');
 assert.equal(Object.hasOwn(result,'withheld_test_records'),role==='admin');
 if(role==='admin')assert.equal(result.withheld_test_records,4);
}
console.log('Q0c explicit own boolean flags, deep production markers, client/server parity, no name inference, inherited/string/getter/cycle negatives, retained storage and zero network/clock/writes PASS');
