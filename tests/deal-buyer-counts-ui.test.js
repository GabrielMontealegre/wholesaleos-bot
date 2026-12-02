'use strict';
const assert=require('node:assert/strict'),express=require('express'),path=require('node:path'),fs=require('node:fs');
const {now,canonical,file,options}=require('./helpers/deal-buyer-counts-fixture');
const {appendSnapshot}=require('../modules/records/assistant-snapshot');
const {registerAssistantSnapshotRoutes}=require('../modules/records/assistant-snapshot-routes');
const {launchChromiumWithResolvedBrowser}=require('../modules/research/playwright-browser-resolver');
async function main(){const {browser}=await launchChromiumWithResolvedBrowser(require('playwright'),{headless:true});
 try{for(const width of [1366,400,412]){
  let db=canonical(),store=appendSnapshot(db,Buffer.from(JSON.stringify(file())),options),signed=true,forged=false,writes=0;
  const app=express(),admin=(req,res,next)=>{req.currentUser={id:'synthetic-admin',role:'admin'};next();};
  app.use((req,res,next)=>{const send=res.json.bind(res);res.json=body=>{if(forged&&body.follow_up_v3)body.follow_up_v3.rows[0].buyer_counts.signed=0;return send(body);};next();});
  registerAssistantSnapshotRoutes(app,{db:{readDBStrict:()=>store,writeDB:s=>{store=s;writes++;}},requireAdmin:admin,requireV3Admin:admin,canUseV3:()=>signed,now:()=>now});
  app.get('/api/auth/session',(_,res)=>res.json({authenticated:true,role:'admin'}));
  app.get('/api/dashboard/today-workspace',(_,res)=>res.json({source_kind:'derived_workflow',now,today:'2026-11-29',counts:{},actions:[],best_deals:[],last_24h:[],capabilities:{assistant_snapshot_import:true}}));
  app.get('/app',(_,res)=>res.sendFile(path.join(__dirname,'../dashboard/workspace/index.html')));app.get('/favicon.ico',(_,res)=>res.status(204).end());app.use('/dashboard',express.static(path.join(__dirname,'../dashboard')));
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));}),base='http://127.0.0.1:'+server.address().port,context=await browser.newContext({viewport:{width,height:width===1366?900:915}}),page=await context.newPage(),outside=[],unexpected=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',route=>{const q=route.request(),u=new URL(q.url());if(u.origin!==base){outside.push(u.origin);return route.abort();}if(q.method()!=='GET'){unexpected.push(q.method()+' '+u.pathname);return route.abort();}return route.continue();});
  try{
   await page.goto(base+'/app?preview=1');const row=page.getByRole('heading',{name:'Synthetic buyer evidence property',exact:true}).locator('..'),panel=row.locator('[data-buyer-counts]');await panel.waitFor();
   assert.deepEqual(await panel.locator('dd').allTextContents(),['2','1','Not tracked yet','Not tracked yet']);
   assert.equal(await panel.locator('[title]').count(),4);assert.match(await panel.innerText(),/Proof of funds recorded, not verified/);
   assert.match(await panel.innerText(),/Company grouping and trust ranking not recorded/);
   assert.equal(await panel.locator('[data-buyer-best-fits]').textContent(),'Synthetic buyer buyer-a, Synthetic buyer buyer-b');
   assert.equal(await panel.evaluate(el=>!!(el.compareDocumentPosition(el.parentElement.querySelector('.ws-follow-up-money'))&Node.DOCUMENT_POSITION_FOLLOWING)),true);
   assert.equal(await panel.locator('a,button,input').count(),0,'No recipient or send controls');
   await panel.scrollIntoViewIfNeeded();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
   const geometry=await panel.evaluate(el=>[el,...el.querySelectorAll('dl,dt,dd')].map(node=>{const r=node.getBoundingClientRect();return {left:r.left,right:r.right,overflow:node.scrollWidth>node.clientWidth+2};}));
   assert(geometry.every(r=>r.left>=0&&r.right<=width+1&&!r.overflow));
   if(process.env.WOS_CAPTURE_SYNTHETIC==='1'){const dir=path.join(__dirname,'../docs/screens/2026-12-01-buyer-evidence-counts');fs.mkdirSync(dir,{recursive:true});await page.screenshot({path:path.join(dir,'synthetic-counts-'+width+'.png'),fullPage:false,mask:[page.locator('[data-owner-row] > h4'),page.locator('[data-owner-row] > p').filter({hasText:'(reported owner)'}),page.locator('[data-buyer-best-fits]')]});}
   const unchanged=JSON.stringify(store);await page.locator('#assistant-refresh').click();await panel.waitFor();assert.equal(JSON.stringify(store),unchanged);
   async function show(edit){db=canonical();edit(db);store=appendSnapshot(db,Buffer.from(JSON.stringify(file())),options);await page.locator('#assistant-refresh').click();await panel.waitFor();}
   await show(db=>{db.reviewed_deals[0].state='';});assert.deepEqual(await panel.locator('dd').allTextContents(),['0','0','Not tracked yet','Not tracked yet']);assert.match(await panel.innerText(),/2 buyers with incomplete or conflicting criteria/);
   await show(db=>{db.buyers=[];});assert.deepEqual(await panel.locator('dd').allTextContents(),['0','0','Not tracked yet','Not tracked yet']);
   await show(db=>{db.buyers[0].do_not_contact=true;db.buyers[1].assistant_find.strategy_profile.pof_date='2026-11-30';});assert.deepEqual(await panel.locator('dd').allTextContents(),['1','0','Not tracked yet','Not tracked yet']);assert.doesNotMatch(await panel.locator('[data-buyer-best-fits]').textContent(),/buyer-a/);
   await show(db=>{db.reviewed_deals[0].deal_kind='jv';});assert.deepEqual(await panel.locator('dd').allTextContents(),['Not available','Not available','Not tracked yet','Not tracked yet']);assert.equal(await panel.locator('[data-buyer-best-fits]').count(),0);
   await show(db=>{db.buyers[0].name='<img src=x onerror="throw 1">';});assert.equal(await panel.locator('img').count(),0);assert.match(await panel.textContent(),/<img src=x/);
   db=canonical();delete db.buyers;store=appendSnapshot(db,Buffer.from(JSON.stringify(file())),options);await page.locator('#assistant-refresh').click();await row.waitFor();assert.equal(await panel.count(),0,'Old DTO without buyer data unchanged');
   await show(()=>{});forged=true;await page.locator('#assistant-refresh').click();await page.getByText('Assistant data is unavailable. Refresh to try again.',{exact:true}).waitFor();assert.equal(await panel.count(),0);forged=false;
   signed=false;await page.locator('#assistant-refresh').click();await page.getByText('A signed admin session is required to view the current owner-lead file.',{exact:true}).waitFor();assert.equal(await panel.count(),0);
   assert.equal(writes,0);assert.deepEqual(outside,[]);assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
  }finally{await context.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
 }console.log('buyer counts actual-route UI1366/400/412: four counts/tooltips/nulls/criteria/POF/hidden/escaping/old DTO/forged/auth/geometry/no write-egress PASS');
 }finally{await browser.close();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
