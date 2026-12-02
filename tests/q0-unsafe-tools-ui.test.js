'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {probeProcessSpawn}=require('./helpers/process-capability');
const {createFixtureApp}=require('../scripts/verify-marketplace-ui');
const {launchChromiumWithResolvedBrowser}=require('../modules/research/playwright-browser-resolver');
const workspace=require('../modules/records/pipeline-workspace'),{priced,now}=require('./match-profit.test');
(async()=>{
 if(!(await probeProcessSpawn()).available){console.log('SKIPPED: Q0 safety UI requires process spawn');return;}
 const fixture=createFixtureApp({todayProof:true}),store={...priced(),pipeline_reports:[],pipeline_report_reviews:[],activities:[]};
 const server=await new Promise(resolve=>{const s=fixture.app.listen(0,'127.0.0.1',()=>resolve(s));});
 const base='http://127.0.0.1:'+server.address().port,external=[],writes=[],errors=[];let browser;
 try{
  browser=(await launchChromiumWithResolvedBrowser(require('playwright'),{headless:true})).browser;
  const context=await browser.newContext();
  await context.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.host==='fonts.googleapis.com')return route.fulfill({contentType:'text/css',body:''});
   if(u.origin==='http://127.0.0.1:8797'&&u.pathname==='/helper/status'&&req.method()==='GET')return route.fulfill({json:{paired:false}});
   if(!req.url().startsWith(base+'/')){external.push(u.hostname);return route.abort();}
   if(!['GET','HEAD'].includes(req.method())){writes.push(u.pathname);return route.abort();}
   if(u.pathname==='/helper/status')return route.fulfill({json:{paired:false}});
   if(u.pathname==='/api/dashboard/pipeline-workspace')return route.fulfill({json:workspace.build(store,{now,...workspace.readOptions({query:Object.fromEntries(u.searchParams)})})});
   if(u.pathname==='/api/contracts/templates')return route.fulfill({json:{templates:[{id:'safe',name:'Synthetic Assignment',category:'Assignment Contract'},{id:'retired',name:'Double Close Agreement',category:'Double Close Agreement'}]}});
   if(u.pathname==='/api/contracts/custom')return route.fulfill({json:{contracts:[{id:'retired-custom',name:'double_closing',category:'Custom'}]}});
   return route.continue();
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  async function capture(name,width){
   if(!process.argv.includes('--screenshots'))return;
   const dir=path.join(__dirname,'../docs/screens/2026-12-02-q0-unsafe-tools');fs.mkdirSync(dir,{recursive:true});
   await page.mouse.move(0,0);
   await page.screenshot({path:path.join(dir,'synthetic-'+name+'-'+width+'.png'),mask:[page.locator('[data-price-target]'),page.locator('.lead-card'),page.locator('[data-pipeline-row]')]});
  }
  async function bounds(selector){
   const rows=await page.locator(selector).evaluateAll(nodes=>nodes.filter(e=>e.getClientRects().length).map(e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right};}));
   assert(rows.every(r=>r.left>=-1&&r.right<=page.viewportSize().width+1),selector+' outside viewport');
  }
  for(const width of [1366,400,412]){
   await page.setViewportSize({width,height:915});await page.goto(base+'/dashboard/');
   await page.evaluate(()=>navigate('import',null));
   assert.equal(await page.locator('[data-retired-listing-pulls] button').count(),0);
   assert.equal(await page.getByRole('button',{name:/Run All Sources|Pull Redfin|Pull Zillow/i}).count(),0);
   await page.evaluate(async()=>{await runDataSource('redfin');await runAllDataSources();});
   await bounds('#content button');await capture('import',width);
   await page.evaluate(()=>navigate('states',null));await page.locator('#states-filter').waitFor();
   assert.equal(await page.getByRole('button',{name:/generate|populate|pull leads/i}).count(),0);
   await page.locator('#states-filter').fill('Texas');await page.evaluate(()=>wosRealPullState('TX'));
   await bounds('#states-grid button');await capture('states',width);
   await page.evaluate(()=>navigate('contracts_lib',null));await page.getByText('Synthetic Assignment',{exact:true}).waitFor();
   assert.equal(await page.getByText(/double[\s_-]*clos(?:e|ing)/i).count(),0);
   await page.getByRole('button',{name:'Upload Custom Contract'}).click();
   assert.equal(await page.locator('select option').filter({hasText:/double close/i}).count(),0);
   await page.evaluate(()=>closeModal());await bounds('#contracts-grid button');await capture('contracts',width);
   await page.evaluate(()=>navigate('pipeline',null));await page.getByRole('button',{name:'Add price report',exact:true}).click();
   await page.getByRole('heading',{name:'Add price report',exact:true}).waitFor();
   assert.deepEqual(await page.locator('[data-price-field=path] option').evaluateAll(nodes=>nodes.map(e=>e.value)),['','assignment']);
   await bounds('#pipeline-review-dialog');await capture('price',width);await page.keyboard.press('Escape');
  }
  assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);fixture.assertUnchanged();
  console.log('Q0a UI1366/400/412: unsafe pulls inert, saved states reachable, unsupported templates/options absent, assignment-only price editor; no writes/egress/errors PASS');
 }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
