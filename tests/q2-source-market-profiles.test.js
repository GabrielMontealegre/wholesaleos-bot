'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),express=require('express');
const markets=require('../modules/sources/source-market-profiles'),policy=require('../modules/sources/distress-list-operational-policy'),technical=require('../modules/sources/distress-list-profiles');
const routeModule=require('../modules/research/research-queue-read-route');
const before=JSON.stringify(policy.PROFILES),expected={Atlanta:['Fulton','DeKalb','Clayton','Gwinnett','Cobb'],Charlotte:['Mecklenburg','Gaston','Union','Cabarrus'],Indianapolis:['Marion']};
assert.equal(markets.MARKETS.length,10);assert.equal(new Set(markets.MARKETS.map(item=>item.key)).size,10);
let total=0;
for(const [city,counties]of Object.entries(expected))assert.deepEqual(markets.MARKETS.filter(item=>item.city===city).map(item=>item.county),counties);
for(const market of markets.MARKETS){
 assert.deepEqual(require('../modules/research/deal-board-queue-service').defaultQueueSourceIdsForMarket(market),[],'new choices never borrow another market routing');
 assert(Object.isFrozen(market)&&Object.isFrozen(market.source_ids));assert.equal(market.review_only,true);
 const review=markets.reviewForMarket(market);assert.equal(review.metadata_only,true);assert.equal(review.not_lead_evidence,true);assert.equal(review.not_contact_permission,true);
 assert.equal(review.source_profiles.length,market.source_ids.length);total+=review.source_profiles.length;
 for(const source of review.source_profiles){const canonical=technical.profileForSourceId(source.source_id);assert.equal(canonical.county,market.county);assert.equal(canonical.state,market.state);assert.equal(source.source_url,canonical.source_url);assert.equal(source.source_checked_at,canonical.sample_checked_at);for(const field of ['enabled','runnable','auto_select','should_ingest'])assert.equal(source[field],false);}
}
assert.equal(total,35);
for(const bad of [{city:'Atlanta',county:'Fulton',state:'NC'},{city:'Charlotte',county:'Fulton',state:'GA'},{city:'Atlanta',county:'Unknown',state:'GA'},{city:['Atlanta'],county:'Fulton',state:'GA'},Object.create({city:'Atlanta',county:'Fulton',state:'GA'}),null])assert.equal(markets.reviewForMarket(bad),null);
let getters=0;const hostile={county:'Fulton',state:'GA'};Object.defineProperty(hostile,'city',{get(){getters++;throw Error('accessor');}});assert.equal(markets.reviewForMarket(hostile),null);assert.equal(getters,0);
assert.equal(markets.reviewForMarket({...markets.MARKETS[0],enabled:true,review_only:false}).review_only,true,'payload flags never activate a registered market');
const crypto=require('node:crypto'),original={fetch:global.fetch,now:Date.now,write:fs.writeFileSync,hash:crypto.createHash};let effects=0;
try{global.fetch=Date.now=fs.writeFileSync=crypto.createHash=()=>{effects++;throw Error('side effect');};for(const market of markets.MARKETS)markets.reviewForMarket(market);}
finally{global.fetch=original.fetch;Date.now=original.now;fs.writeFileSync=original.write;crypto.createHash=original.hash;}
assert.equal(effects,0);assert.equal(JSON.stringify(policy.PROFILES),before);
const browser={window:{APP:{page:'findme_scout'},WOSSourceMarketProfiles:markets.MARKETS,localStorage:{getItem:()=>null,setItem(){}},addEventListener(){}},document:{readyState:'loading',addEventListener(){}},URL,Set,AbortController,setTimeout,clearTimeout};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../dashboard/wos-public-deals.js'),'utf8'),browser);const hooks=browser.window.__wosPublicDealsTestHooks;
for(const market of markets.MARKETS){hooks.storeSelectedMarket(market.key);assert.equal(hooks.selectedMarket().county,market.county);const url=new URL(hooks.latestUrl(),'https://local.example.test');for(const key of ['city','county','state'])assert.equal(url.searchParams.get(key),market[key]);assert(hooks.sourceProfileReviewHtml({source_profile_review:markets.reviewForMarket(market)}).includes('data-source-profile-review'));}
hooks.storeSelectedMarket(markets.MARKETS[0].key);
const good=markets.reviewForMarket(markets.MARKETS[0]);
for(const patch of [{review_only:'true'},{metadata_only:false},{market:{city:'Dallas',county:'Dallas',state:'TX'}},{source_profiles:good.source_profiles.map(row=>({...row,enabled:true}))},{source_profiles:good.source_profiles.map(row=>({...row,source_url:'javascript:alert(1)'}))},{source_profiles:good.source_profiles.concat(good.source_profiles[0])}])assert(!hooks.sourceProfileReviewHtml({source_profile_review:{...good,...patch}}).includes('data-source-profile-review'));
assert(!hooks.sourceProfileReviewHtml({}).includes('data-source-profile-review'));hooks.storeSelectedMarket('__proto__');assert.equal(hooks.selectedMarket().key,'dallas');
let reads=0;const seen=[],app=express();
routeModule.registerResearchQueueReadRoutes(app,scope=>{assert.equal(scope,'deal_board:read');return(req,res,next)=>req.get('X-Fixture-Role')==='admin'?next():res.status(403).json({code:'ADMIN_REQUIRED'});},{authorizeSummary:()=>false,reviewSourceProfiles:markets.reviewForMarket,readSnapshot:({market})=>{reads++;seen.push(market);return {market,rows:[{id:'retained-fixture',sentinel:true}],source_profile_review:{version:1,review_only:true,source_profiles:[{source_url:'https://wrong-origin.example.test/'}]}};}});
(async()=>{
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));}),origin='http://127.0.0.1:'+server.address().port;
 try{
  const denied=await fetch(origin+routeModule.CURRENT_PATH);assert.equal(denied.status,403);assert.equal(reads,0);
  for(const market of markets.MARKETS){const query=new URLSearchParams({city:market.city,county:market.county,state:market.state,review_only:'false'});const response=await fetch(origin+routeModule.CURRENT_PATH+'?'+query,{headers:{'X-Fixture-Role':'admin'}});assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');const body=await response.json();assert.deepEqual(body.source_profile_review,markets.reviewForMarket(market));assert.deepEqual(body.rows,[{id:'retained-fixture',sentinel:true}]);assert(!JSON.stringify(body).includes('wrong-origin'));}
  const unknown=await(await fetch(origin+routeModule.CURRENT_PATH+'?city=Unknown&county=Unknown&state=GA',{headers:{'X-Fixture-Role':'admin'}})).json();assert(!Object.hasOwn(unknown,'source_profile_review'),'forged stored profile metadata is stripped even for unknown markets');
  assert.equal(JSON.stringify(policy.PROFILES),before);assert.equal(seen.length,11);
  console.log('Q2c:10 county choices/35 exact registered candidates disabled, pure no network/clock/write/hash, unknown/inherited/accessor/forged/wrong-market/URL refusal, canonical guarded GET/no-store/retained rows and no source activation PASS');
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
