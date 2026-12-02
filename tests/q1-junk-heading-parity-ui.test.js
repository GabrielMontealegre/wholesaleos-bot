'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {probeProcessSpawn}=require('./helpers/process-capability'),{createFixtureApp}=require('../scripts/verify-marketplace-ui');
const {launchChromiumWithResolvedBrowser}=require('../modules/research/playwright-browser-resolver');
const quality=require('../modules/leads/property-quality');
const base={city:'Example City',county:'Example',state:'TX',zip:'75001',source_kind:'official_public_record',source_url:'https://county.example.gov/notices/fixture.pdf',status:'New Lead'};
const raw=['5 Calendar','2026 Schedule','12 Contact','3 Directory','1 Beginning'].map((address,i)=>({...base,address,id:'synthetic-heading-'+i}));
raw.push({...base,address:'100 Example St',city:'Contact',id:'synthetic-locality'});
raw.push({...base,address:'100 Example St',county:'',source_county:'Phone Directory',id:'synthetic-county-alias'});
raw.push(...['12 Calendar Ct','40 Old Mill Xing'].map((address,i)=>({...base,address,id:'synthetic-plausible-'+i})));
const projected=raw.map(row=>({...row,property_quality:quality.classify(row)})),counts=quality.counts(raw),frozen=JSON.stringify(raw);
(async()=>{
 if(!(await probeProcessSpawn()).available){console.log('SKIPPED: Q1 junk-heading UI requires process spawn');return;}
 const fixture=createFixtureApp(),server=await new Promise(resolve=>{const s=fixture.app.listen(0,'127.0.0.1',()=>resolve(s));}),origin='http://127.0.0.1:'+server.address().port;
 let browser;const writes=[],external=[],errors=[];
 try{
  browser=(await launchChromiumWithResolvedBrowser(require('playwright'),{headless:true})).browser;const context=await browser.newContext();
  await context.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.host==='fonts.googleapis.com')return route.fulfill({contentType:'text/css',body:''});
   if(url.origin==='http://127.0.0.1:8797'&&url.pathname==='/helper/status')return route.fulfill({json:{paired:false}});
   if(!request.url().startsWith(origin+'/')){external.push(url.host);return route.abort();}
   if(!['GET','HEAD'].includes(request.method())){writes.push(url.pathname);return route.abort();}
   if(url.pathname==='/api/leads')return route.fulfill({json:{leads:projected,total:9,totalAll:9,totalFiltered:9,property_quality_counts:counts}});
   return route.continue();
  });
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.stack));
  async function capture(name,width){
   if(!process.argv.includes('--screenshots'))return;
   await page.waitForFunction(()=>!document.querySelector('#toast-container .toast'));
   await page.mouse.move(0,0);const dir=path.join(__dirname,'../docs/screens/2026-12-02-q1-junk-heading');fs.mkdirSync(dir,{recursive:true});
   await page.evaluate(()=>{window.__q1Styles=[...document.querySelectorAll('.property-review-private,tr[data-lead-id]>td:nth-child(2)')].map(node=>({node,style:node.getAttribute('style')}));for(const {node} of window.__q1Styles)for(const [key,value] of [['color','transparent'],['-webkit-text-fill-color','transparent'],['background','#31343a'],['text-shadow','none']])node.style.setProperty(key,value,'important');});
   try{await page.screenshot({path:path.join(dir,'synthetic-'+name+'-'+width+'.png')});}
   finally{await page.evaluate(()=>{for(const {node,style} of window.__q1Styles){if(style===null)node.removeAttribute('style');else node.setAttribute('style',style);}delete window.__q1Styles;});}
  }
  for(const width of [1366,400,412]){
   await page.setViewportSize({width,height:width===1366?768:915});await page.goto(origin+'/dashboard/');
   await page.waitForFunction(()=>Array.isArray(APP.leads)&&APP.leads.length===9&&!APP._leadsLoading);
   await page.evaluate(()=>navigate('leads',null));const review=page.locator('[data-property-review]');await review.waitFor();
   assert.match(await review.locator('[data-property-review-counts]').textContent(),/Loaded records: 9\. Source-proved addresses: 0\. Plausible, not verified: 2\. Blocked for property review: 7\./);
   assert.deepEqual(await page.locator('tr[data-open-lead-modal="1"][data-lead-id]').evaluateAll(nodes=>nodes.map(el=>el.dataset.leadId)),['synthetic-plausible-0','synthetic-plausible-1']);
   for(const row of raw){
    const result=await page.evaluate(id=>{const row=APP.leads.find(r=>r.id===id);return {shape:WosPropertyShape.blockedReason(row,row.address),status:leadQueuePropertyQuality(row).status,address:leadQueueAddressQuality(row).status,cached:leadQueuePropertyQuality({...row,property_quality:{...row.property_quality,status:'verified'}}).status};},row.id);
    const blocked=!row.id.includes('plausible');assert.equal(result.shape,blocked?'address_placeholder':'');assert.equal(result.status,blocked?'blocked':'plausible');assert.equal(result.address,blocked?'junk':'valid');if(blocked)assert.equal(result.cached,'blocked');
   }
   await review.scrollIntoViewIfNeeded();await capture('properties-first',width);await review.locator('summary').click();
   assert.equal(await review.locator('.property-review-row').count(),7);
   for(const reason of await review.locator('.property-review-row p').allTextContents())assert.match(reason,/heading or placeholder/);
   await review.locator('.property-review-row').first().evaluate(el=>el.scrollIntoView({block:'center'}));await capture('retained-blocked',width);
   const bounds=await review.locator('summary,button,a').evaluateAll(nodes=>nodes.map(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,height:r.height};}));assert(bounds.every(r=>r.left>=0&&r.right<=width&&r.height>=44));
   const before=await page.evaluate(()=>JSON.stringify(APP.leads));await review.getByRole('button',{name:'Open retained record'}).first().click();const sheet=page.locator('[data-property-record-review]');await sheet.waitFor({state:'visible'});
   assert.equal(await sheet.getByRole('button',{name:'Close retained record',exact:true}).count(),1);await page.keyboard.press('Escape');await sheet.waitFor({state:'detached'});assert.equal(await page.evaluate(()=>JSON.stringify(APP.leads)),before);
  }
  assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);assert.equal(JSON.stringify(raw),frozen);fixture.assertUnchanged();
  console.log('Q1 #619 actual1366/400/412 heading/locality parity, cached forgery veto, two plausible streets, seven retained blocked reasons, record/Escape and zero writes/egress/errors PASS');
 }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
