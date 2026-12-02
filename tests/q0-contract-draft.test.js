'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const model=require('../dashboard/wos-contract-draft'),contracts=require('../modules/contracts');
const row={id:'fixture-property',address:'100 Test St, Example City, TX 75001',offer:125000,source_url:'https://county.example.gov/notices/TEST.pdf',source_kind:'official_public_record',operational_eligibility:{lane:'working',property_verified:true,source_conflict:false}};
const values={buyer:model.DEFAULT_BUYER,seller:'',price:'125000',emd:'',inspectDays:'',closeDate:'',titleCompany:'',state:''};
const before=JSON.stringify(row),draft=model.draft([row],row.id,values);
assert.equal(model.DEFAULT_BUYER,contracts.DEFAULT_BUYER);assert.equal(draft.buyer,'Gabriel Montealegre and/or assigns');
assert.equal(draft.emd,'');assert.equal(draft.closeDate,'');assert.equal(draft.state,'');assert.equal(draft.inspectDays,'');
assert.equal(draft.unsigned,true);assert.equal(draft.review_required,true);assert.equal(JSON.stringify(row),before);
for(const change of [{offer:0},{offer:false},{offer:'1e5'},{offer:125000.123},{archived:true},{test:true},{synthetic_test_data:true},{preview_only:true},{not_a_saved_lead:true},{address:'County courthouse'},
 {source_url:'https://user:secret@example.test/record/1'},{source_url:'javascript:alert(1)'},{source_kind:'ai_generated'},
 {property_address_origin:'sale_venue_address'},{operational_eligibility:{lane:'working',property_verified:'true',source_conflict:false}},
 {operational_eligibility:{lane:'working',property_verified:true,source_conflict:true}},{operational_eligibility:{lane:'needs_address_proof',property_verified:false,source_conflict:false}}])assert.deepEqual(model.candidates([{...row,...change}]),[]);
assert.deepEqual(model.candidates([row,{...row}]),[]);assert.deepEqual(model.candidates([Object.create(row)]),[]);
let calls=0;const accessor={};Object.defineProperty(accessor,'offer',{get(){calls++;throw Error('Unexpected getter');}});model.candidates([accessor]);assert.equal(calls,0);
const hostile={toString(){calls++;throw Error('Unexpected coercion');}};assert.deepEqual(model.candidates([{...row,id:hostile},{...row,source_url:hostile}]),[]);assert.equal(calls,0);
for(const change of [{buyer:'Montsan Real Estate Investment'},{buyer:'Unreviewed buyer'},{emd:'5000'},{price:'0'},
 {closeDate:'2026-02-30'},{closeDate:'10/06/2026'},{state:'Texas'},{seller:'<script>'},{titleCompany:[]},{inspectDays:'-1'}])assert.throws(()=>model.draft([row],row.id,{...values,...change}));
assert.equal(model.draft([row],row.id,{...values,closeDate:'2028-02-29',state:'TX'}).closeDate,'2028-02-29');
assert.throws(()=>model.draft([{...row,offer:0}],row.id,values));assert.throws(()=>model.draft([row],'missing',values));
const sheet=model.worksheet(draft);assert.match(sheet,/UNSIGNED WORKING DRAFT/);assert.match(sheet,/No agreement signed/);assert(!sheet.includes('Montsan'));assert.doesNotMatch(sheet,/Earnest money: 5000/);
assert(sheet.includes(draft.source_snapshot.source_url));
const deny=()=>{throw Error('Unexpected network/clock/write');},sandbox={module:{exports:{}},URL,require:deny,Date:deny,fetch:deny,setTimeout:deny,process:{env:new Proxy({},{get:deny})}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../dashboard/wos-contract-draft.js'),'utf8'),sandbox);
assert.equal(sandbox.module.exports.draft([row],row.id,values).emd,'');assert.equal(sandbox.module.exports.worksheet(draft),sheet);
console.log('Q0b contract draft: exact individual buyer, blank deposit/dates/state, positive proved property selection, duplicate/venue/prototype/forged refusal, unsigned fields and zero network/clock/writes PASS');
