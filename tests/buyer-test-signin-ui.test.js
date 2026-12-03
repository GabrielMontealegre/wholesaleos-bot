'use strict';
const assert=require('node:assert/strict'),express=require('express'),fs=require('node:fs'),path=require('node:path');
const {installDashboardStartupBarrier,waitForDashboardStartup}=require('./helpers/dashboard-startup');
const {probeProcessSpawn}=require('./helpers/process-capability'),{createFixtureApp}=require('../scripts/verify-marketplace-ui'),{launchChromiumWithResolvedBrowser}=require('../modules/research/playwright-browser-resolver');
const review=require('../modules/buyers/buyer-test-records');
(async()=>{
 if(!(await probeProcessSpawn()).available){console.log('SKIPPED: buyer test sign-in UI requires process spawn');return;}
 const fixture=createFixtureApp(),app=express();let signed=false,ready=true,reads=0,writes=0,login=0,browser;
 const store={users:[{id:'fixture-admin',role:'admin'}],buyers:[{id:'fixture-buyer',name:'SYNTHETIC BUYER'}]};
 function admin(req,res,next){req.currentUser={id:'fixture-admin',role:'admin'};next();}
 review.register(app,{db:{readDBStrict(){reads++;return store;},writeDB(){writes++;}},requireAdmin:admin,
  requireSignedAdmin:(req,res,next)=>signed?admin(req,res,next):res.status(401).json({code:'SESSION_REQUIRED'}),canManage:()=>signed,signInAvailable:()=>ready,now:()=> '2026-12-03T00:00:00.000Z'});
 app.post('/api/auth/login',express.json(),(req,res)=>{login++;if(req.body.pin!=='fixture-pin')return res.status(401).json({ok:false,code:'INVALID_PIN'});signed=true;res.json({ok:true,user:{id:'fixture-admin',role:'admin',name:'SYNTHETIC ADMIN'}});});
 app.use(fixture.app);
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));}),origin='http://127.0.0.1:'+server.address().port,external=[],unexpected=[],errors=[];
 try{
  browser=(await launchChromiumWithResolvedBrowser(require('playwright'),{headless:true})).browser;const context=await browser.newContext();
  await context.route('**/*',route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.host==='fonts.googleapis.com')return route.fulfill({contentType:'text/css',body:''});
   if(url.origin==='http://127.0.0.1:8797'&&url.pathname==='/helper/status')return route.fulfill({json:{paired:false}});
   if(url.origin!==origin){external.push(url.host);return route.abort();}
   if(!['GET','HEAD'].includes(request.method())&&url.pathname!=='/api/auth/login'){unexpected.push(url.pathname);return route.abort();}
   return route.continue();
  });
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.stack));await installDashboardStartupBarrier(page);
  for(const width of [1366,400,412]){
   const beforeReads=reads;
   signed=false;ready=true;await page.setViewportSize({width,height:width===1366?768:915});await page.goto(origin+'/dashboard/');await waitForDashboardStartup(page);
   await page.evaluate(()=>{WOSDashboardAuth.applyAuthenticatedUser(APP,{id:'fixture-admin',role:'admin'});APP.leads=[];APP.buyboxes=[{active:false}];navigate('buyers',null);});
   const step=page.getByRole('button',{name:'Sign in to manage test records',exact:true});await step.waitFor();
   assert.equal(await page.locator('[data-buyer-test-mark]').count(),0);assert.equal(reads,beforeReads,'capability reads no private records');
   await step.click();const panel=page.locator('[data-buyer-test-panel]');await panel.locator('[data-buyer-test-signin]').waitFor();
   assert.equal(await panel.locator('[data-buyer-test-save]').count(),0);assert.equal(await panel.getByRole('button',{name:'Close test records',exact:true}).count(),1);
   await page.waitForFunction(()=>[...document.querySelectorAll('[data-buyer-test-panel] img')].every(image=>image.complete&&image.naturalWidth>0));
   const bounds=await panel.locator('button').evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return {left:r.left,right:r.right,height:r.height};}));assert(bounds.every(r=>r.left>=0&&r.right<=width&&r.height>=44));
   if(process.argv.includes('--screenshots')){
    const dir=path.join(__dirname,'../docs/screens/2026-12-03-buyer-test-signin');fs.mkdirSync(dir,{recursive:true});
    await page.mouse.move(0,0);
    await page.evaluate(()=>{document.querySelectorAll('.buyer-list-cards').forEach(node=>node.style.visibility='hidden');});
    await page.screenshot({path:path.join(dir,'synthetic-signin-'+width+'.png')});
    await page.evaluate(()=>{document.querySelectorAll('.buyer-list-cards').forEach(node=>node.style.visibility='');});
   }
   await page.keyboard.press('Escape');assert.equal(await panel.count(),0);assert.equal(await page.evaluate(()=>APP.unlocked),true);
   await step.click();await panel.locator('[data-buyer-test-signin]').click();
   assert.equal(await panel.count(),0);await page.locator('#login').waitFor();assert.equal(await page.evaluate(()=>APP.unlocked),false);
   await page.locator('#pin').fill('fixture-pin');await page.locator('#unlock').click();
   await page.waitForFunction(()=>APP.unlocked&&APP.currentUser?.id==='fixture-admin');
   await page.evaluate(()=>navigate('buyers',null));await page.locator('[data-buyer-test-mark]').first().waitFor();
   await page.getByRole('button',{name:'Test records',exact:true}).click();await page.waitForFunction(()=>document.querySelector('[data-buyer-test-panel]')?.textContent.includes('Retained test records: 0'));
   await page.keyboard.press('Escape');assert.equal(writes,0);
  }
  assert.equal(login,3);const signedReads=reads;ready=false;signed=false;
  await page.evaluate(()=>{WOSDashboardAuth.lockIdentity(APP);WOSDashboardAuth.applyAuthenticatedUser(APP,{id:'fixture-admin',role:'admin'});navigate('buyers',null);});
  await page.getByRole('button',{name:'Sign in to manage test records',exact:true}).waitFor();await page.getByRole('button',{name:'Sign in to manage test records',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[data-buyer-test-panel]')?.textContent.includes('Secure sign-in is not configured'));
  assert.equal(await page.locator('[data-buyer-test-signin],[data-buyer-test-mark]').count(),0);assert.equal(reads,signedReads);assert.equal(writes,0);
  await page.evaluate(()=>WOSDashboardAuth.lockIdentity(APP));assert.equal(await page.locator('[data-buyer-test-panel]').count(),0);
  assert.deepEqual(external,[]);assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);fixture.assertUnchanged();
  console.log('Buyer test sign-in1366/400/412: no unsigned card actions/private reads, X/Escape, existing login works, signed controls restore, unconfigured fail-closed, zero buyer writes/egress PASS');
 }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
