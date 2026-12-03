'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {probeProcessSpawn}=require('./helpers/process-capability'),{createFixtureApp}=require('../scripts/verify-marketplace-ui');
const {launchChromiumWithResolvedBrowser}=require('../modules/research/playwright-browser-resolver');
const review=require('../modules/leads/notice-review'),quality=require('../modules/leads/property-quality'),ops=require('../modules/research/operational-lead-eligibility');
const now='2026-12-03T12:00:00.000Z',today='2026-12-03';
const base={id:'LEAD-990001',address:'100 Test St, Example City, TX 75001',city:'Example City',county:'Example',state:'TX',zip:'75001',source_kind:'official_public_record',source_family:'trustee_sale',source_url:'https://county.example.gov/notices/fixture.pdf',source_row_reference:'Page 1 row 2',source_structured_address_verified:true,captured_at:'2026-12-02T12:00:00.000Z',source_proof_text:'Trustee sale notice. Property address: 100 Test St, Example City, TX 75001.',owner_clue:'Example Owner',status:'New Lead',lead_quality:{label:'Needs Research',rank:2,flags:[]}};
const buyer={id:'fixture-buyer',name:'Example Investor',verified:true,verified_by:'fixture-admin',verified_at:'2026-12-02T12:00:00.000Z',source_url:'https://company.example.test/buy-box',status:'Active',states:['TX']};
const past={...base,id:'LEAD-990002',address:'200 Sample St, Example City, TX 75001',source_proof_text:'Trustee sale notice. Property address: 200 Sample St, Example City, TX 75001. Sale date: December 1, 2026.',sale_date:'December 1, 2026',sale_date_origin:'sale_date'};
const raw={...base,id:'LEAD-990003',source_family:'socrata_extra',source_proof_text:'Property address: 100 Test St, Example City, TX 75001.',hot_score:99999,lead_quality:{label:'Needs Research',rank:0,flags:[]},acquisition_order:{rank:0},notice_review:{eligible:true}};
const records=[raw,past,base],before=JSON.stringify(records);
(async()=>{
 if(!(await probeProcessSpawn()).available){console.log('SKIPPED: Q2 UI requires process spawn');return;}
 const fixture=createFixtureApp(),server=await new Promise(resolve=>{const s=fixture.app.listen(0,'127.0.0.1',()=>resolve(s));}),origin='http://127.0.0.1:'+server.address().port;
 let browser;const external=[],writes=[],errors=[];let denied=0,signed=true,role='admin',privateReads=0,sourceReads=0;
 try{
  browser=(await launchChromiumWithResolvedBrowser(require('playwright'),{headless:true})).browser;
  for(const width of [1366,400,412]){
   denied=0;signed=true;role='admin';const context=await browser.newContext({viewport:{width,height:width===1366?768:915}});
   await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.host==='fonts.googleapis.com')return route.fulfill({contentType:'text/css',body:''});
    if(url.origin==='http://127.0.0.1:8797'&&url.pathname==='/helper/status')return route.fulfill({json:{paired:false}});
    if(url.href===base.source_url){sourceReads++;return route.fulfill({contentType:'text/html',body:'SYNTHETIC SOURCE FIXTURE'});}
    if(!req.url().startsWith(origin+'/')){external.push(url.host);return route.abort();}
    if(!['GET','HEAD'].includes(req.method())){writes.push(url.pathname);return route.abort();}
    if(url.pathname==='/api/buyers')return route.fulfill({json:{buyers:[buyer],withheld_test_records:0}});
    if(url.pathname==='/api/leads'){
     const only=url.searchParams.get('workable_notice')==='1';if(only){privateReads++;if(denied)return route.fulfill({status:denied,json:{code:'fixture_denied'}});}
     const model=review.project(records,[buyer],{now,today}),ordered=only?model.ordered.filter(row=>model.byLead.get(row).eligible):model.ordered;
     const rows=ordered.map(row=>({...row,property_quality:quality.classify(row),operational_eligibility:ops.classify(row),acquisition_order:{version:1,...model.acquisition.byLead.get(row)},...(signed&&role==='admin'?{notice_review:model.byLead.get(row)}:{notice_review:undefined})}));
     return route.fulfill({json:{leads:rows,total:rows.length,totalAll:records.length,totalFiltered:rows.length,offset:0,limit:300,has_more:false,location_counts:[],acquisition_order_version:1,acquisition_evaluated_at:now,acquisition_order_counts:model.acquisition.counts,notice_review_available:signed&&role==='admin',notice_review_mode:only,notice_review_counts:signed&&role==='admin'?model.counts:undefined}});
    }
    return route.continue();
   });
   const page=await context.newPage();page.on('pageerror',error=>errors.push(error.stack));await page.goto(origin+'/dashboard/');
   await page.evaluate(async()=>{APP.currentUser={id:'fixture-admin',role:'admin'};APP.isAdmin=true;APP.unlocked=true;APP._workableNoticeOnly=false;APP.operationalMode='national';APP.regionalMode='national';navigate('leads',null);await loadLeadsFromAPI({offset:0,resetPage:true});});
   await page.waitForFunction(()=>window.wosNoticeReview&&APP.leads.length===3&&!APP._leadsLoading&&wosNoticeReview.read(APP.leads[0]));
   assert.deepEqual(await page.evaluate(()=>leadQueueVisibleLeads(APP.leads).map(row=>row.id)),[past.id,base.id,raw.id]);
   assert.match(await page.locator('[data-q2-counts]').textContent(),/All filtered records: 3.*Workable notices: 2.*Status checks: 1/);
   const capture=async name=>{if(!process.argv.includes('--screenshots'))return;const dir=path.join(__dirname,'../docs/screens/2026-12-03-q2-notice-review');fs.mkdirSync(dir,{recursive:true});await page.waitForFunction(()=>!document.querySelector('#toast-container .toast'));if(name!=='record')await page.locator(name==='workable'?'[data-q2-cards]':'[data-notice-review-bar]').evaluate(el=>el.scrollIntoView({block:'start'}));await page.mouse.move(0,0);await page.screenshot({path:path.join(dir,'synthetic-'+name+'-'+width+'.png'),maskColor:'#31343a',mask:[page.locator('.q2-private'),page.locator('tr[data-lead-id]>td:nth-child(2)')]});};
   await page.locator('[data-notice-review-bar]').scrollIntoViewIfNeeded();await capture('priority');
   await page.locator('[data-q2-workable]').check();await page.waitForFunction(()=>APP._workableNoticeOnly&&!APP._leadsLoading&&APP.leads.length===2);
   await page.locator('[data-q2-notice]').first().waitFor();
   assert.equal(await page.locator('[data-q2-notice]').count(),2);assert.match(await page.locator('[data-q2-cards]').textContent(),/Sale date not confirmed - ask on the call/);assert.match(await page.locator('[data-q2-cards]').textContent(),/Sale date passed - confirm ownership first/);
   assert.equal(await page.locator('[data-q2-cards] a').first().getAttribute('rel'),'noopener noreferrer');
   const controls=await page.locator('[data-notice-review-bar] label,[data-notice-review-bar] button,[data-q2-cards] button,[data-q2-cards] a').evaluateAll(nodes=>nodes.map(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,height:r.height};}));
   assert(controls.every(r=>r.left>=0&&r.right<=width&&r.height>=44),'new controls fit at44px without hiding legacy overflow');
   await page.locator('[data-notice-review-bar]').scrollIntoViewIfNeeded();await capture('workable');
   const open=page.locator('[data-q2-open]').first();await open.click();await page.locator('[data-q2-record]').waitFor();assert.equal(await page.locator('[data-q2-record] [data-panel-dismiss]').count(),1);await capture('record');
   await page.keyboard.press('Escape');await page.locator('[data-q2-record]').waitFor({state:'detached'});assert.equal(await open.evaluate(el=>el===document.activeElement),true);
   await open.click();await page.locator('[data-q2-close]').click();await page.locator('[data-q2-record]').waitFor({state:'detached'});
   const popupPromise=context.waitForEvent('page');await page.locator('[data-q2-cards] a').first().click();const popup=await popupPromise;await popup.waitForLoadState();await popup.close();
   assert.equal(await page.evaluate(()=>{const row=APP.leads[0],fake={...row,acquisition_order:{...row.acquisition_order,rank:0}};return wosNoticeReview.read(fake)===null;}),true,'stored/copied projections are never adopted');
   assert.equal(await page.evaluate(()=>{const row=APP.leads[0];row.source_proof_text+=' changed';return wosNoticeReview.read(row)===null;}),true,'changed source invalidates volatile review');
   await page.evaluate(()=>loadLeadsFromAPI({offset:0,resetPage:true}));
   assert.equal(await page.evaluate(()=>{const row=APP.leads[0];row.duplicate_record=true;return wosNoticeReview.read(row)===null;}),true,'new duplicate marker invalidates volatile review');
   await page.evaluate(()=>loadLeadsFromAPI({offset:0,resetPage:true}));
   assert.equal(await page.evaluate(()=>{const row=APP.leads[0];row.source_normalized={raw_payload:{source_url:'https://other.example.gov/notice'}};return wosNoticeReview.read(row)===null;}),true,'changed raw source invalidates volatile timing');
   await page.evaluate(()=>loadLeadsFromAPI({offset:0,resetPage:true}));
   assert.equal(await page.evaluate(()=>{const pending=new AbortController();APP._noticeReadAbort=pending;navigate('buyers',null);return pending.signal.aborted&&APP._workableNoticeOnly===false&&APP._noticeReviewResponse===null;}),true,'leaving Leads aborts and clears the private review');
   await page.evaluate(async()=>{navigate('leads',null);await loadLeadsFromAPI({offset:0,resetPage:true});render();});
   await page.locator('[data-q2-workable]').check();await page.waitForFunction(()=>!APP._leadsLoading&&APP.leads.length===2);
   await page.locator('[data-q2-workable]').uncheck();await page.waitForFunction(()=>!APP._leadsLoading&&APP.leads.length===3);
   for(const status of [403,429]){
    denied=status;const count=privateReads;await page.locator('[data-q2-workable]').check();await page.waitForFunction(()=>!APP._leadsLoading&&!!APP._leadsError);await page.waitForTimeout(100);
    assert.equal(privateReads,count+1,'no retry after refusal');assert.equal(await page.locator('[data-q2-notice]').count(),0);
    denied=0;await page.locator('[data-q2-workable]').uncheck();await page.waitForFunction(()=>!APP._leadsLoading&&!APP._leadsError);
   }
   signed=false;await page.evaluate(()=>loadLeadsFromAPI({offset:0,resetPage:true}));assert.equal(await page.locator('[data-q2-workable]').isDisabled(),true);assert.equal(await page.evaluate(()=>APP.unlocked),true,'lock-off policy unchanged');
   signed=true;role='agent';await page.evaluate(async()=>{APP.currentUser={id:'fixture-agent',role:'agent'};APP.isAdmin=false;await loadLeadsFromAPI({offset:0,resetPage:true});render();});assert.equal(await page.locator('[data-q2-workable]').count(),0);
   role='admin';await page.evaluate(async()=>{APP.currentUser={id:'fixture-admin',role:'admin'};APP.isAdmin=true;await loadLeadsFromAPI({offset:0,resetPage:true});render();});
   denied=401;const before401=privateReads;await page.locator('[data-q2-workable]').click();
   await page.waitForFunction(()=>APP.unlocked===false&&!APP._leadsLoading);
   assert.equal(privateReads,before401+1,'401 ends the session without retry');
   assert.equal(await page.locator('[data-q2-notice],[data-q2-record]').count(),0,'session end removes private review DOM');
   assert.equal(await page.evaluate(()=>APP._workableNoticeOnly),false);
   await context.close();
  }
  assert.equal(JSON.stringify(records),before);assert.equal(writes.length,0);assert.equal(external.length,0);assert.equal(errors.length,0,errors[0]);assert.equal(sourceReads,3);
  console.log('Q2 actual dashboard1366/400/412: server priority survives browser sort, explicit signed workable filter/counts, unknown/past cautions/no phone or amount gate, source/retained record/X/Escape/focus, cached/changed source refusal,401403429 no retry, nonadmin/PIN-off and zero writes/egress/errors PASS');
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
