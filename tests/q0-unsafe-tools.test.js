'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const {installRefuseLiveNetwork}=require('./helpers/refuse-live-network');
const network=installRefuseLiveNetwork();
const guard=require('../modules/security/listing-egress-guard'),templates=require('../modules/contract_templates');
const reports=require('../modules/records/pipeline-reports'),client=require('../modules/research/scraper-api-client');
const radar=require('../modules/sources/listing-radar-acquisition-adapter'),fsbo=require('../modules/sources/dallas-fsbo-contact-acquisition-adapter');
async function prove(){
 const server=fs.readFileSync(path.join(root,'server.js'),'utf8').replace(/\r\n/g,'\n'),start=server.indexOf('function allowLegacyListingRoute('),end=server.indexOf('\n}\n',start)+2;
 assert(start>=0&&end>start);const context={listingEgressGuard:guard,process:{env:{WOS_ENABLE_LEGACY_LISTING_FETCH:'true'}}};
 vm.runInNewContext(server.slice(start,end)+';this.allow=allowLegacyListingRoute;',context);
 let response;const res={status(code){this.code=code;return this;},json(value){response=value;}};
 assert.equal(context.allow('POST /api/datasources/redfin',res),false);assert.equal(res.code,503);assert.equal(response.code,'LEGACY_LISTING_FETCH_DISABLED');
 assert(server.includes("app.post('/api/states/populate'"));assert(server.includes('DISABLED - AI lead generation removed'));
 let calls=0;const axios=require('axios'),get=axios.get,fetch=global.fetch;
 axios.get=async()=>{calls++;throw Error('fixture_network_refused');};global.fetch=async()=>{calls++;throw Error('fixture_network_refused');};
 try{
  const sources=require('../modules/datasources');
  await assert.rejects(sources.scrapeRedfin([]),e=>e.code==='LEGACY_LISTING_FETCH_DISABLED');
  await assert.rejects(sources.scrapeZillowDeals([]),e=>e.code==='LEGACY_LISTING_FETCH_DISABLED');
  const scraper=require('../modules/scraper');
  assert.equal(await scraper.getRedfinComps('Synthetic property','TX'),null);
  assert.equal(await scraper.getRealtorComps('Synthetic property','TX'),null);
  assert.equal((await scraper.getZillowData('Synthetic property','TX')).dataSource,'Zillow (link only)');
  assert.equal(calls,0);
  for(const host of ['zillow.com','www.redfin.com','realtor.com','trulia.com']){
   const value=await client.scraperFetch('https://'+host+'/synthetic',{env:{SCRAPERAPI_KEY:'fixture-not-a-credential'},axios_impl:axios});
   assert.equal(value.reason_code,'LISTING_EGRESS_DISABLED');assert.equal(value.ok,false);
  }
  const env={WOS_ENABLE_LEGACY_LISTING_FETCH:'true'},url='https://www.zillow.com/homedetails/100-Main-St-Dallas-TX-75201/1_zpid/';
  assert.equal((await fsbo.fetchContactPageEvidence(url,{env})).status,'listing_egress_disabled');
  assert.equal((await radar.fetchListingPageEvidence(url,{env})).blocked_reason,'listing_egress_disabled');
  const inherited=Object.assign(Object.create({page_fetch_impl:()=>{throw Error('prototype transport');},fetch_impl:()=>{throw Error('prototype transport');},use_fetch_for_listing_pages:true}),{env});
  assert.equal((await radar.fetchListingPageEvidence(url,inherited)).blocked_reason,'listing_egress_disabled');
  assert.equal((await fsbo.fetchContactPageEvidence(url,inherited)).status,'listing_egress_disabled');assert.equal(calls,0);
  let bodyRead=false;global.fetch=async(_,options)=>{calls++;assert.equal(options.redirect,'manual');return {ok:false,status:302,url:'https://www.fsbo.com/listings/listings/show/id/4/',headers:{get:()=>''},text:async()=>{bodyRead=true;return '';}};};
  await fsbo.fetchContactPageEvidence('https://www.fsbo.com/listings/listings/show/id/4/',{env});assert.equal(calls,1);assert.equal(bodyRead,false);
 }finally{axios.get=get;global.fetch=fetch;}
 const original=JSON.stringify(templates.TEMPLATES),retired=templates.TEMPLATES.find(t=>/double close/i.test(t.name));assert(retired);
 assert(!templates.getTemplates().includes(retired));assert.equal(templates.getTemplate(retired.id),undefined);assert.deepEqual(templates.getTemplatesByCategory(retired.category),[]);
 for(const category of ['Double Close Agreement','double_close','Double-closing','double closing'])assert.equal(templates.supportedTemplate({category}),false);
 assert.equal(templates.supportedTemplate({category:'Assignment Contract',name:'Synthetic template'}),true);assert.equal(JSON.stringify(templates.TEMPLATES),original);
 const untouched={pipeline_reports:[]};assert.throws(()=>reports.upsert(untouched,{path:'double_close'},{}),e=>e.code==='find_pipeline_closing_path_not_supported');assert.deepEqual(untouched,{pipeline_reports:[]});
 const editor=require('../dashboard/wos-pipeline-report-review');assert(!editor.priceMarkup(null,true).includes('double_close'));
 assert.throws(()=>editor.newPriceDraft({record_ref:'WOS-FL-0001',buyer_ref:'BUY-0001',next_date:'2026-12-03',next_step:'Review source',path:'double_close'},'price-00000000-0000-4000-8000-000000000000'));
 const outreach={module:{exports:{}},require(name){if(name==='../db')return {readDB(){throw Error('Unexpected read');},writeDB(){throw Error('Unexpected write');}};throw Error('Unexpected dependency');}};
 vm.runInNewContext(fs.readFileSync(path.join(root,'modules/outreach.js'),'utf8'),outreach);
 assert.doesNotMatch(outreach.module.exports.generateBuyerIntroEmail({name:'Synthetic buyer'}).body,/double close/i);
 assert.match(require('../dashboard/glossary.json')['Double close'],/Not supported/);
 console.log('Q0a: hosted legacy OFF despite switch, direct/proxy listing calls0, redirect stop, inherited transport refusal, unsupported templates/new paths withheld with history intact, drafts and unchanged clock assertions PASS');
}
prove().finally(()=>network.restore()).catch(error=>{console.error(error);process.exitCode=1;});
