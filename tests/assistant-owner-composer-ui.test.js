'use strict';
const assert = require('node:assert/strict');
const express = require('express'), path = require('node:path'), fs = require('node:fs');
const {fixture} = require('./helpers/assistant-snapshot-v3-fixture');
const {lead} = require('./helpers/lead-contact-fixture');
const {registerAssistantSnapshotRoutes} = require('../modules/records/assistant-snapshot-routes');
const {appendSnapshot} = require('../modules/records/assistant-snapshot');
const {launchChromiumWithResolvedBrowser} = require('../modules/research/playwright-browser-resolver');
const now = '2026-11-29T16:00:00Z';
function snapshot() {
  const s = fixture(), p = s.properties[0]; s.touches = []; s.properties = [];
  for (let i = 0; i < 3; i++) {
    const row = structuredClone(p); row.canonical_ref = 'P-copy-' + i;
    row.label = ['Synthetic owner lead', 'Synthetic reviewed deal', 'Synthetic unlinked property'][i];
    row.source_refs.forEach(ref => ref.row = 'COPY-' + i);
    if (i < 2) row.record_binding = {record_ref: i ? 'WOS-TX-1032' : 'WOS-TX-1031', bound_at: '2026-11-29T14:00:00Z'};
    s.properties.push(row);
  }
  return s;
}
function currentLead() { return {...lead(), record_ref: 'WOS-TX-1031'}; }
async function main() {
  const {browser} = await launchChromiumWithResolvedBrowser(require('playwright'), {headless:true});
  try { for (const width of [1366, 400, 412]) {
    let store = {users:[{id:'synthetic-admin',role:'admin'}], leads:[currentLead()], reviewed_deals:[{...lead(),id:'synthetic-deal',record_ref:'WOS-TX-1032'}]}, writes = 0;
    const app = express(), admin = (req,res,next) => { req.currentUser={id:'synthetic-admin',role:'admin'}; next(); };
    registerAssistantSnapshotRoutes(app,{db:{readDBStrict:()=>store,writeDB:s=>{store=s;writes++;}},requireAdmin:admin,requireV3Admin:admin,canUseV3:()=>true,now:()=>now});
    app.get('/api/auth/session',(_,res)=>res.json({authenticated:true,role:'admin'}));
    app.get('/api/dashboard/today-workspace',(_,res)=>res.json({source_kind:'derived_workflow',now,today:'2026-11-29',counts:{},actions:[],best_deals:[],last_24h:[],capabilities:{assistant_snapshot_import:true}}));
    app.get('/app',(_,res)=>res.sendFile(path.join(__dirname,'../dashboard/workspace/index.html')));
    app.get('/favicon.ico',(_,res)=>res.status(204).end()); app.use('/dashboard',express.static(path.join(__dirname,'../dashboard')));
    const server = await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
    const base='http://127.0.0.1:'+server.address().port, context=await browser.newContext({viewport:{width,height:width===1366?900:915}}), page=await context.newPage();
    const errors=[], outside=[], unexpected=[], requests=[];
    await page.addInitScript(()=>{
      window.__copies=[]; window.__storageWrites=[];
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{if(window.__copyFails)throw Error();window.__copies.push(value);}}});
      const set=Storage.prototype.setItem;
      Storage.prototype.setItem=function(...args){window.__storageWrites.push(args[0]);return set.apply(this,args);};
      let reader;
      Object.defineProperty(window,'WOSAssistantFollowUp',{configurable:true,get(){return reader;},set(api){reader=api;const read=api.read;api.read=(...args)=>{window.__copyView=read(...args);return window.__copyView;};}});
    });
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{const q=route.request(),u=new URL(q.url());requests.push(q.method()+' '+u.pathname);if(u.origin!==base){outside.push(u.origin);return route.abort();}if(q.method()!=='GET'&&!(q.method()==='POST'&&u.pathname==='/api/dashboard/assistant-snapshots')){unexpected.push(q.method()+' '+u.pathname);return route.abort();}return route.continue();});
    try {
      await page.goto(base+'/app?preview=1'); await page.getByText('No file imported yet.',{exact:true}).waitFor();
      await page.locator('#assistant-file').setInputFiles({name:'synthetic-copy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(snapshot()))});
      await page.locator('#assistant-import').click(); await page.getByText('Assistant file imported.',{exact:true}).waitFor();
      const row=page.getByRole('heading',{name:'Synthetic owner lead',exact:true}).locator('..'), form=row.locator('[data-owner-composer]'), text=form.locator('textarea'), tick=form.locator('input'), copy=form.getByRole('button',{name:'Copy text',exact:true});
      assert.equal(await page.locator('[data-owner-composer]').count(),1);
      assert.equal(await text.inputValue(),''); assert.equal(await tick.isChecked(),false); assert.equal(await copy.isDisabled(),true);
      assert.equal(await form.locator('[data-copy-recipient]').innerText(),'Phone ending in 1234');
      assert.equal(await form.getByRole('link').count(),0); assert.equal(await page.locator('a[href^="mailto:"]').count(),0);
      assert.match(await row.innerText(),/Email draft - not available yet \(no confirmed email route\)/);
      assert.equal(await form.locator('output').innerText(),'0 / 300'); await tick.check(); assert.equal(await copy.isDisabled(),true);
      await text.fill('a'.repeat(301)); assert.equal(await form.locator('output').innerText(),'301 / 300'); assert.equal(await copy.isDisabled(),true);
      const emoji=String.fromCodePoint(0x1f600), typed=emoji.repeat(299)+'é';
      await text.fill(typed); assert.equal(await form.locator('output').innerText(),'300 / 300'); assert.equal(await copy.isDisabled(),false);
      const beforeRequests=requests.length, beforeStorage=await page.evaluate(()=>window.__storageWrites.slice()), before=JSON.stringify(store);
      await copy.click(); await page.getByText('Text copied. Nothing was sent.',{exact:true}).waitFor();
      assert.deepEqual(await page.evaluate(()=>window.__copies),[typed]); assert.equal(requests.length,beforeRequests); assert.deepEqual(await page.evaluate(()=>window.__storageWrites),beforeStorage); assert.equal(JSON.stringify(store),before); assert.equal(writes,1);
      await page.evaluate(()=>{window.__copyFails=true;}); await copy.click(); await page.getByText('Text could not be copied. Nothing was sent.',{exact:true}).waitFor(); assert.equal((await page.evaluate(()=>window.__copies)).length,1);
      await page.evaluate(()=>{window.__copyFails=false;});
      async function refresh() { await page.locator('#assistant-refresh').click(); await row.waitFor(); }
      await refresh(); assert.equal(await text.inputValue(),''); assert.equal(await tick.isChecked(),false); assert.equal(await copy.isDisabled(),true);
      await text.fill('Synthetic operator message'); assert.equal(await copy.isDisabled(),true);
      await tick.focus(); await page.keyboard.press('Space'); assert.equal(await tick.isChecked(),true);
      const geometry=await form.locator('textarea,button,label.ws-assistant-check').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return {width:r.width,height:r.height,overflow:n.scrollWidth>n.clientWidth+2};}));
      assert(geometry.every(r=>r.width>=43&&r.height>=43&&!r.overflow)); assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
      if(process.env.WOS_CAPTURE_SYNTHETIC==='1') {
        const dir=path.join(__dirname,'../docs/screens/2026-12-01-v3-owner-copy');fs.mkdirSync(dir,{recursive:true});await form.scrollIntoViewIfNeeded();
        await page.screenshot({path:path.join(dir,'synthetic-copy-'+width+'.png'),fullPage:false,mask:[page.locator('[data-owner-row] > h4'),page.locator('[data-owner-row] > p').filter({hasText:'(reported owner)'}),page.locator('[data-copy-recipient]'),text]});
      }
      // Mutate only the synthetic in-memory projection to check the click-time guard without a GET.
      for(const change of ['number','readiness','duplicate','refusal']) {
        await refresh(); await text.fill('Synthetic text'); await tick.check();
        await page.evaluate(key=>{const rows=window.__copyView.follow_up_v3.rows;if(key==='number')rows[0].local_handoff.number='+15550109999';if(key==='readiness')rows[0].contact_readiness.state='not_reachable';if(key==='duplicate')rows.push(rows[0]);if(key==='refusal')rows[0].status='refusal_reported';},change); await copy.click();
        assert.equal(await tick.isChecked(),false); assert.equal(await form.isVisible(),false); assert.equal((await page.evaluate(()=>window.__copies)).length,1);
      }
      // Current raw saved state always restricts even when the imported snapshot still allows.
      for(const mutate of [s=>{s.leads[0].do_not_contact=true;},s=>{s.leads[0].do_not_call=true;},s=>{s.leads.push({...s.leads[0]});},s=>{s.leads[0].free_contact_routes[0].status='possible';},s=>{s.leads[0].free_contact_routes[0].status='unconfirmed';},s=>{s.leads[0].free_contact_routes[0].status='rejected';},s=>{s.leads[0].owner_record={};},s=>{s.leads[0].lifecycle_status={quarantined:true};}]) {
        store.leads=[currentLead()]; mutate(store); await refresh(); assert.equal(await page.locator('[data-owner-composer]').count(),0);
      }
      for(const restriction of ['dnc','refusal']) {
        store.leads=[currentLead()];const s=snapshot();
        if(restriction==='dnc')s.properties[0].contacts[0].dnc='yes';
        else s.touches.push({event_id:'copy-refusal',canonical_ref:s.properties[0].canonical_ref,channel:'sms',direction:'in',at:'2026-11-29T14:30:00Z',kind:'refusal',speaker_role:'owner',quote:'Do not contact me',source:{file:'synthetic/refusal.txt',line:1}});
        store=appendSnapshot(store,Buffer.from(JSON.stringify(s)),{now,operatorId:'synthetic-admin',filename:'synthetic-'+restriction+'.json',allowV3:true});
        await refresh(); assert.equal(await page.locator('[data-owner-composer]').count(),0);
      }
      store.leads=[currentLead()]; store.users=[]; await refresh(); assert.equal(await page.locator('[data-owner-composer]').count(),0);
      assert.equal(writes,1); assert.deepEqual(outside,[]); assert.deepEqual(unexpected,[]); assert.deepEqual(errors,[]);
    } finally {await context.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  } console.log('owner composer actual-route UI1366/400/412: volatile typed-only masked recipient/confirmation/code-point cap/clipboard only/no storage or network/currentness/negative authority PASS');
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
