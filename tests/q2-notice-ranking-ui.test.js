'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {probeProcessSpawn}=require('./helpers/process-capability'),{installDashboardStartupBarrier,waitForDashboardStartup}=require('./helpers/dashboard-startup');
const {createFixtureApp}=require('../scripts/verify-marketplace-ui'),{launchChromiumWithResolvedBrowser}=require('../modules/research/playwright-browser-resolver');
const review=require('../modules/leads/notice-review'),quality=require('../modules/leads/property-quality'),ops=require('../modules/research/operational-lead-eligibility');
const now='2026-12-03T12:00:00.000Z',today='2026-12-03';
const notice={id:'LEAD-990101',address:'100 Test St, Example City, TX 75001',city:'Example City',county:'Example',state:'TX',zip:'75001',source_kind:'official_public_record',source_family:'trustee_sale',source_url:'https://county.example.gov/notices/fixture.pdf',source_row_reference:'Page 1 row 2',source_structured_address_verified:true,captured_at:'2026-12-02T12:00:00.000Z',source_proof_text:'Trustee sale notice. Property address: 100 Test St, Example City, TX 75001.',owner_clue:'Example Owner',status:'New Lead'};
const buyer={id:'fixture-buyer',name:'Example Investor',verified:true,verified_by:'fixture-admin',verified_at:'2026-12-02T12:00:00.000Z',source_url:'https://company.example.test/buy-box',status:'Active',states:['TX']};
const plausible={...notice,id:'LEAD-990103',source_structured_address_verified:false};
const rows=[...Array.from({length:320},(_,i)=>({...notice,id:'raw-'+i,source_family:'socrata_extra',source_proof_text:'Property address: 100 Test St, Example City, TX 75001.'})),plausible,{...notice,id:'LEAD-990102'},notice,{...plausible,id:'LEAD-990104'}];
const expected=['LEAD-990102','LEAD-990101','LEAD-990103','LEAD-990104'],before=JSON.stringify(rows);
(async()=>{
 if(!(await probeProcessSpawn()).available){console.log('SKIPPED: Q2 ranking UI requires process spawn');return;}
 const fixture=createFixtureApp(),server=await new Promise(resolve=>{const s=fixture.app.listen(0,'127.0.0.1',()=>resolve(s));}),origin='http://127.0.0.1:'+server.address().port;
 let browser;const external=[],writes=[],errors=[];
 try{
  browser=(await launchChromiumWithResolvedBrowser(require('playwright'),{headless:true})).browser;
  for(const width of [1366,400,412]){
   const context=await browser.newContext({viewport:{width,height:width===1366?768:915}});
   await context.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.host==='fonts.googleapis.com')return route.fulfill({contentType:'text/css',body:''});
    if(url.origin==='http://127.0.0.1:8797'&&url.pathname==='/helper/status')return route.fulfill({json:{paired:false}});
    if(url.origin!==origin){external.push(url.host);return route.abort();}
    if(!['GET','HEAD'].includes(req.method())){writes.push(url.pathname);return route.abort();}
    if(url.pathname==='/api/buyers')return route.fulfill({json:{buyers:[buyer],withheld_test_records:0}});
    if(url.pathname==='/api/leads'){
     const model=review.project(rows,[buyer],{now,today}),only=url.searchParams.get('workable_notice')==='1',ordered=only?model.ordered.filter(row=>model.byLead.get(row).eligible):model.ordered;
     const items=ordered.slice(0,300).map(row=>({...row,property_quality:quality.classify(row),operational_eligibility:ops.classify(row),acquisition_order:{version:1,...model.acquisition.byLead.get(row)},notice_review:model.byLead.get(row)}));
     return route.fulfill({json:{leads:items,total:ordered.length,totalAll:324,totalFiltered:ordered.length,offset:0,limit:300,has_more:ordered.length>300,location_counts:[],acquisition_order_version:1,acquisition_evaluated_at:now,acquisition_order_counts:model.acquisition.counts,notice_review_available:true,notice_review_mode:only,notice_review_counts:model.counts}});
    }
    return route.continue();
   });
   const page=await context.newPage();page.on('pageerror',error=>errors.push(error.stack));await installDashboardStartupBarrier(page);await page.goto(origin+'/dashboard/');await waitForDashboardStartup(page);
   await page.evaluate(async()=>{WOSDashboardAuth.applyAuthenticatedUser(APP,{id:'fixture-admin',role:'admin'});APP.operationalMode='national';APP.regionalMode='national';navigate('leads',null);await loadLeadsFromAPI({offset:0,resetPage:true});});
   await page.waitForFunction(()=>!APP._leadsLoading&&APP.leads.length===300&&wosNoticeReview.read(APP.leads[2]));
   assert.deepEqual(await page.evaluate(()=>leadQueueVisibleLeads(APP.leads).slice(0,4).map(row=>row.id)),expected);
   assert.equal(await page.evaluate(()=>APP.leads[2].property_quality.status),'plausible');assert.equal(await page.evaluate(()=>wosNoticeReview.read(APP.leads[2]).eligible),false);
   const reasons=page.locator('[data-acquisition-reason]').filter({hasText:'verify the property address'});assert.equal(await reasons.count(),2);
   await reasons.first().scrollIntoViewIfNeeded();const bounds=await reasons.first().boundingBox();assert(bounds&&bounds.height>0&&bounds.width<=260);
   if(process.argv.includes('--screenshots')){
    const dir=path.join(__dirname,'../docs/screens/2026-12-03-q2-notice-ranking');fs.mkdirSync(dir,{recursive:true});await page.mouse.move(0,0);
    await page.evaluate(()=>document.querySelectorAll('tr[data-lead-id]>td:nth-child(2)').forEach(cell=>{for(const node of [...cell.childNodes])if(node.nodeType===3&&node.textContent.trim()){const span=document.createElement('span');span.dataset.q2AddressMask='';node.replaceWith(span);span.appendChild(node);}}));
    try{await page.screenshot({path:path.join(dir,'synthetic-ranking-'+width+'.png'),maskColor:'#31343a',mask:[page.locator('[data-q2-address-mask]')]});}
    finally{await page.evaluate(()=>document.querySelectorAll('[data-q2-address-mask]').forEach(node=>node.replaceWith(...node.childNodes)));}
   }
   await page.locator('[data-q2-workable]').check();await page.waitForFunction(()=>!APP._leadsLoading&&APP._workableNoticeOnly&&APP.leads.length===2);
   await page.locator('[data-q2-notice]').first().waitFor();
   assert.deepEqual(await page.locator('[data-q2-notice]').evaluateAll(nodes=>nodes.map(node=>node.dataset.q2Notice)),expected.slice(0,2));
   assert.match(await page.locator('[data-q2-counts]').textContent(),/All filtered records: 324/);await context.close();
  }
  assert.equal(JSON.stringify(rows),before);assert.deepEqual(external,[]);assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);fixture.assertUnchanged();
  console.log('Q2 ranking actual1366/400/412: verified2/plausible2 ahead of raw300-page, explicit wrapped address-review reason,324 counts, workable excludes plausible, zero writes/egress/errors PASS');
 }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
