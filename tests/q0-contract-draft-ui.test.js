'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {probeProcessSpawn}=require('./helpers/process-capability'),{createFixtureApp}=require('../scripts/verify-marketplace-ui');
const {launchChromiumWithResolvedBrowser}=require('../modules/research/playwright-browser-resolver');
const eligibility=require('../modules/research/operational-lead-eligibility');
const {installDashboardStartupBarrier,waitForDashboardStartup}=require('./helpers/dashboard-startup');
const property={id:'fixture-property',address:'100 Test St, Example City, TX 75001',offer:125000,source_url:'https://county.example.gov/notices/TEST.pdf',source_kind:'official_public_record',source_structured_address_verified:true,source_proof_text:'Property address: 100 Test St, Example City, TX 75001.'};
property.operational_eligibility=eligibility.classify(property);
assert.equal(property.operational_eligibility.lane,'working');
const fixtureRows=[property,{...property,id:'zero-offer',offer:0},{...property,id:'venue',address:'County courthouse',operational_eligibility:{lane:'needs_address_proof',property_verified:false,source_conflict:false}},{...property,id:'forged',operational_eligibility:{lane:'working',property_verified:'true',source_conflict:false}}];
(async()=>{
 if(!(await probeProcessSpawn()).available){console.log('SKIPPED: Q0 contract draft UI requires process spawn');return;}
 const fixture=createFixtureApp(),server=await new Promise(resolve=>{const s=fixture.app.listen(0,'127.0.0.1',()=>resolve(s));});
 const base='http://127.0.0.1:'+server.address().port,external=[],writes=[],errors=[];let browser;
 let releaseStartup,startedStartup;
 let startupGate=Promise.resolve();
 try{
  browser=(await launchChromiumWithResolvedBrowser(require('playwright'),{headless:true})).browser;const context=await browser.newContext();
  await context.route('**/*',async route=>{const r=route.request(),u=new URL(r.url());
   if(u.host==='fonts.googleapis.com')return route.fulfill({contentType:'text/css',body:''});
   if(u.origin==='http://127.0.0.1:8797'&&u.pathname==='/helper/status')return route.fulfill({json:{paired:false}});
   if(!r.url().startsWith(base+'/')){external.push(u.host);return route.abort();}
   if(!['GET','HEAD'].includes(r.method())){writes.push(u.pathname);return route.abort();}
   if(u.pathname==='/api/leads'){if(startedStartup)startedStartup();await startupGate;return route.fulfill({json:{leads:fixtureRows,total:fixtureRows.length}});}
   return route.continue();
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.stack));
  await installDashboardStartupBarrier(page);
  async function capture(name,width){if(!process.argv.includes('--screenshots'))return;const dir=path.join(__dirname,'../docs/screens/2026-12-02-q0-contract-drafts');fs.mkdirSync(dir,{recursive:true});await page.mouse.move(0,0);await page.screenshot({path:path.join(dir,'synthetic-'+name+'-'+width+'.png'),maskColor:'#31343a',mask:[page.locator('.contract-private'),page.locator('#cf-lead'),page.locator('#cf-buyer'),page.locator('#cf-seller')]});}
  async function open(){await page.getByRole('button',{name:'New draft',exact:true}).click();await page.locator('[data-contract-editor]').waitFor();}
  async function review(){await page.getByRole('button',{name:'Review worksheet',exact:true}).click();await page.locator('[data-contract-preview] pre').waitFor();assert.equal(await page.locator('[data-contract-source]').getAttribute('href'),property.source_url);assert.equal(await page.locator('[data-contract-source]').getAttribute('rel'),'noopener noreferrer');await page.locator('[data-contract-reviewed]').check();}
  for(const width of [1366,400,412]){
   startupGate=new Promise(resolve=>{releaseStartup=resolve;});
   const startupStarted=new Promise(resolve=>{startedStartup=resolve;});
   const height=width===1366?768:915;await page.setViewportSize({width,height});await page.goto(base+'/dashboard/');
   await startupStarted;releaseStartup();
   await waitForDashboardStartup(page);
   await page.evaluate(rows=>{
    APP.leads=rows;
    APP.contracts=[{id:'historic',operator_id:APP.currentUser.id,address:'Synthetic historic <img onerror="window.__draftXss=true">',buyer:'Historic party',status:'Historical record'}];
    localStorage.setItem('montsan_contracts',JSON.stringify(APP.contracts));window.__draftCopy='';Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{window.__draftCopy=value;}}});navigate('contracts',null);
   },fixtureRows);
   const before=await page.evaluate(()=>({leads:JSON.stringify(APP.leads),calendar:JSON.stringify(APP.calendar),historic:JSON.stringify(APP.contracts[0])}));
   console.log('Deterministic startup proof: held lead responses, then settled startup hydration before installing fixture and taking unchanged save baseline.');
   await capture('list',width);await open();
   assert.equal(await page.locator('#modal-content [data-panel-dismiss]').count(),1,'one shared-compatible close control');
   assert.equal(await page.locator('#cf-buyer').inputValue(),'Gabriel Montealegre and/or assigns');assert.equal(await page.locator('#cf-buyer').getAttribute('readonly'),'');
   for(const id of ['cf-emd','cf-price','cf-close','cf-state','cf-inspect'])assert.equal(await page.locator('#'+id).inputValue(),'');
   assert.deepEqual(await page.locator('#cf-lead option').evaluateAll(rows=>rows.map(r=>r.value)),['','fixture-property']);
   await page.locator('#cf-lead').selectOption('fixture-property');assert.equal(await page.locator('#cf-price').inputValue(),'125000');assert.equal(await page.locator('#cf-emd').inputValue(),'');assert.equal(await page.locator('#cf-state').inputValue(),'');assert.equal(await page.locator('#cf-close').inputValue(),'');
   const panel=page.locator('[data-contract-editor]'),box=await panel.boundingBox();assert(box.x>=0&&box.y>=0&&box.x+box.width<=width&&box.y+box.height<=height);
   const rects=await panel.locator('button,input,select').evaluateAll(nodes=>nodes.map(e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,height:r.height,check:e.type==='checkbox'};}));assert(rects.every(r=>r.left>=0&&r.right<=width&&r.height>=(r.check?20:44)));
   await page.waitForFunction(()=>[...document.querySelectorAll('[data-contract-editor] img')].every(img=>img.complete&&img.naturalWidth>0));await capture('blank-terms',width);
   await page.locator('#cf-seller').fill('Synthetic seller');await review();assert.equal(await page.locator('[data-contract-save]').isEnabled(),true);
   await page.locator('#cf-price').fill('125001');assert.equal(await page.locator('[data-contract-save]').isDisabled(),true);assert.equal(await page.locator('[data-contract-reviewed]').isChecked(),false);
   await review();await capture('review',width);await page.getByRole('button',{name:'Save unsigned draft',exact:true}).click();await panel.waitFor({state:'hidden'});
   const saved=await page.evaluate(()=>APP.contracts);assert.equal(saved.length,2);assert.equal(JSON.stringify(saved[0]),before.historic);assert.equal(saved[1].operator_id,await page.evaluate(()=>APP.currentUser.id));assert.equal(saved[1].buyer,'Gabriel Montealegre and/or assigns');assert.equal(saved[1].emd,'');assert.equal(saved[1].state,'');assert.equal(saved[1].closeDate,'');assert.equal(saved[1].unsigned,true);assert.equal(saved[1].review_required,true);
   assert.deepEqual(await page.evaluate(()=>({leads:JSON.stringify(APP.leads),calendar:JSON.stringify(APP.calendar)})),{leads:before.leads,calendar:before.calendar});
   await page.getByRole('button',{name:'Open worksheet',exact:true}).nth(1).click();await page.getByRole('button',{name:'Copy worksheet',exact:true}).click();await page.waitForFunction(()=>window.__draftCopy.includes('UNSIGNED WORKING DRAFT'));await page.keyboard.press('Escape');await page.locator('[data-contract-sheet]').waitFor({state:'hidden'});
   await open();await page.locator('#cf-lead').selectOption('fixture-property');await review();await page.evaluate(()=>APP.leads[0].offer=130000);await page.locator('[data-contract-save]').click();assert.equal(await page.evaluate(()=>APP.contracts.length),2);await page.getByRole('status').filter({hasText:'Review the current worksheet'}).waitFor();await page.getByRole('button',{name:'Close contract draft',exact:true}).click();
   await open();await page.locator('#cf-lead').selectOption('fixture-property');await review();await page.evaluate(()=>APP.leads.push({...APP.leads[0]}));await page.locator('[data-contract-save]').click();assert.equal(await page.evaluate(()=>APP.contracts.length),2);await page.keyboard.press('Escape');
   await page.evaluate(()=>APP.leads.pop());await open();await page.locator('#cf-lead').selectOption('fixture-property');await review();
   await page.evaluate(()=>{navigator.locks.request('wos-contract-drafts-v1',()=>{window.__draftLockHeld=true;return new Promise(resolve=>{window.__releaseDraftLock=resolve;});});});await page.waitForFunction(()=>window.__draftLockHeld===true);await page.locator('[data-contract-save]').click();await page.getByRole('status').filter({hasText:'Draft storage is busy'}).waitFor();assert.equal(await page.evaluate(()=>APP.contracts.length),2);await page.evaluate(()=>{window.__releaseDraftLock();window.__draftLockHeld=false;});await page.keyboard.press('Escape');
   await open();await page.locator('#cf-lead').selectOption('fixture-property');await review();await page.evaluate(()=>localStorage.setItem('montsan_contracts',JSON.stringify([...APP.contracts,{id:'other-tab',address:'Other synthetic draft'}])));await page.locator('[data-contract-save]').click();await page.getByRole('status').filter({hasText:'Saved drafts changed'}).waitFor();assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('montsan_contracts')).length),3);
   await page.evaluate(()=>window.dispatchEvent(new Event('wos:session-ended')));await panel.waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>window.__draftXss===true),false);
   await page.evaluate(()=>{APP.contracts.push({id:'unbound',address:'WITHHELD SYNTHETIC PROPERTY'},{id:'other-actor',operator_id:'different-admin',address:'OTHER ACTOR SYNTHETIC PROPERTY'});navigate('contracts',null);});
   assert.equal(await page.getByText('WITHHELD SYNTHETIC PROPERTY',{exact:true}).count(),0);assert.equal(await page.getByText('OTHER ACTOR SYNTHETIC PROPERTY',{exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Open worksheet',exact:true}).count(),2);assert.equal(await page.evaluate(()=>APP.contracts.length),4);
   assert.equal(await page.locator('#cf-seller').count(),0,'private editor fields removed on session end');
   assert.deepEqual(await page.evaluate(()=>{const saved=window.APP;try{window.APP={...saved,currentUser:{id:'fixture-agent',role:'agent'}};const html=renderContracts();openFillContract(null);const editor=document.querySelector('[data-contract-editor]');return {adminOnly:html.includes('Admin login required.'),privateAbsent:!html.includes('100 Test St'),editorHidden:!editor||editor.getClientRects().length===0};}finally{window.APP=saved;}}),{adminOnly:true,privateAbsent:true,editorHidden:true});
  }
  await page.evaluate(()=>{document.documentElement.setAttribute('data-wos-scheme','light');navigate('contracts',null);});await open();
  const contrast=await page.locator('#cf-buyer').evaluate(el=>{const s=getComputedStyle(el),lum=value=>{const c=value.match(/\d+/g).slice(0,3).map(Number).map(x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;});return c[0]*.2126+c[1]*.7152+c[2]*.0722;},a=lum(s.backgroundColor),b=lum(s.color);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);});assert(contrast>=4.5);await capture('light-terms',412);await page.keyboard.press('Escape');
  assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);fixture.assertUnchanged();
  console.log('Q0b actual UI1366/400/412: individual buyer/blank deposit-date-state, proved positive-offer picker, explicit review/local unsigned draft, retained history, working copy/X/Escape, stale/duplicate/other-tab/session refusal, fit/44px and zero HTTP writes/egress/errors PASS');
 }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
