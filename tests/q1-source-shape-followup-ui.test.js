'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {probeProcessSpawn}=require('./helpers/process-capability'),{createFixtureApp}=require('../scripts/verify-marketplace-ui');
const {launchChromiumWithResolvedBrowser}=require('../modules/research/playwright-browser-resolver');
const quality=require('../modules/leads/property-quality'),operations=require('../modules/research/operational-lead-eligibility');
const base={address:'100 Test St, Example City, TX 75001',city:'Example City',county:'Example',state:'TX',zip:'75001',source_kind:'official_public_record',source_url:'https://county.example.gov/notices/fixture.pdf',source_structured_address_verified:false,source_proof_text:'',status:'New Lead'};
const raw=[...['source','source_type','_source_module'].map((key,index)=>({...base,id:'synthetic-court-'+index,[key]:'courthouse:Example'})),
 {...base,id:'synthetic-directory',source:'raw/government_directory'},
 ...['100 CONTEMPT OF COURT CONTRACT','PENDING NOTICE 209 BRYAN ST'].map((address,index)=>({...base,id:'synthetic-heading-'+index,address})),
 ...['1234 FM 1187','500 Broadway','12 Oak Cv'].map((address,index)=>({...base,id:'synthetic-street-'+index,address})),
 {...base,id:'synthetic-subject-notice',source:'trustee_notice',source_proof_text:'Property address: 100 Test St, Example City, TX 75001. Sale venue: Example County courthouse, 200 Other St, Example City, TX 75001.'},
 {...base,id:'synthetic-proved',source_structured_address_verified:true,source_proof_text:'Property address: 100 Test St, Example City, TX 75001.'}];
const projected=raw.map(row=>({...row,property_quality:quality.classify(row),operational_eligibility:operations.classify(row)})),counts=quality.counts(raw),frozen=JSON.stringify(raw);
(async()=>{
 if(!(await probeProcessSpawn()).available){console.log('SKIPPED: Q1 follow-up UI requires process spawn');return;}
 const fixture=createFixtureApp(),server=await new Promise(resolve=>{const s=fixture.app.listen(0,'127.0.0.1',()=>resolve(s));}),origin='http://127.0.0.1:'+server.address().port;
 let browser,sourceReads=0;const writes=[],external=[],errors=[];
 try{
  browser=(await launchChromiumWithResolvedBrowser(require('playwright'),{headless:true})).browser;const context=await browser.newContext();
  await context.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.host==='fonts.googleapis.com')return route.fulfill({contentType:'text/css',body:''});
   if(url.origin==='http://127.0.0.1:8797'&&url.pathname==='/helper/status')return route.fulfill({json:{paired:false}});
   if(request.url()===base.source_url){sourceReads++;return route.fulfill({contentType:'text/plain',body:'SYNTHETIC SOURCE FIXTURE'});}
   if(!request.url().startsWith(origin+'/')){external.push(url.host);return route.abort();}
   if(!['GET','HEAD'].includes(request.method())){writes.push(url.pathname);return route.abort();}
   if(url.pathname==='/api/leads')return route.fulfill({json:{leads:projected,total:projected.length,totalAll:projected.length,totalFiltered:projected.length,property_quality_counts:counts}});
   return route.continue();
  });
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.stack));
  async function capture(name,width){
   if(!process.argv.includes('--screenshots'))return;
   await page.waitForFunction(()=>!document.querySelector('#toast-container .toast'));
   const focus=name==='properties-first'?page.locator('[data-property-review]'):name==='retained-blocked'?page.locator('.property-review-row').first():null;
   if(focus)await focus.evaluate(el=>el.scrollIntoView({block:'center'}));
   const dir=path.join(__dirname,'../docs/screens/2026-12-02-q1-source-shape');fs.mkdirSync(dir,{recursive:true});await page.mouse.move(0,0);
   await page.evaluate(()=>{const nodes=[...document.querySelectorAll('.property-review-private,tr[data-lead-id]>td:nth-child(2)')];window.__q1ScreenshotStyles=nodes.map(node=>({node,style:node.getAttribute('style')}));for(const node of nodes){for(const [key,value] of [['color','transparent'],['-webkit-text-fill-color','transparent'],['background','#31343a'],['text-shadow','none']])node.style.setProperty(key,value,'important');}});
   try{await page.screenshot({path:path.join(dir,'synthetic-'+name+'-'+width+'.png')});}
   finally{await page.evaluate(()=>{for(const {node,style} of window.__q1ScreenshotStyles||[]){if(style===null)node.removeAttribute('style');else node.setAttribute('style',style);}delete window.__q1ScreenshotStyles;});}
  }
  for(const width of [1366,400,412]){
   await page.setViewportSize({width,height:width===1366?768:915});await page.goto(origin+'/dashboard/');
   await page.waitForFunction(count=>Array.isArray(APP.leads)&&APP.leads.length===count&&APP.leads.some(row=>row.id==='synthetic-proved')&&!APP._leadsLoading,projected.length);
   await page.evaluate(()=>navigate('leads',null));
   const review=page.locator('[data-property-review]');await review.waitFor();assert.equal(await page.evaluate(()=>typeof WosPropertyShape.blockedReason),'function');
   assert.match(await review.locator('[data-property-review-counts]').textContent(),/Loaded records: 11\. Source-proved addresses: 1\. Plausible, not verified: 4\. Blocked for property review: 6\./);
   const active=await page.evaluate(()=>leadQueueVisibleLeads(APP.leads).map(row=>row.id));assert.equal(active[0],'synthetic-proved');assert.equal(active.length,5);assert(active.every(id=>!id.includes('court')&&!id.includes('heading')&&!id.includes('directory')));
   assert.deepEqual(await page.locator('tr[data-open-lead-modal="1"][data-lead-id]').evaluateAll(nodes=>nodes.map(el=>el.dataset.leadId)),active,'actual rendered rows match the projected active list');
   assert.equal(await page.evaluate(()=>APP.leads.length),11);assert.match(await page.locator('#lead-intake-status').textContent(),/Loaded properties 5.*Loaded blocked 6.*Active shown 5/);
   for(const id of ['synthetic-street-0','synthetic-street-1','synthetic-street-2','synthetic-subject-notice']){
    const result=await page.evaluate(id=>{const row=APP.leads.find(r=>r.id===id);return {quality:leadQueuePropertyQuality(row).status,address:leadQueueAddressQuality(row).status,proved:row.operational_eligibility.property_verified};},id);
    assert.equal(result.quality,'plausible');assert.equal(result.address,'valid');assert.equal(result.proved,false);
   }
   for(const key of ['source','source_type','_source_module'])assert.equal(await page.evaluate(key=>{const row=APP.leads.find(r=>r.id==='synthetic-proved');return leadQueuePropertyQuality({...row,[key]:'courthouse:Example'}).status;},key),'blocked','current source marker overrides cached positive metadata');
   assert.equal(await page.evaluate(()=>{const row=APP.leads.find(r=>r.id==='synthetic-proved');return leadQueuePropertyQuality({...row,address:'100 CONTEMPT OF COURT CONTRACT',property_quality:{...row.property_quality,reported_address:'100 CONTEMPT OF COURT CONTRACT'}}).status;}),'blocked');
   await review.scrollIntoViewIfNeeded();await capture('properties-first',width);await review.locator('summary').click();assert.equal(await review.locator('.property-review-row').count(),6);
   const bounds=await review.locator('summary,button,a').evaluateAll(nodes=>nodes.map(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,height:r.height};}));assert(bounds.every(r=>r.left>=0&&r.right<=width&&r.height>=44));
   await capture('retained-blocked',width);const popupPromise=context.waitForEvent('page');await review.getByRole('link',{name:'Review source'}).first().click();const popup=await popupPromise;await popup.waitForLoadState();assert.equal(popup.url(),base.source_url);await popup.close();
   const before=await page.evaluate(()=>JSON.stringify(APP.leads));await review.getByRole('button',{name:'Open retained record'}).first().click();const sheet=page.locator('[data-property-record-review]');await sheet.waitFor({state:'visible'});assert.equal(await sheet.getByRole('button',{name:'Close retained record',exact:true}).count(),1);await capture('retained-record',width);await page.keyboard.press('Escape');await sheet.waitFor({state:'detached'});assert.equal(await page.evaluate(()=>JSON.stringify(APP.leads)),before);
  }
  assert.equal(sourceReads,3);assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);assert.equal(JSON.stringify(raw),frozen);fixture.assertUnchanged();
  console.log('Q1 follow-up actual1366/400/412: synthetic11=1proof+4plausible+6retainedblocked; highway/suffixless/venue negatives, cached forgery rejection, source/record/Escape,44px fitted controls, zero writes/egress/errors PASS');
 }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
