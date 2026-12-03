'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {probeProcessSpawn}=require('./helpers/process-capability'),{createFixtureApp}=require('../scripts/verify-marketplace-ui');
const {launchChromiumWithResolvedBrowser}=require('../modules/research/playwright-browser-resolver');
const {installDashboardStartupBarrier,waitForDashboardStartup}=require('./helpers/dashboard-startup');
const rows=[{id:'visible',name:'Fixture visible buyer',matching_eligible:true,phone:'555-0100'},
 {id:'unproven',name:'Synthetic Materials Buyer',matching_eligible:false,test:'true'},
 {id:'hidden-one',name:'WITHHELD PRIVATE FIXTURE ONE',test:true,matching_eligible:true},
 {id:'hidden-two',name:'WITHHELD PRIVATE FIXTURE TWO',proof:{fixture:true},matching_eligible:true}];
(async()=>{
 if(!(await probeProcessSpawn()).available){console.log('SKIPPED: Q0c UI requires process spawn');return;}
 const fixture=createFixtureApp(),server=await new Promise(resolve=>{const s=fixture.app.listen(0,'127.0.0.1',()=>resolve(s));});
 const base='http://127.0.0.1:'+server.address().port,external=[],writes=[],errors=[];let browser;
 try{
  browser=(await launchChromiumWithResolvedBrowser(require('playwright'),{headless:true})).browser;
  const context=await browser.newContext();
  await context.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.host==='fonts.googleapis.com')return route.fulfill({contentType:'text/css',body:''});
   if(url.origin==='http://127.0.0.1:8797'&&url.pathname==='/helper/status')return route.fulfill({json:{paired:false}});
   if(!request.url().startsWith(base+'/')){external.push(url.host);return route.abort();}
   if(!['GET','HEAD'].includes(request.method())){writes.push(url.pathname);return route.abort();}
   if(url.pathname==='/api/buyers')return route.fulfill({json:{buyers:rows,total:rows.length,withheld_test_records:3}});
   if(url.pathname==='/api/buyboxes')return route.fulfill({json:{buyboxes:[{active:false}]}});
   return route.continue();
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.stack));
  await installDashboardStartupBarrier(page);
  for(const width of [1366,400,412]){
   await page.setViewportSize({width,height:width===1366?768:915});await page.goto(base+'/dashboard/');
   await waitForDashboardStartup(page);
   await page.evaluate(rows=>{
    APP.buyers=rows;
    APP._withheldTestBuyers=3;APP.buyboxes=[{active:false}];APP.leads=[];BUYER_LIST_FILTER='';navigate('buyers',null);
   },rows);
   const root=page.locator('[data-buyer-list]');await root.waitFor();
   const before=await page.evaluate(()=>JSON.stringify(APP.buyers));
   assert.equal(await root.getByText('WITHHELD PRIVATE FIXTURE ONE',{exact:true}).count(),0);
   assert.equal(await root.getByText('WITHHELD PRIVATE FIXTURE TWO',{exact:true}).count(),0);
   assert.equal(await root.getByText('Synthetic Materials Buyer',{exact:true}).count(),1,'name suspicion never marks or hides records');
   assert.equal(await root.locator('.buyer-list-cards > div').count(),2);
   assert.match(await root.locator('[data-buyer-test-count]').textContent(),/Stored test records withheld: 3\. Cached test records withheld: 2\./);
   const bounds=await root.locator('.buyer-list-cards > div,.buyer-list-counts > div,input').evaluateAll(nodes=>nodes.map(e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right};}));
   assert(bounds.every(r=>r.left>=0&&r.right<=width),'buyer controls/cards fit viewport');
   if(process.argv.includes('--screenshots')){
    const dir=path.join(__dirname,'../docs/screens/2026-12-02-q0-buyer-visibility');fs.mkdirSync(dir,{recursive:true});
    await page.screenshot({path:path.join(dir,'synthetic-buyers-'+width+'.png'),maskColor:'#31343a',mask:[root.locator('.buyer-list-cards>div>div:nth-child(1),.buyer-list-cards>div>div:nth-child(3)')]});
   }
   await root.locator('input').fill('Fixture visible');
   await page.waitForFunction(()=>document.querySelectorAll('[data-buyer-list] .buyer-list-cards>div').length===1);
   assert.equal(await page.evaluate(()=>JSON.stringify(APP.buyers)),before,'filter never deletes or marks stored/cache rows');
   await page.evaluate(()=>{APP._withheldTestBuyers=null;BUYER_LIST_FILTER='';render();});
   assert.match(await page.locator('[data-buyer-test-count]').textContent(),/Stored test records withheld: Not measured/);
  }
  assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);fixture.assertUnchanged();
  console.log('Q0c actual buyer list1366/400/412: explicit flags withheld/counts truthful, unproven names retained, search/no-cache mutation, fitted cards and zero writes/egress/errors PASS');
 }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
