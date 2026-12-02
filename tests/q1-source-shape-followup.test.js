'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const quality=require('../modules/leads/property-quality'),operations=require('../modules/research/operational-lead-eligibility');
const base={id:'synthetic-subject',address:'100 Test St, Example City, TX 75001',city:'Example City',state:'TX',zip:'75001',source_kind:'official_public_record',source_url:'https://county.example.gov/notices/fixture.pdf',source_structured_address_verified:false,source_proof_text:''};
const streets=['1234 FM 1187','500 Broadway','12 Oak Cv','40 Old Mill Xing','8 Turnpike Pike','77 Deer Holw','3 River Bnd','15 Park Row','9 Elm Path','4 Sunset Pt','22 Forest Aly','31 High Crst','25 River Vis','81 Park Hts','27 Green Mews','1234 RM 1187','33 RR 12','75 CR 101','10 County Road 22','71 US Highway 31','89 SH 6','17 State Highway 4','24 Interstate 90','100 Courthouse Rd','123 Pe\u00f1a St','700 O\u2019Malley Rd'];
const plausible=streets.map((address,index)=>({...base,id:'synthetic-street-'+index,address}));
const sources=['source','source_type','_source_module','source_name','provider','source_kind'].map((key,index)=>({...base,id:'synthetic-court-'+index,[key]:index%2?'courthouse_records':'courthouse:Example',property_quality:{status:'verified'}}));
for(const row of sources){const q=quality.classify(row);assert.equal(q.status,'blocked',row.id);assert.equal(q.reason,'non_property_address');}
const directories=['source','source_type','_source_module'].map((key,index)=>({...base,id:'synthetic-directory-'+index,[key]:'government_directory'}));
for(const row of directories)assert.equal(quality.classify(row).reason,'non_property_address');
const headings=['FIND A VOTE CENTER','JUMP TO SELECT','100 CONTEMPT OF COURT CONTRACT','PENDING NOTICE 209 BRYAN ST','2026 Trustee sale notice calendar','TOP HEADLINES FROM THE BOARD','100 PUBLIC INFORMATION REQUEST'];
const headingRows=headings.map((address,index)=>({...base,id:'synthetic-heading-'+index,address}));
for(const row of headingRows){assert.equal(quality.classify(row).status,'blocked');assert.equal(quality.classify(row).reason,'address_placeholder');}
for(const row of plausible){assert.equal(quality.classify(row).status,'plausible',row.address);assert.equal(quality.classify(row).not_property_proof,true);assert.equal(operations.classify(row).property_verified,false);}
const venueMention={...base,source:'trustee_notices',source_proof_text:'Property address: 100 Test St, Example City, TX 75001. Sale venue: Example County courthouse, 200 Other St, Example City, TX 75001.'};
assert.equal(quality.classify(venueMention).status,'plausible','a venue mention in a subject notice is not a courthouse-origin record');
assert.equal(quality.classify({...venueMention,source_structured_address_verified:true}).status,'verified','a separate venue does not veto source-proved subject evidence');
assert.equal(quality.classify({...base,source_url:'https://court.example.gov/notices/fixture.pdf'}).status,'plausible','court host alone is not a courthouse record marker');
assert.equal(quality.classify({...base,address:'500 Broadway',city:'',state:'',zip:''}).status,'blocked','a suffix-less name still requires locality');
const verified={...base,id:'synthetic-proof',source_structured_address_verified:true,source_proof_text:'Property address: 100 Test St, Example City, TX 75001.'};assert.equal(quality.classify(verified).status,'verified');
const rows=[...sources,...directories,...headingRows,...plausible,venueMention,verified],before=JSON.stringify(rows),authority=rows.map(row=>operations.classify(row));
const old={fetch:global.fetch,now:Date.now,write:fs.writeFileSync};let effects=0;function deny(){effects++;throw Error('projection side effect');}
let counts;try{global.fetch=deny;Date.now=deny;fs.writeFileSync=deny;counts=quality.counts(rows);}finally{global.fetch=old.fetch;Date.now=old.now;fs.writeFileSync=old.write;}
assert.equal(effects,0);assert.equal(counts.total,rows.length);assert.equal(counts.verified,1);assert.equal(counts.plausible,plausible.length+1);assert.equal(counts.blocked,sources.length+directories.length+headings.length);assert.equal(JSON.stringify(rows),before);assert.deepEqual(rows.map(row=>operations.classify(row)),authority);
const browser={};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../dashboard/wos-property-shape.js'),'utf8'),browser);const shape=require('../dashboard/wos-property-shape');
for(const row of rows)assert.equal(browser.WosPropertyShape.blockedReason(row,row.address),shape.blockedReason(row,row.address),'browser/server shape parity');
let accessed=0;const hostile={};Object.defineProperty(hostile,'source',{get(){accessed++;throw Error('accessor read');}});assert.equal(shape.nonPropertySource(hostile),false);assert.equal(accessed,0);
const source=fs.readFileSync(path.join(__dirname,'../server.js'),'utf8'),start=source.indexOf("app.get('/api/leads',"),end=source.indexOf('\n});',start)+4;let handler;
const context={require:require('node:module').createRequire(path.join(__dirname,'../server.js')),app:{get:(_url,fn)=>handler=fn},db:{getLeads:()=>rows},classifyLeadQualityForList:()=>({rank:0,flags:[]}),parseLeadListLimit:()=>3,parseLeadListOffset:()=>0,withLeadIntelligence:r=>r,sanitizeLeadForList:r=>({...r}),isDallasLeadForList:()=>false,isDallasSheriffTaxSaleLeadForList:()=>false,contactSummaryAuthorized:()=>false,operationalLeads:operations,buildLeadIntakeStatus:()=>({}),console:{error(){throw Error('route failed');}}};vm.runInNewContext(source.slice(start,end),context);
let response;handler({query:{}},{json:v=>response=v,status(){throw Error('unexpected status');}});assert.equal(response.totalAll,rows.length);assert.equal(response.property_quality_counts.blocked,counts.blocked);assert.equal(response.leads[0].id,verified.id);assert(response.leads.every(row=>!shape.nonPropertySource(row)));assert.equal(response.has_more,true);assert.equal(JSON.stringify(rows),before);
console.log('Q1 follow-up synthetic batch '+JSON.stringify(counts)+'; source/heading retention, street forms/locality, venue negative, parity, actual pre-page ranking, unchanged authority and zero effects PASS');
