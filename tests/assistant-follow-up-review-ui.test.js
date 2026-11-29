'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),express=require('express');
const {fixture}=require('./helpers/assistant-snapshot-fixture');
const {fixture:v2Fixture}=require('./helpers/assistant-snapshot-v2-fixture');
const {appendSnapshot}=require('../modules/records/assistant-snapshot');
const {registerAssistantSnapshotRoutes}=require('../modules/records/assistant-snapshot-routes');
const {registerDecisionAnswerRoutes}=require('../modules/records/assistant-decision-answer-routes');
const {launchChromiumWithResolvedBrowser}=require('../modules/research/playwright-browser-resolver');
const now='2026-10-31T12:00:00Z';
async function main(){
 const {browser}=await launchChromiumWithResolvedBrowser(require('playwright'),{headless:true});
 try{for(const width of [1366,400,412]){
  let authenticated=true,writes=0,hold=false,release;
  function seed(version){const data=version===2?v2Fixture():fixture(),first=data.deals[0];
   first.name='Synthetic property <img src=x>';first.people[0].name='Synthetic person';first.people[0].phone=null;first.people[0].email=null;
   first.numbers.fee_estimate_low=null;first.numbers.fee_estimate_high=null;first.stage='dead';first.log=[{at:'2026-10-25',text:'Synthetic note: not interested in a lower price is not a refusal.'}];
   const second=structuredClone(first);second.id='synthetic-high';second.name='Synthetic priority property';second.stage='closed';second.numbers.fee_estimate_low=1000;second.numbers.fee_estimate_high=2000;second.numbers.ask=0;data.deals.push(second);
   return appendSnapshot({},Buffer.from(JSON.stringify(data)),{now,operatorId:'synthetic-owner',filename:'synthetic.json'});
  }
  let store=seed(1);const app=express();
  app.get('/api/auth/session',(_,res)=>res.json({authenticated,role:'admin'}));
  app.get('/api/dashboard/today-workspace',(_,res)=>res.json({source_kind:'derived_workflow',now,today:'2026-10-31',counts:{},actions:[],best_deals:[],last_24h:[],capabilities:{assistant_snapshot_import:true}}));
  app.use('/api/dashboard/assistant-snapshots',(req,res,next)=>{if(hold&&req.method==='GET'){hold=false;const json=res.json.bind(res);res.json=body=>{release=()=>json(body);return res;};}next();});
  const deps={db:{readDBStrict:()=>store,writeDB:()=>{writes++;throw Error('writes forbidden');}},requireAdmin(req,res,next){if(!authenticated)return res.status(401).json({code:'SESSION_REQUIRED'});req.currentUser={id:'synthetic-owner',role:'admin'};next();},now:()=>now};
  registerAssistantSnapshotRoutes(app,deps);registerDecisionAnswerRoutes(app,deps);
  app.get('/app',(_,res)=>res.sendFile(path.join(__dirname,'../dashboard/workspace/index.html')));app.get('/favicon.ico',(_,res)=>res.status(204).end());app.use('/dashboard',express.static(path.join(__dirname,'../dashboard')));
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  const base='http://127.0.0.1:'+server.address().port,context=await browser.newContext({viewport:{width,height:width===1366?768:915}}),page=await context.newPage(),errors=[],blocked=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{const r=route.request();if(new URL(r.url()).origin!==base||r.method()!=='GET'){blocked.push(r.method());return route.abort();}return route.continue();});
  try{
   await page.goto(base+'/app?preview=1');const rows=page.locator('[data-follow-up-row]');await rows.first().waitFor();assert.equal(await rows.count(),2);
   const first=rows.first();assert((await first.innerText()).includes('Synthetic priority property'));assert((await first.innerText()).includes('Reported stage: Closed'));assert((await first.innerText()).includes('$0'));assert((await first.innerText()).includes('costs not confirmed'));
   assert((await rows.nth(1).innerText()).includes('Needs follow-up review'));assert((await rows.nth(1).innerText()).includes('Next touch due: Not reported'));assert((await rows.nth(1).innerText()).includes('Synthetic person (buyer)'));
   assert.equal(await page.locator('.ws-follow-up-review img[src=x]').count(),0);
   for(const row of await rows.all()){const g=await row.evaluate(el=>{const r=el.getBoundingClientRect(),b=el.querySelector('button').getBoundingClientRect();return {overflow:el.scrollWidth>el.clientWidth,buttonInside:b.left>=r.left&&b.right<=r.right,height:b.height};});assert.equal(g.overflow,false);assert(g.buttonInside);assert(g.height>=44);}
   await first.getByRole('button',{name:'Review reported deal',exact:true}).click();assert((await page.locator('#assistant-detail').innerText()).includes('Synthetic priority property'));await page.keyboard.press('Escape');
   await rows.nth(1).getByRole('button',{name:'Review reported deal',exact:true}).click();assert((await page.locator('#assistant-detail').innerText()).includes('Synthetic property <img src=x>'));await page.getByRole('button',{name:'Close Assistant-reported deal',exact:true}).click();
   await page.evaluate(()=>{const button=document.querySelector('[data-follow-up-review]');window.staleReviewButton=button;button.dataset.followUpReview='forged-id';button.click();});assert.equal(await page.locator('#assistant-detail').isVisible(),false);
   await page.evaluate(()=>{const buttons=document.querySelectorAll('[data-follow-up-review]');buttons[0].dataset.followUpReview=buttons[1].dataset.followUpReview;buttons[0].click();});assert.equal(await page.locator('#assistant-detail').isVisible(),false,'Even another valid current deal ID cannot retarget a bound button');
   store=seed(2);await page.getByRole('button',{name:'Refresh assistant sheet',exact:true}).click();await page.getByRole('heading',{name:'Decision Desk',exact:true}).waitFor();await rows.first().waitFor();assert.equal(await rows.count(),2,'Version2 keeps the follow-up review above the existing Decision Desk');
   await page.evaluate(()=>window.staleReviewButton.click());assert.equal(await page.locator('#assistant-detail').isVisible(),false,'Detached old receipt controls cannot reopen a replacement receipt');
   assert.equal(await page.locator('[data-decision-card]').count(),3,'Existing decision cards retained');
   await rows.first().getByRole('button',{name:'Review reported deal',exact:true}).click();assert((await page.locator('#assistant-detail').innerText()).includes('Synthetic priority property'));await page.keyboard.press('Escape');
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   if(process.env.WOS_FOLLOW_UP_PROOF_DIR){fs.mkdirSync(process.env.WOS_FOLLOW_UP_PROOF_DIR,{recursive:true});await page.locator('.ws-follow-up-review > h3').evaluate(el=>el.scrollIntoView({block:'start'}));await page.screenshot({path:path.join(process.env.WOS_FOLLOW_UP_PROOF_DIR,'synthetic-follow-up-top-'+width+'.png')});}
   hold=true;await page.getByRole('button',{name:'Refresh assistant sheet',exact:true}).click();const deadline=Date.now()+5000;while(!release&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));assert(release);assert.equal(await rows.count(),0,'Pending replacement removes private review rows');
   authenticated=false;await page.getByRole('button',{name:'Refresh recorded work',exact:true}).click();await page.getByRole('heading',{name:'Unlock your workspace',exact:true}).waitFor();release();assert.equal(await rows.count(),0,'Late private read cannot restore the signed-out view');
   assert.equal(writes,0);assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
  }finally{await context.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
 }}finally{await browser.close();}
 console.log('assistant-follow-up-review-ui: actual v1/v2 read-only receipts at1366/400/412, all stages/exact details, forged/detached/late401 guards, zero writes/external requests and geometry passed');
}
if(require.main===module)main().catch(error=>{console.error(error.stack);process.exitCode=1;});
