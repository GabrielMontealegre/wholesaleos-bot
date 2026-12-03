'use strict';
const {installDashboardStartupBarrier,waitForDashboardStartup}=require('./helpers/dashboard-startup');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),express=require('express');
const {probeProcessSpawn}=require('./helpers/process-capability'),{createFixtureApp}=require('../scripts/verify-marketplace-ui'),{launchChromiumWithResolvedBrowser}=require('../modules/research/playwright-browser-resolver');
const review=require('../modules/buyers/buyer-test-records'),visibility=require('../modules/buyers/buyer-record-visibility'),fit=require('../modules/buyers/buyer-fit'),ops=require('../modules/research/operational-lead-eligibility'),finds=require('../modules/buyers/assistant-finds');
const now='2026-12-03T00:00:00.000Z';
const raw={users:[{id:'fixture-admin',role:'admin'}],buyers:[
 {id:'B-one',name:'Fixture Investor One',phone:'5550101111',email:'one@example.test',verified:true,verified_by:'fixture-admin',verified_at:now,source_url:'https://company.example.test/one',status:'Active',states:['TX'],buyTypes:['SFR']},
 {id:'B-find',name:'Fixture Investor Find',phone:'5550102222',email:'find@example.test',status:'Active',assistant_find:{name:'Fixture Investor Find',phone:'5550102222',email:'find@example.test',approval:'approved',classification:'end_buyer',first_seen_at:now,captured_at:now,states:['TX'],areas:[],buy_box:{state:'TX',types:['house']},history:[],status:'new',source_url:'https://company.example.test/find'}}],
 leads:[],reviewed_deals:[],activities:[{sentinel:'retained'}],settings:{sentinel:'retained'}};
(async()=>{
 if(!(await probeProcessSpawn()).available){console.log('SKIPPED: buyer test-record UI requires process spawn');return;}
 const fixture=createFixtureApp(),app=express();let store=structuredClone(raw),signed=true,role='admin',limited=false,reads=0,writes=0,browser;
 const db={readDBStrict(){reads++;return store;},writeDB(value){store=value;writes++;}};
 function admin(req,res,next){if(role!=='admin')return res.status(403).json({code:'ADMIN_REQUIRED'});req.currentUser={id:'fixture-admin',role};next();}
 review.register(app,{db,requireAdmin:admin,requireSignedAdmin:(req,res,next)=>admin(req,res,()=>signed?next():res.status(401).json({code:'SESSION_REQUIRED'})),canManage:()=>signed&&role==='admin',now:()=>now,
  limiter:(req,res,next)=>limited&&req.method==='POST'?res.status(429).json({code:'limited'}):next()});
 app.get('/api/buyers',(req,res)=>{const view=visibility.partition(store.buyers);res.json({buyers:view.visible.filter(fit.approvedForMatching).map(row=>({...fit.matchingBuyer(row),matching_eligible:ops.buyerEligible(row)})),withheld_test_records:view.withheld_test_records,total:view.visible.length});});
 app.get('/api/dashboard/buyers-found',(req,res)=>res.json(finds.listFinds(store,{now})));
 app.get('/api/fixture-buyer-counts',(req,res)=>res.json({buyers:visibility.partition(store.buyers).visible.length,finds:finds.listFinds(store,{now}).counts.total,matching:store.buyers.filter(ops.buyerEligible).length}));
 app.use(fixture.app);
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));}),origin='http://127.0.0.1:'+server.address().port,external=[],unexpected=[],posts=[],errors=[];
 try{
  browser=(await launchChromiumWithResolvedBrowser(require('playwright'),{headless:true})).browser;const context=await browser.newContext();
  await context.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.host==='fonts.googleapis.com')return route.fulfill({contentType:'text/css',body:''});
   if(url.origin==='http://127.0.0.1:8797'&&url.pathname==='/helper/status')return route.fulfill({json:{paired:false}});
   if(!request.url().startsWith(origin+'/')){external.push(url.host);return route.abort();}
   if(!['GET','HEAD'].includes(request.method())){
    if(request.method()==='POST'&&url.pathname==='/api/dashboard/buyer-test-records/B-find'){posts.push(request.postDataJSON());return route.continue();}
    unexpected.push(url.pathname);return route.abort();
   }
   return route.continue();
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.stack));
  async function capture(name,width){
   if(!process.argv.includes('--screenshots'))return;
   if(name==='buyers'&&width!==1366)await page.locator('[data-buyer-test-mark="B-find"]').evaluate(el=>el.closest('.buyer-list-cards>div').scrollIntoView({block:'center'}));
   if(name==='buyer-found')await page.locator('#wos-buyers-found [data-buyer-test-mark="B-find"]').evaluate(el=>el.scrollIntoView({block:'center'}));
   const dir=path.join(__dirname,'../docs/screens/2026-12-03-buyer-test-records');fs.mkdirSync(dir,{recursive:true});await page.mouse.move(0,0);
   await page.evaluate(()=>{
    const roots=[...document.querySelectorAll('.buyer-test-private,.buyer-list-cards>div>div:nth-child(1),.buyer-list-cards>div>div:nth-child(3),#wos-buyers-found h3,#wos-buyers-found .bf-contact')];
    const nodes=[...new Set(roots.flatMap(node=>[node,...node.querySelectorAll('*')]))];window.__buyerTestStyles=nodes.map(node=>({node,style:node.getAttribute('style')}));
    for(const node of nodes)for(const [key,value] of [['color','transparent'],['-webkit-text-fill-color','transparent'],['text-shadow','none']])node.style.setProperty(key,value,'important');
    for(const node of roots)node.style.setProperty('background','#31343a','important');
   });
   try{await page.screenshot({path:path.join(dir,'synthetic-'+name+'-'+width+'.png')});}
   finally{await page.evaluate(()=>{for(const {node,style} of window.__buyerTestStyles){if(style===null)node.removeAttribute('style');else node.setAttribute('style',style);}delete window.__buyerTestStyles;});}
  }
  await installDashboardStartupBarrier(page);
  for(const width of [1366,400,412]){
   store=structuredClone(raw);signed=true;role='admin';await page.setViewportSize({width,height:width===1366?768:915});await page.goto(origin+'/dashboard/');
   await waitForDashboardStartup(page);
   await page.waitForFunction(()=>APP.unlocked&&APP.currentUser?.role==='admin'&&APP.buyers.some(row=>row.id==='B-find'));
   await page.evaluate(()=>{WOSDashboardAuth.applyAuthenticatedUser(APP,{id:'fixture-admin',role:'admin'});APP.buyboxes=[{active:false}];APP.leads=[];BUYER_LIST_FILTER='';navigate('buyers',null);});
   const root=page.locator('[data-buyer-list]');
   try{await root.locator('[data-buyer-test-mark="B-find"]').waitFor();}catch(error){
    const state=await page.evaluate(()=>{
     let direct;try{const html=renderBuyers();direct={root:html.includes('data-buyer-list'),actions:html.includes('data-buyer-test-mark')};}catch(e){direct={error:e.name,stack:e.stack};}
     return {page:APP.page,admin:APP.isAdmin===true,roleAdmin:APP.currentUser?.role==='admin',unlocked:APP.unlocked===true,loaded:APP.buyers.length,marked:APP.buyers.filter(row=>row.test===true).length,roots:document.querySelectorAll('[data-buyer-list]').length,rendered:document.querySelectorAll('[data-buyer-list] .buyer-list-cards>div').length,buttons:document.querySelectorAll('[data-buyer-test-mark]').length,direct};
    });
    throw Error('Synthetic buyer-card control state '+JSON.stringify({width,...state}),{cause:error});
   }
   const commandBounds=await root.locator('[data-buyer-test-mark],[data-buyer-test-list]').evaluateAll(nodes=>nodes.map(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,height:r.height};}));assert(commandBounds.every(r=>r.left>=0&&r.right<=width&&r.height>=44));
   const beforeReads=reads;await capture('buyers',width);assert.equal(reads,beforeReads,'rendering adds no private test-review GET');
   await root.locator('[data-buyer-test-mark="B-find"]').click();const panel=page.locator('[data-buyer-test-panel]');await panel.locator('[data-buyer-test-save]').waitFor();
   assert.equal(await panel.getByRole('button',{name:'Close test records',exact:true}).count(),1);await capture('confirm-mark',width);
   await panel.locator('[data-buyer-test-save]').click();
   await page.waitForFunction(()=>document.querySelector('[data-buyer-test-status]')?.textContent.includes('Test mark saved'));
   assert.equal(store.buyers.length,2);assert.equal(store.buyers[1].test,true);assert.equal(store.buyers[1].test_record_review.history[0].by,'fixture-admin');
   assert.equal(await root.locator('[data-buyer-test-mark="B-find"]').count(),0);
   assert.deepEqual(await page.evaluate(async()=>await(await fetch('/api/fixture-buyer-counts')).json()),{buyers:1,finds:0,matching:1});
   assert.equal(await panel.locator('article').count(),1);assert.match(await panel.textContent(),/Marked by fixture-admin/);await capture('retained-test',width);
   const bounds=await panel.locator('button').evaluateAll(nodes=>nodes.map(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,height:r.height};}));assert(bounds.every(r=>r.left>=0&&r.right<=width&&r.height>=44));
   await panel.getByRole('button',{name:'Unmark',exact:true}).click();await panel.locator('[data-buyer-test-save]').waitFor();await panel.locator('[data-buyer-test-save]').click();
   await page.waitForFunction(()=>document.querySelector('[data-buyer-test-status]')?.textContent.includes('Test mark removed'));
   assert.deepEqual(await page.evaluate(async()=>await(await fetch('/api/fixture-buyer-counts')).json()),{buyers:2,finds:1,matching:2});
   const clean=row=>Object.fromEntries(Object.entries(row).filter(([key])=>!['test','test_record_review'].includes(key)));assert.deepEqual(clean(store.buyers[1]),clean(raw.buyers[1]));assert.deepEqual(store.activities,raw.activities);assert.deepEqual(store.settings,raw.settings);
   assert.equal(store.buyers[1].test_record_review.history.length,2);
   await page.keyboard.press('Escape');assert.equal(await page.locator('[data-buyer-test-panel]').count(),0,'private modal DOM is removed on close');
   await page.evaluate(()=>navigate('buyers_found',null));await page.locator('#wos-buyers-found [data-buyer-open="B-find"]').first().click();
   await page.locator('#wos-buyers-found [data-buyer-test-mark="B-find"]').waitFor();assert.equal(await page.locator('#wos-buyers-found [data-buyer-test-list]').count(),1);
   await capture('buyer-found',width);
   signed=false;await page.locator('#wos-buyers-found [data-buyer-test-list]').click();
   await page.waitForFunction(()=>document.querySelector('[data-buyer-test-panel]')?.textContent.includes('signed admin session is required'));
   assert.equal(await page.evaluate(()=>APP.unlocked),true,'unsigned hosted-style capability denial does not change PIN lock-off');await page.keyboard.press('Escape');signed=true;
   await page.evaluate(()=>{WOSDashboardAuth.applyAuthenticatedUser(APP,{id:'fixture-agent',role:'agent'});navigate('buyers',null);});
   assert.equal(await page.locator('[data-buyer-test-mark],[data-buyer-test-list]').count(),0);
  }
  assert.equal(writes,6);assert.equal(posts.length,6);for(const body of posts)assert.deepEqual(Object.keys(body).sort(),['expected_revision','test']);
  await page.evaluate(()=>{WOSDashboardAuth.applyAuthenticatedUser(APP,{id:'fixture-admin',role:'admin'});navigate('buyers',null);});limited=true;
  await page.locator('[data-buyer-test-mark="B-find"]').click();await page.locator('[data-buyer-test-save]').waitFor();await page.locator('[data-buyer-test-save]').click();
  await page.waitForFunction(()=>document.querySelector('[data-buyer-test-status]')?.textContent.includes('Too many requests'));await page.waitForTimeout(250);assert.equal(posts.length,7);assert.equal(writes,6);
  await page.evaluate(()=>WOSDashboardAuth.lockIdentity(APP));assert.equal(await page.locator('[data-buyer-test-panel]').count(),0);
  assert.deepEqual(external,[]);assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);fixture.assertUnchanged();
  console.log('Buyer test review actual1366/400/412: mark/unmark persists only flag+audit, Buyers/Buyers-found/matching counts restore, retained actor/time view, one X/Escape/private cleanup, signed capability/PIN-off/nonadmin/429-no-retry and zero egress/other writes PASS');
 }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
