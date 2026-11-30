'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),express=require('express');
const {fixture}=require('./helpers/assistant-snapshot-v3-fixture');
const {appendSnapshot}=require('../modules/records/assistant-snapshot');
const {registerAssistantSnapshotRoutes}=require('../modules/records/assistant-snapshot-routes');
const {launchChromiumWithResolvedBrowser}=require('../modules/research/playwright-browser-resolver');
const now='2026-11-29T16:00:00Z';
function data(){
 const v=fixture(),template=structuredClone(v.properties[0]);v.properties[0].label='Synthetic refusal property';v.properties[0].owner.display='Synthetic owner <img src=x>';
 for(let i=1;i<=6;i++){const p=structuredClone(template);p.canonical_ref='P-'+i;p.label='Synthetic owner lead '+i;p.source_refs.forEach(s=>{s.row='N-'+i;});p.money.asking=0;p.deadline={kind:'sale_date',value:'10/06/2026',source_ref:0,evidence:'Ambiguous numeric date only',resolver_state:'single_valid'};v.properties.push(p);}
 v.properties[2].contacts[0].dnc='yes';v.properties[3].owner.deceased=true;v.properties[3].contacts[0].value='SYNTHETIC_WITHHELD_PHONE';v.properties[3].contacts[0].source_ref=999;
 const event=(i,ref,at,kind='touch',direction='out')=>({event_id:'E-'+i,canonical_ref:ref,channel:'email',direction,at,kind,speaker_role:direction==='out'?'us':'owner',source:{file:'interactions.jsonl',line:200+i}});
 v.touches.push(event(1,'P-4','2026-11-29T14:00:00Z'),event(2,'P-5','2026-11-28T14:00:00Z'),{...event(3,'P-5','2026-11-29T14:30:00Z','reply','in'),quote:'Synthetic incoming reply.'},event(4,'P-6','2026-11-28T14:00:00Z'));
 return v;
}
async function main(){
 const {browser}=await launchChromiumWithResolvedBrowser(require('playwright'),{headless:true});
 try{for(const width of [1366,400,412]){
  let store={},writes=0,signed=true,authenticated=true,hold=false,release,forge=false,posts=0;
  const app=express();app.get('/api/auth/session',(_,res)=>res.json({authenticated,role:'admin'}));
  app.get('/api/dashboard/today-workspace',(_,res)=>res.json({source_kind:'derived_workflow',now,today:'2026-11-29',counts:{},actions:[],best_deals:[],last_24h:[],capabilities:{assistant_snapshot_import:true}}));
  app.use('/api/dashboard/assistant-snapshots',(req,res,next)=>{if(req.method==='POST'){posts++;assert.equal(req.get('X-WOS-Assistant-Version'),'3');}if(req.method==='GET'&&(hold||forge)){const held=hold,forged=forge;hold=false;forge=false;const json=res.json.bind(res);res.json=body=>{if(forged&&body.follow_up_v3)body.follow_up_v3.snapshot_id='0'.repeat(64);if(held){release=()=>json(body);return res;}return json(body);};}next();});
  function legacy(req,res,next){if(!authenticated)return res.status(401).json({code:'SESSION_REQUIRED'});req.currentUser={id:'synthetic-owner',role:'admin'};next();}
  function strict(req,res,next){if(!authenticated||!signed)return res.status(401).json({code:'SESSION_REQUIRED'});req.currentUser={id:'synthetic-owner',role:'admin'};next();}
  registerAssistantSnapshotRoutes(app,{db:{readDBStrict:()=>store,writeDB:value=>{store=value;writes++;}},requireAdmin:legacy,requireV3Admin:strict,canUseV3:()=>signed&&authenticated,now:()=>now});
  app.get('/app',(_,res)=>res.sendFile(path.join(__dirname,'../dashboard/workspace/index.html')));app.get('/favicon.ico',(_,res)=>res.status(204).end());app.use('/dashboard',express.static(path.join(__dirname,'../dashboard')));
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));}),base='http://127.0.0.1:'+server.address().port;
  const context=await browser.newContext({viewport:{width,height:width===1366?768:915}}),page=await context.newPage(),errors=[],external=[],unexpected=[];
  page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',route=>{const req=route.request(),u=new URL(req.url());if(u.origin!==base){external.push(u.origin);return route.abort();}if(req.method()!=='GET'&&!(req.method()==='POST'&&u.pathname==='/api/dashboard/assistant-snapshots')){unexpected.push(req.method());return route.abort();}return route.continue();});
  try{
   await page.goto(base+'/app?preview=1');await page.getByText('No file imported yet.',{exact:true}).waitFor();
   const input=data();await page.locator('#assistant-file').setInputFiles({name:'synthetic-v3.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(input))});assert.equal(writes,0);
   await page.locator('#assistant-import').click();await page.getByRole('heading',{name:'Deal Desk',exact:true}).waitFor();await page.getByText('Assistant file imported.',{exact:true}).waitFor();
   const rows=page.locator('[data-owner-row]');assert.equal(await rows.count(),7);assert.equal(writes,1);assert.equal(posts,1);
   for(const name of ['Follow up today','Upcoming','Closed (no)','Unlinked','Follow-up review'])assert(await page.getByRole('heading',{name,exact:true}).count()>0);
   await page.locator('[data-owner-routes]').evaluateAll(items=>items.forEach(el=>{el.open=true;}));
   const plain=await page.locator('#assistant-slot').innerText();assert(!plain.includes('SYNTHETIC_WITHHELD_PHONE'));assert(plain.includes('Missing sourced contact'));assert(plain.includes('Possible number - not confirmed'));assert(plain.includes('Find the heirs'));assert(plain.includes('Reply owed'));assert(plain.includes('Follow-up due'));assert(plain.includes('Derived')||plain.includes('(derived)'));assert(plain.includes('Sale date not confirmed'));
   await page.locator('[data-owner-routes]').evaluateAll(items=>items.forEach(el=>{el.open=false;}));
   assert.equal(await page.locator('#assistant-slot img[src=x]').count(),0);assert.equal(await page.locator('[data-owner-row] a[href^="tel:"],[data-owner-row] a[href^="sms:"],[data-owner-row] a[href^="mailto:"]').count(),0);assert.equal(await page.locator('[data-decision-choice],[data-assistant-copy]').count(),0,'No v2 answer writer or inherited send controls on v3');
   const closed=page.getByRole('heading',{name:'Synthetic refusal property',exact:true}).locator('..');assert((await closed.innerText()).includes('Not interested, please stop.'));assert((await closed.innerText()).includes('Do not contact'));assert((await rows.first().innerText()).includes('$0'));
   for(const row of await rows.all()){const g=await row.evaluate(el=>{const r=el.getBoundingClientRect(),b=el.querySelector('button').getBoundingClientRect();return {overflow:el.scrollWidth>el.clientWidth,inside:b.left>=r.left&&b.right<=r.right,height:b.height};});assert.equal(g.overflow,false);assert(g.inside);assert(g.height>=44);}
   const first=rows.first();assert((await first.innerText()).includes('Synthetic owner lead 6'),'Oldest derived due time comes first while all verified spreads are unknown');await first.getByRole('button',{name:'Review reported sources',exact:true}).click();assert((await page.locator('#assistant-detail').innerText()).includes('Synthetic owner lead 6'));assert((await page.locator('#assistant-detail').innerText()).includes('owner-list-2026-11-28-a.txt'));await page.keyboard.press('Escape');
   await first.getByRole('button',{name:'Review reported sources',exact:true}).click();await page.getByRole('button',{name:'Close Assistant-reported deal',exact:true}).click();
   await page.evaluate(()=>{const buttons=document.querySelectorAll('[data-owner-review]');window.staleOwnerButton=buttons[0];buttons[0].dataset.ownerReview=buttons[1].dataset.ownerReview;buttons[0].click();});assert.equal(await page.locator('#assistant-detail').isVisible(),false,'Bound target cannot be replaced by another valid property');
   await page.getByRole('button',{name:'Refresh assistant sheet',exact:true}).click();await rows.first().waitFor();await page.evaluate(()=>window.staleOwnerButton.click());assert.equal(await page.locator('#assistant-detail').isVisible(),false,'Detached source controls cannot reopen private detail');
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   if(process.env.WOS_V3_PROOF_DIR){fs.mkdirSync(process.env.WOS_V3_PROOF_DIR,{recursive:true});await page.getByRole('heading',{name:'Deal Desk',exact:true}).evaluate(el=>el.scrollIntoView({block:'start'}));await page.screenshot({path:path.join(process.env.WOS_V3_PROOF_DIR,'synthetic-v3-'+width+'.png')});}
   signed=false;await page.getByRole('button',{name:'Refresh assistant sheet',exact:true}).click();await page.getByText('A signed admin session is required to view the current owner-lead file.',{exact:true}).waitFor();assert.equal(await rows.count(),0,'Hosted anonymous fallback never paints the current v3 file');assert(await page.locator('#assistant-file').isDisabled(),'Masked fallback cannot pick a legacy replacement');
   signed=true;await page.getByRole('button',{name:'Refresh assistant sheet',exact:true}).click();await rows.first().waitFor();
   forge=true;await page.getByRole('button',{name:'Refresh assistant sheet',exact:true}).click();await page.getByText('Assistant data is unavailable. Refresh to try again.',{exact:true}).waitFor();assert.equal(await rows.count(),0,'Forged projection receipt clears private rows');
   await page.getByRole('button',{name:'Refresh assistant sheet',exact:true}).click();await rows.first().waitFor();hold=true;await page.getByRole('button',{name:'Refresh assistant sheet',exact:true}).click();const deadline=Date.now()+5000;while(!release&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));assert(release);assert.equal(await rows.count(),0);
   authenticated=false;await page.getByRole('button',{name:'Refresh recorded work',exact:true}).click();await page.getByRole('heading',{name:'Unlock your workspace',exact:true}).waitFor();release();await page.waitForTimeout(50);assert.equal(await rows.count(),0,'Late private response after sign-out cannot repaint');
   assert.equal(writes,1);assert.equal(posts,1);assert.equal(store.assistant_snapshots.length,1);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(unexpected,[]);
  }finally{await context.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
 }}finally{await browser.close();}
 console.log('assistant-v3-ui: actual explicit v3 upload/normalized source/cadence/refusal/DNC/heirs/unlinked at1366/400/412, exact sources modal/forgery/fallback/late401 guards, zero external/business actions passed');
}
main().catch(error=>{console.error(error.stack);process.exitCode=1;});
