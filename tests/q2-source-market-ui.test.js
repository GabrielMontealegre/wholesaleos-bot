'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),express=require('express');
const {probeProcessSpawn}=require('./helpers/process-capability'),{installDashboardStartupBarrier,waitForDashboardStartup}=require('./helpers/dashboard-startup');
const {createFixtureApp}=require('../scripts/verify-marketplace-ui'),{launchChromiumWithResolvedBrowser}=require('../modules/research/playwright-browser-resolver');
const profiles=require('../modules/sources/source-market-profiles'),routeModule=require('../modules/research/research-queue-read-route');
const representative=new Set(['atlanta_fulton','charlotte_mecklenburg','indianapolis_marion']);
(async()=>{
 if(!(await probeProcessSpawn()).available){console.log('SKIPPED: Q2 source-market UI requires process spawn');return;}
 const fixture=createFixtureApp(),app=express();const snapshots=[];
 app.get(routeModule.CURRENT_PATH,routeModule.createResearchQueueHandler({authorizeSummary:()=>false,reviewSourceProfiles:profiles.reviewForMarket,readSnapshot:({market})=>{snapshots.push(market);return {market,rows:[],counts:{total:0},has_snapshot:false,auto_run:{enabled:false}};}}));app.use(fixture.app);
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));}),origin='http://127.0.0.1:'+server.address().port;
 let browser;const external=[],writes=[],errors=[];let sourceClicks=0;
 const sourceUrls=new Set(profiles.MARKETS.flatMap(market=>profiles.reviewForMarket(market).source_profiles.map(source=>source.source_url)));
 try{
  browser=(await launchChromiumWithResolvedBrowser(require('playwright'),{headless:true})).browser;
  for(const width of [1366,400,412]){
   let fault='',requests=0,held=null,hold=false,heldReady;
   const heldStarted=new Promise(resolve=>{heldReady=resolve;});
   const context=await browser.newContext({viewport:{width,height:width===1366?768:915}});
   await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.host==='fonts.googleapis.com')return route.fulfill({contentType:'text/css',body:''});
    if(url.origin==='http://127.0.0.1:8797'&&url.pathname==='/helper/status')return route.fulfill({json:{paired:false}});
    if(sourceUrls.has(url.href)){sourceClicks++;return route.fulfill({contentType:'text/html',body:'SYNTHETIC SOURCE INDEX - no property records'});}
    if(url.origin!==origin){external.push(url.host);return route.abort();}
    if(!['GET','HEAD'].includes(request.method())){writes.push(url.pathname);return route.abort();}
    if(url.pathname===routeModule.CURRENT_PATH){
     requests++;
     if(fault==='wrong_market')return route.fulfill({json:{source_profile_review:profiles.reviewForMarket(profiles.MARKETS[0]),rows:[]}});
     if(fault==='403'||fault==='429')return route.fulfill({status:Number(fault),json:{code:'fixture_denied'}});
     if(hold&&url.searchParams.get('county')==='Fulton'){
      await new Promise(resolve=>{held=resolve;heldReady();});
      try{return await route.continue();}catch(_){return;}
     }
    }
    return route.continue();
   });
   const page=await context.newPage();page.on('pageerror',error=>errors.push(error.stack));await installDashboardStartupBarrier(page);await page.goto(origin+'/dashboard/');await waitForDashboardStartup(page);
   await page.evaluate(()=>{WOSDashboardAuth.applyAuthenticatedUser(APP,{id:'fixture-admin',role:'admin'});navigate('findme_scout',null);});
   const select=page.locator('#wos-public-deals-market');await select.waitFor();assert.equal(await select.locator('option').count(),16);
   for(const market of profiles.MARKETS){
    await select.selectOption(market.key);
    await page.waitForFunction(label=>document.querySelector('[data-source-profile-review] h3')?.textContent===label,market.label);
    assert.equal(await page.locator('[data-source-profile]').count(),market.source_ids.length);
    assert.equal(await page.locator('#wos-public-deals-run').isVisible(),false);assert.equal(await page.locator('#wos-public-deals-auto').isVisible(),false);
    assert.match(await page.locator('[data-source-profile-review]').textContent(),/Live source access: not checked/);
    const bounds=await select.boundingBox();assert(bounds&&bounds.x>=0&&bounds.x+bounds.width<=width&&bounds.height>=44);
    const links=await page.locator('[data-source-profile] a').evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return {left:r.left,right:r.right,height:r.height,rel:node.rel};}));assert(links.every(link=>link.left>=0&&link.right<=width&&link.height>=44&&link.rel.includes('noopener')&&link.rel.includes('noreferrer')));
    await page.waitForFunction(()=>[...document.querySelectorAll('[data-source-profile] img')].every(image=>image.complete&&image.naturalWidth>0));
    await page.evaluate(()=>{document.getElementById('wos-public-deals-run').click();const auto=document.getElementById('wos-public-deals-auto');auto.checked=true;auto.dispatchEvent(new Event('change',{bubbles:true}));});
    if(representative.has(market.key)){
     if(process.argv.includes('--screenshots')){const dir=path.join(__dirname,'../docs/screens/2026-12-03-q2-source-markets');fs.mkdirSync(dir,{recursive:true});await page.locator('#wos-public-deals').scrollIntoViewIfNeeded();await page.mouse.move(0,0);await page.screenshot({path:path.join(dir,'synthetic-'+market.key+'-'+width+'.png'),maskColor:'#31343a',mask:[page.locator('.buyer-test-private,.q2-private')]});}
     const popupPromise=context.waitForEvent('page');await page.locator('[data-source-profile] a').first().click();const popup=await popupPromise;await popup.waitForLoadState();await popup.close();
    }
   }
   assert.equal(writes.length,0,'candidate market events never submit collection or activation');
   fault='wrong_market';await page.evaluate(()=>__wosPublicDealsTestHooks.fetchLatest(document.getElementById('wos-public-deals')));await page.waitForFunction(()=>document.querySelector('.wos-public-deals-body')?.textContent.includes('Source profile review unavailable'));assert.equal(await page.locator('[data-source-profile]').count(),0);
   for(const code of ['403','429']){fault=code;await page.evaluate(()=>__wosPublicDealsTestHooks.fetchLatest(document.getElementById('wos-public-deals')));const before=requests;await page.waitForTimeout(250);assert.equal(requests,before,'no automatic failure retry');assert.equal(await page.locator('[data-source-profile]').count(),0);}
   fault='';hold=true;await select.selectOption('atlanta_fulton');
   await page.evaluate(()=>{__wosPublicDealsTestHooks.fetchLatest(document.getElementById('wos-public-deals'));});
   let timer;try{await Promise.race([heldStarted,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('fixture_held_request_not_started')),10000);})]);}finally{clearTimeout(timer);}
   assert.equal(typeof held,'function');await select.selectOption('charlotte_mecklenburg');held();
   await page.waitForFunction(()=>document.querySelector('[data-source-profile-review] h3')?.textContent==='Charlotte / Mecklenburg, NC');
   hold=false;
   await page.evaluate(()=>WOSDashboardAuth.lockIdentity(APP));await page.locator('#wos-public-deals').waitFor({state:'detached'});assert.equal(await page.locator('[data-source-profile]').count(),0);
   await context.close();
  }
  assert.equal(sourceClicks,9);assert.deepEqual(external,[]);assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);fixture.assertUnchanged();
  console.log('Q2c actual1366/400/412: all10 county markets/35 disabled profile links, scoped GET only, no collection/activation writes, wrong-market/403429 no retry, stale/signout cleanup and source-link fixtures PASS');
 }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
