'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),express=require('express');
const {snapshot,proof}=require('./helpers/assistant-deadline-proof-fixture.cjs');
const {registerAssistantSnapshotRoutes}=require('../modules/records/assistant-snapshot-routes');
const {launchChromiumWithResolvedBrowser}=require('../modules/research/playwright-browser-resolver');
const now='2026-11-29T16:00:00Z';
function data(){const s=snapshot(),template=structuredClone(s.properties[0]);s.properties=[];
 for(let i=0;i<7;i++){const p=structuredClone(template);p.canonical_ref='S-'+i;p.label='Synthetic deadline '+i;p.source_refs.forEach(ref=>ref.row='source-'+i);p.deadline.raw_proof=proof(i===1?'12/16/2026':i===2?'10/07/2026':'10/16/2026');s.properties.push(p);}
 s.properties[3].deadline.raw_proof.source_adapter_id='forged';delete s.properties[4].deadline.raw_proof;s.properties[4].deadline.resolver_state='RESOLVED';
 s.touches=[{event_id:'refusal',canonical_ref:'S-5',channel:'sms',direction:'in',at:'2026-11-28T18:30:00Z',kind:'refusal',quote:'Synthetic no, please stop.',speaker_role:'owner',source:{file:'interactions.jsonl',line:51}}];s.properties[6].contacts[0].dnc='yes';return s;}
async function main(){const {browser}=await launchChromiumWithResolvedBrowser(require('playwright'),{headless:true});
 try{for(const width of [1366,400,412]){let store={},writes=0,posts=0,forge=false;const app=express();
 app.get('/api/auth/session',(_,res)=>res.json({authenticated:true,role:'admin'}));app.get('/api/dashboard/today-workspace',(_,res)=>res.json({source_kind:'derived_workflow',now,today:'2026-11-29',counts:{},actions:[],best_deals:[],last_24h:[],capabilities:{assistant_snapshot_import:true}}));
 app.use('/api/dashboard/assistant-snapshots',(req,res,next)=>{if(req.method==='POST')posts++;if(req.method==='GET'&&forge){forge=false;const json=res.json.bind(res);res.json=body=>{if(body.follow_up_v3)body.follow_up_v3.rows[0].deadline_resolution.source.source_ref=1;return json(body);};}next();});
 const admin=(req,res,next)=>{req.currentUser={id:'synthetic-owner',role:'admin'};next();};
 registerAssistantSnapshotRoutes(app,{db:{readDBStrict:()=>store,writeDB:d=>{store=d;writes++;}},requireAdmin:admin,requireV3Admin:admin,canUseV3:()=>true,now:()=>now});
 app.get('/app',(_,res)=>res.sendFile(path.join(__dirname,'../dashboard/workspace/index.html')));app.get('/favicon.ico',(_,res)=>res.status(204).end());app.use('/dashboard',express.static(path.join(__dirname,'../dashboard')));
 const server=await new Promise(resolve=>{const srv=app.listen(0,'127.0.0.1',()=>resolve(srv));}),base='http://127.0.0.1:'+server.address().port;
 const context=await browser.newContext({viewport:{width,height:width===1366?768:915}}),page=await context.newPage(),errors=[],outside=[],unexpected=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{const q=r.request(),u=new URL(q.url());if(u.origin!==base){outside.push(u.origin);return r.abort();}if(q.method()!=='GET'&&!(q.method()==='POST'&&u.pathname==='/api/dashboard/assistant-snapshots')){unexpected.push(q.method());return r.abort();}return r.continue();});
 try{await page.goto(base+'/app?preview=1');await page.getByText('No file imported yet.',{exact:true}).waitFor();
 await page.locator('#assistant-file').setInputFiles({name:'synthetic-proof.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data()))});await page.locator('#assistant-import').click();await page.getByText('Assistant file imported.',{exact:true}).waitFor();
 const rows=page.locator('[data-owner-row]'),past=page.getByRole('heading',{name:'Past due',exact:true}).locator('..');assert.equal(await rows.count(),7);assert.equal(await past.locator('[data-owner-row]').count(),1);assert((await past.innerText()).includes('Synthetic deadline 0'));assert((await past.innerText()).includes('Oct 16, 2026'));assert((await past.innerText()).includes('Confirm ownership and the sale outcome'));
 assert((await page.getByRole('heading',{name:'Closed (no)',exact:true}).locator('..').innerText()).includes('Synthetic deadline 5'));
 for(const i of [1,2,3,4,6])assert(!(await past.innerText()).includes('Synthetic deadline '+i));
 assert((await page.getByRole('heading',{name:'Synthetic deadline 2',exact:true}).locator('..').innerText()).includes('Date order is not proven.'));assert((await page.getByRole('heading',{name:'Synthetic deadline 3',exact:true}).locator('..').innerText()).includes('Source origin or field could not be verified.'));
 await past.getByRole('button',{name:'Review reported sources',exact:true}).click();const dialog=page.locator('#assistant-detail');assert((await dialog.innerText()).includes('Raw deadline proof'));assert((await dialog.innerText()).includes('10/16/2026'));assert((await dialog.innerText()).includes('Superseded assistant claims'));assert((await dialog.innerText()).includes('source-0'));
 assert.equal(await dialog.evaluate(el=>{const b=el.querySelector('[data-dialog-body]');return b.scrollWidth>b.clientWidth;}),false);await page.keyboard.press('Escape');assert.equal(await dialog.isVisible(),false);
 await past.getByRole('button',{name:'Review reported sources',exact:true}).click();await page.getByRole('button',{name:'Close Assistant-reported deal',exact:true}).click();
 assert.equal(await page.locator('[data-owner-row] a[href^="tel:"],[data-owner-row] a[href^="sms:"],[data-owner-row] a[href^="mailto:"],[data-decision-choice]').count(),0);
 for(const r of await rows.all()){const g=await r.evaluate(el=>{const box=el.getBoundingClientRect(),b=el.querySelector('button').getBoundingClientRect();return {overflow:el.scrollWidth>el.clientWidth,inside:b.left>=box.left&&b.right<=box.right,height:b.height};});assert(!g.overflow);assert(g.inside);assert(g.height>=44);}
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 if(process.env.WOS_DEADLINE_PROOF_DIR){fs.mkdirSync(process.env.WOS_DEADLINE_PROOF_DIR,{recursive:true});await past.getByRole('heading',{name:'Past due',exact:true}).evaluate(el=>el.scrollIntoView({block:'start'}));await page.screenshot({path:path.join(process.env.WOS_DEADLINE_PROOF_DIR,'synthetic-deadline-'+width+'.png')});}
 forge=true;await page.getByRole('button',{name:'Refresh assistant sheet',exact:true}).click();await page.getByText('Assistant data is unavailable. Refresh to try again.',{exact:true}).waitFor();assert.equal(await rows.count(),0,'Forged source coordinate cannot paint a date lane');
 assert.equal(writes,1);assert.equal(posts,1);assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);assert.deepEqual(unexpected,[]);
 }finally{await context.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
 }}finally{await browser.close();}console.log('assistant-v3-deadline-ui: actual synthetic upload, Past due/unknown/refusal/DNC lanes, raw source/audit modal, forged DTO and geometry at1366/400/412 passed');}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});
