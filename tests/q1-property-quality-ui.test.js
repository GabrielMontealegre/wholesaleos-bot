'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {probeProcessSpawn}=require('./helpers/process-capability'),{createFixtureApp}=require('../scripts/verify-marketplace-ui');
const {launchChromiumWithResolvedBrowser}=require('../modules/research/playwright-browser-resolver');
const {installDashboardStartupBarrier,waitForDashboardStartup}=require('./helpers/dashboard-startup');
const quality=require('../modules/leads/property-quality'),ops=require('../modules/research/operational-lead-eligibility');
const base={id:'fixture-proof',address:'100 Test St, Example City, TX 75001',city:'Example City',county:'Example',state:'TX',zip:'75001',source_url:'https://county.example.gov/notices/fixture.pdf',source_kind:'official_public_record',source_structured_address_verified:true,source_proof_text:'Property address: 100 Test St, Example City, TX 75001.',status:'New Lead',owner_name:'Column2'};
const raw=[{...base,id:'fixture-heading',address:'Column2',source_proof_text:'<img src=x onerror="window.__q1Xss=true"> synthetic excerpt'},{...base,id:'fixture-venue',property_address_origin:'sale_venue'},
 {...base,id:'fixture-plausible',address:'200 Sample St, Example City, TX 75001',source_structured_address_verified:false,source_proof_text:''},{...base,property_address:base.address,address:'Case 1234 probate docket lookup'}];
const project=rows=>rows.map(row=>({...row,property_quality:quality.classify(row),operational_eligibility:ops.classify(row)}));
(async()=>{
 if(!(await probeProcessSpawn()).available){console.log('SKIPPED: Q1 UI requires process spawn');return;}
 const fixture=createFixtureApp(),server=await new Promise(resolve=>{const s=fixture.app.listen(0,'127.0.0.1',()=>resolve(s));});
 const origin='http://127.0.0.1:'+server.address().port,external=[],writes=[],errors=[];let browser,rows=project(raw),sourceReads=0;
 try{
  browser=(await launchChromiumWithResolvedBrowser(require('playwright'),{headless:true})).browser;const context=await browser.newContext();
  await context.route('**/*',async route=>{
   const r=route.request(),url=new URL(r.url());
   if(url.host==='fonts.googleapis.com')return route.fulfill({contentType:'text/css',body:''});
   if(url.origin==='http://127.0.0.1:8797'&&url.pathname==='/helper/status')return route.fulfill({json:{paired:false}});
   if(r.url()===base.source_url){sourceReads++;return route.fulfill({contentType:'text/plain',body:'SYNTHETIC SOURCE FIXTURE'});}
   if(!r.url().startsWith(origin+'/')){external.push(url.host);return route.abort();}
   if(!['GET','HEAD'].includes(r.method())){writes.push(url.pathname);return route.abort();}
   if(url.pathname==='/api/leads')return route.fulfill({json:{leads:rows,total:rows.length,totalAll:rows.length,totalFiltered:rows.length,property_quality_counts:quality.counts(rows)}});
   if(url.pathname==='/api/buyers')return route.fulfill({json:{buyers:[],withheld_test_records:3}});
   return route.continue();
  });
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.stack));
  await installDashboardStartupBarrier(page);
  async function capture(name,width){if(!process.argv.includes('--screenshots'))return;const dir=path.join(__dirname,'../docs/screens/2026-12-02-q1-property-quality');fs.mkdirSync(dir,{recursive:true});await page.mouse.move(0,0);await page.screenshot({path:path.join(dir,'synthetic-'+name+'-'+width+'.png'),maskColor:'#31343a',mask:[page.locator('.property-review-private'),page.locator('tr[data-lead-id]>td:nth-child(2)')]});}
  for(const width of [1366,400,412]){
   rows=project(raw);await page.setViewportSize({width,height:width===1366?768:915});await page.goto(origin+'/dashboard/');
   await waitForDashboardStartup(page);
   await page.evaluate(rows=>{APP.leads=rows;APP.filtered=rows;APP._leadsTotalAll=rows.length;APP._leadsTotalFiltered=rows.length;navigate('leads',null);},rows);
   const review=page.locator('[data-property-review]');await review.waitFor();
   assert.match(await review.locator('[data-property-review-counts]').textContent(),/Loaded records: 4\. Source-proved addresses: 1\. Plausible, not verified: 1\. Blocked for property review: 2\./);
   assert.match(await page.locator('#lead-intake-status').textContent(),/Loaded properties 2.*Loaded blocked 2.*Active shown 2/);
   assert.deepEqual(await page.evaluate(()=>leadQueueVisibleLeads(APP.leads).map(row=>row.id)),['fixture-proof','fixture-plausible']);
   assert.equal(await page.evaluate(()=>APP.leads.length),4);
   assert.equal(await page.evaluate(()=>leadQueueAddress(APP.leads[3])),base.address);
   assert.equal(await page.evaluate(()=>APP.leads[3].address),'Case 1234 probate docket lookup','stored original is retained');
   assert.equal(await page.evaluate(()=>APP.leads[3].property_quality.address_origin),'property_address');
   assert.equal(await page.evaluate(()=>leadQueuePropertyQuality({...APP.leads[3],property_address:'300 Other St, Example City, TX 75001'}).status),'plausible','stale projection cannot prove the changed address');
   assert.equal(await page.evaluate(()=>leadQueuePropertyQuality({...APP.leads[3],property_quality:{...APP.leads[3].property_quality,reported_address:'999 Forged St, Example City, TX 75001'}}).status),'plausible','forged projection cannot replace current raw address');
   assert.equal(await page.evaluate(()=>leadQueuePropertyQuality({...APP.leads[3],source_kind:'auto_generated',property_quality:{...APP.leads[3].property_quality,status:'verified'}}).status),'blocked');
   assert.equal(await page.evaluate(()=>leadQueuePropertyQuality({...APP.leads[3],test:true}).status),'blocked');
   await review.scrollIntoViewIfNeeded();await capture('properties-first',width);
   await review.locator('summary').click();await review.locator('.property-review-row').first().waitFor({state:'visible'});
   assert.equal(await review.locator('.property-review-row').count(),2);assert.equal(await review.getByText('The address field contains an import heading or placeholder.',{exact:true}).count(),1);
   assert.equal(await review.getByText('The source identifies this as a mailing, office or sale-location address.',{exact:true}).count(),1);
   const bounds=await review.locator('summary,button,a').evaluateAll(nodes=>nodes.map(e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,height:r.height};}));assert(bounds.every(r=>r.left>=0&&r.right<=width&&r.height>=44));
   const link=review.getByRole('link',{name:'Review source'}).first();assert.equal(await link.getAttribute('rel'),'noopener noreferrer');
   const popupPromise=context.waitForEvent('page');await link.click();const popup=await popupPromise;await popup.waitForLoadState();assert.equal(popup.url(),base.source_url);await popup.close();
   const before=await page.evaluate(()=>JSON.stringify(APP.leads));
   await review.getByRole('button',{name:'Open retained record'}).first().click();await page.locator('[data-property-record-review]').waitFor({state:'visible'});
   assert.equal(await page.locator('[data-property-record-review]').evaluate(el=>el===document.activeElement),true);
   assert.equal(await page.locator('[data-property-record-review] [data-panel-dismiss]').count(),1);await capture('retained-record',width);
   await page.keyboard.press('Escape');await page.locator('[data-property-record-review]').waitFor({state:'detached'});
   await review.getByRole('button',{name:'Open retained record'}).first().click();await page.getByRole('button',{name:'Close retained record',exact:true}).click();await page.locator('[data-property-record-review]').waitFor({state:'detached'});
   assert.equal(await page.evaluate(()=>JSON.stringify(APP.leads)),before);
   assert.equal(await page.evaluate(()=>window.__q1Xss===true),false);
   await review.scrollIntoViewIfNeeded();await capture('blocked-review',width);
   rows=project(raw.slice(0,2));await page.evaluate(async()=>{await loadLeadsFromAPI({resetPage:true});});
   await page.waitForFunction(()=>document.querySelector('[data-property-review-counts]')?.textContent.includes('Loaded records: 2.'));
   assert.match(await page.locator('[data-property-review-counts]').textContent(),/Blocked for property review: 2\./);assert.equal(await page.evaluate(()=>leadQueueVisibleLeads(APP.leads).length),0);assert.equal(await page.evaluate(()=>APP.leads.length),2);
   assert.match(await page.locator('#lead-intake-status').textContent(),/Loaded properties 0.*Loaded blocked 2.*Active shown 0/);
   assert.equal(await page.evaluate(()=>APP._withheldTestBuyers),3,'actual final hydration retains the buyer withholding count');
  }
  await page.locator('[data-property-review] summary').click();await page.locator('[data-q1-open]').first().click();await page.locator('[data-property-record-review]').waitFor({state:'visible'});
  await page.evaluate(()=>window.dispatchEvent(new Event('wos:session-ended')));await page.locator('[data-property-record-review]').waitFor({state:'detached'});
  assert.equal(sourceReads,3);assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);fixture.assertUnchanged();
  console.log('Q1 actual dashboard1366/400/412: plausible/source-proved first, retained blocked counts/reasons, working source/record/X/Escape, all-blocked truth, final hydration counts, fitted44px controls and zero writes/egress/errors PASS');
 }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
