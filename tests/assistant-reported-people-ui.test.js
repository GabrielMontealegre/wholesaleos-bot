'use strict';
const assert=require('node:assert/strict'),express=require('express'),path=require('node:path'),fs=require('node:fs');
const {snapshot,withPeople}=require('./helpers/assistant-people-fixture');
const {lead}=require('./helpers/lead-contact-fixture');
const {appendSnapshot}=require('../modules/records/assistant-snapshot');
const {registerAssistantSnapshotRoutes}=require('../modules/records/assistant-snapshot-routes');
const {launchChromiumWithResolvedBrowser}=require('../modules/research/playwright-browser-resolver');
const now='2026-11-29T16:00:00Z';
async function main(){const {browser}=await launchChromiumWithResolvedBrowser(require('playwright'),{headless:true});
 try{for(const width of [1366,400,412]){
  const canonical={users:[{id:'synthetic-admin',role:'admin'}],leads:[{...lead(),record_ref:'WOS-TX-1031'}]},options={now,operatorId:'synthetic-admin',filename:'synthetic-people.json',allowV3:true};
  let store=appendSnapshot(canonical,Buffer.from(JSON.stringify(withPeople())),options),clock=now,writes=0,signed=true,forged=false;
  const app=express(),admin=(req,res,next)=>{req.currentUser={id:'synthetic-admin',role:'admin'};next();};
  app.use((req,res,next)=>{const send=res.json.bind(res);res.json=body=>{if(forged&&body.follow_up_v3){body.latest.snapshot.properties[0].people[0].role_source_ref=99;body.follow_up_v3.rows[0].property.people[0].role_source_ref=99;}return send(body);};next();});
  registerAssistantSnapshotRoutes(app,{db:{readDBStrict:()=>store,writeDB:s=>{store=s;writes++;}},requireAdmin:admin,requireV3Admin:admin,canUseV3:()=>signed,now:()=>clock});
  app.get('/api/auth/session',(_,res)=>res.json({authenticated:true,role:'admin'}));
  app.get('/api/dashboard/today-workspace',(_,res)=>res.json({source_kind:'derived_workflow',now,today:'2026-11-29',counts:{},actions:[],best_deals:[],last_24h:[],capabilities:{assistant_snapshot_import:true}}));
  app.get('/app',(_,res)=>res.sendFile(path.join(__dirname,'../dashboard/workspace/index.html')));app.get('/favicon.ico',(_,res)=>res.status(204).end());app.use('/dashboard',express.static(path.join(__dirname,'../dashboard')));
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));}),base='http://127.0.0.1:'+server.address().port,context=await browser.newContext({viewport:{width,height:width===1366?900:915}}),page=await context.newPage(),outside=[],unexpected=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',route=>{const q=route.request(),u=new URL(q.url());if(u.origin!==base){outside.push(u.origin);return route.abort();}if(q.method()!=='GET'){unexpected.push(q.method()+' '+u.pathname);return route.abort();}return route.continue();});
  try{
   await page.goto(base+'/app?preview=1');const row=page.getByRole('heading',{name:'Synthetic role property',exact:true}).locator('..'),people=row.locator('[data-reported-people]');await people.waitFor();
   assert.match(await people.innerText(),/Synthetic Agent - Seller's agent \(reported\)/);assert.match(await people.innerText(),/Synthetic Buyer - Buyer \(reported\)/);assert.match(await people.innerText(),/Synthetic Unknown - Role unknown \(reported\)/);
   assert.match(await people.innerText(),/owner-list-2026-11-28-a.txt · Row N-001 · Captured/);assert.match(await people.innerText(),/Source reports this person as seller agent/);
   assert.equal(await row.locator('[data-reported-buyer]').innerText(),'Reported buyer number $130,000 - from Synthetic Buyer');assert.equal(await people.locator('button,input,a').count(),0);
   assert.equal(await row.locator('[data-owner-composer]').count(),1);assert.equal(await page.locator('a[href^="mailto:"]').count(),0);assert.match(await row.innerText(),/Email draft - not available yet/);
   const originalReceipt=JSON.stringify(store.assistant_snapshots);await page.locator('#assistant-refresh').click();await people.waitFor();assert.equal(JSON.stringify(store.assistant_snapshots),originalReceipt);assert.equal(writes,0);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
   const bounds=await people.evaluate(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,overflow:el.scrollWidth>el.clientWidth+2};});assert(bounds.left>=0&&bounds.right<=width+1&&!bounds.overflow);
   if(width<=480){const buyerBounds=await row.locator('[data-reported-buyer-number]').boundingBox();assert(buyerBounds.width>=width-40,'Attributed buyer source uses the full phone row');}
   if(process.env.WOS_CAPTURE_SYNTHETIC==='1'){const dir=path.join(__dirname,'../docs/screens/2026-12-01-v3-reported-people');fs.mkdirSync(dir,{recursive:true});const mask=[page.locator('[data-owner-row] > h4'),page.locator('[data-owner-row] > p').filter({hasText:'(reported owner)'}),page.locator('[data-reported-person]'),page.locator('[data-copy-recipient]'),page.locator('[data-owner-row] > p').filter({hasText:'Current sourced route:'}),page.locator('[data-owner-routes]')];await people.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'synthetic-people-'+width+'.png'),fullPage:false,mask});await row.locator('[data-reported-buyer]').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'synthetic-buyer-'+width+'.png'),fullPage:false,mask});}
   async function show(s){clock=now;store=appendSnapshot(canonical,Buffer.from(JSON.stringify(s)),options);await page.locator('#assistant-refresh').click();await row.waitFor();}
   const legacy=snapshot();legacy.properties[0].owner.kind='buyer';await show(legacy);assert.equal(await people.count(),0);assert.match(await row.innerText(),/Roles not recorded/);assert.match(await row.innerText(),/Buyer not named/);assert.equal(await row.locator('[data-reported-buyer]').count(),0);
   const conflict=withPeople();conflict.properties[0].people.push({...conflict.properties[0].people[1],person_ref:'same-name-other-role',display:'  synthetic   BUYER ',role:'seller'});await show(conflict);assert.equal(await people.getByText(/Conflicting roles in sources/).count(),2);assert.equal(await row.locator('[data-reported-buyer]').count(),0);assert.match(await row.innerText(),/\$130,000\s+Buyer not named/);
   const future=withPeople();future.generated_at=now;future.exported_at='2026-11-29T16:02:00Z';future.properties[0].source_refs[1].captured_at='2026-11-29T16:01:00Z';await show(future);assert.match(await people.innerText(),/Role not confirmed - check source/);assert.equal(await row.locator('[data-reported-buyer]').count(),0);assert.match(await row.innerText(),/\$130,000\s+Buyer not named/);
   const stored=JSON.stringify(store);clock='2026-11-29T16:03:00Z';await page.locator('#assistant-refresh').click();await row.locator('[data-reported-buyer]').waitFor();assert.equal(JSON.stringify(store),stored,'Read-time source warning recomputed without a write');
   const wrongTime=withPeople(future);wrongTime.properties[0].people[1].role_source_ref=0;await show(wrongTime);assert.match(await people.innerText(),/Synthetic Buyer - Buyer \(reported\)/);assert.equal(await row.locator('[data-reported-buyer]').count(),0,'Future attribution source cannot name buyer even with current role source');
   const escaped=withPeople();escaped.properties[0].people[0].display='<img src=x onerror="throw 1">';await show(escaped);assert.equal(await people.locator('img').count(),0);assert.match(await people.innerText(),/<img src=x/);
   forged=true;await page.locator('#assistant-refresh').click();await page.getByText('Assistant data is unavailable. Refresh to try again.',{exact:true}).waitFor();assert.equal(await page.locator('[data-owner-row]').count(),0);forged=false;
   signed=false;await page.locator('#assistant-refresh').click();await page.getByText('A signed admin session is required to view the current owner-lead file.',{exact:true}).waitFor();assert.equal(await page.locator('[data-reported-people]').count(),0);
   assert.equal(writes,0);assert.deepEqual(store.leads,canonical.leads);assert.deepEqual(outside,[]);assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
  }finally{await context.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
 }console.log('reported people actual-route UI1366/400/412: roles/source/evidence/buyer attribution, old DTO/unknown/no inference/conflict/future/current clock/escaping/forged/auth withholding/immutable GET/no writes-egress PASS');
 }finally{await browser.close();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
