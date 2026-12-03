'use strict';
(function(root){
 const endpoint='/api/dashboard/buyer-test-records';
 const esc=value=>String(value==null?'':value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const icon=name=>'<img src="/dashboard/workspace/vendor/lucide-1.60.0/'+name+'.svg" width="20" height="20" style="filter:brightness(0) invert(.85)" alt="" aria-hidden="true">';
 let ticket=0,controller=null,record=null,offset=0,busy=false,focus=null;
 let capability=null,capabilityRead=null,capabilityActor='',capabilityTicket=0;
 function actor(){const a=root.APP;return a&&a.isAdmin===true&&a.currentUser&&a.currentUser.role==='admin'&&a.unlocked!==false?String(a.currentUser.id||''):'';}
 function currentCapability(){return capabilityActor===actor()?capability:null;}
 function cardAction(id){return actor()&&currentCapability()?.can_manage===true?'<button type="button" style="min-height:44px;max-width:100%;white-space:normal" data-buyer-test-mark="'+esc(id)+'" title="Mark this retained buyer as a test record">Mark as test record</button>':'';}
 function toolbarButton(){const label=currentCapability()?.can_manage===false?'Sign in to manage test records':'Test records';return '<button type="button" style="min-height:44px;display:inline-flex;align-items:center;gap:6px;max-width:100%;white-space:normal" data-buyer-test-list title="'+label+'">'+icon('list-checks')+label+'</button>';}
 function toolbar(){if(!actor()){resetCapability();return '';}ensureCapability();return '<span data-buyer-test-toolbar>'+toolbarButton()+'</span>';}
 function paintCapability(){
  if(typeof document==='undefined')return;
  if(currentCapability()?.can_manage!==true)document.querySelectorAll('[data-buyer-test-mark]').forEach(node=>node.remove());
  document.querySelectorAll('[data-buyer-test-toolbar]').forEach(node=>{node.innerHTML=actor()?toolbarButton():'';});
 }
 async function ensureCapability(){
  const id=actor();if(!id)return null;
  if(capabilityActor===id&&(capability||capabilityRead))return capabilityRead||capability;
  capabilityRead?.abort();capability=null;capabilityActor=id;const at=++capabilityTicket,abort=new AbortController();capabilityRead=abort;
  const timer=setTimeout(()=>abort.abort(),10000);
  try{
   const response=await root.fetch(endpoint+'/capabilities/current',{credentials:'include',cache:'no-store',redirect:'error',signal:abort.signal});
   if(!response.ok)throw Error('Capability unavailable');const result=await response.json();
   if(actor()!==id||at!==capabilityTicket)return null;
   capability={can_manage:result.can_manage===true,sign_in_available:result.sign_in_available===true};paintCapability();
   if(capability.can_manage&&!document.querySelector('[data-buyer-test-panel]')&&['buyers','buyers_found'].includes(root.APP?.page))root.render?.();
   return capability;
  }catch(_){if(actor()===id&&at===capabilityTicket){capability={can_manage:false,sign_in_available:false};paintCapability();}return null;}
  finally{clearTimeout(timer);if(at===capabilityTicket)capabilityRead=null;}
 }
 function signInStep(){
  shell('Test records','<p>A signed admin session is required. No records were loaded.</p>'+(currentCapability()?.sign_in_available===true?'<button type="button" data-buyer-test-signin>'+icon('arrow-up-right')+'Sign in to manage test records</button>':'<p>Secure sign-in is not configured. Ask the owner to configure dashboard sign-in.</p>'));
 }
 function time(at){const d=new Date(at);return Number.isFinite(d.getTime())?d.toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'Time not recorded';}
 function history(row){return row.history&&row.history.length?'<ul>'+row.history.map(e=>'<li>'+(e.marked?'Marked':'Unmarked')+' by <span class="buyer-test-private">'+esc(e.by)+'</span> - '+esc(time(e.at))+'</li>').join('')+'</ul>':'<p>Earlier review not recorded.</p>';}
 function shell(title,body){
  root.showModal('<section data-buyer-test-panel aria-label="'+esc(title)+'"><style>[data-buyer-test-panel]{max-width:760px;width:100%;min-width:0;color:var(--text,#e2e8f0)}[data-buyer-test-panel] header{display:flex;align-items:center;justify-content:space-between;gap:12px}[data-buyer-test-panel] h2{font-size:18px;margin:0}[data-buyer-test-panel] button{min-height:44px;padding:8px 12px;display:inline-flex;align-items:center;justify-content:center;gap:6px;max-width:100%;white-space:normal;color:inherit;background:transparent;border:1px solid var(--line,#637891);border-radius:6px;font:inherit;cursor:pointer}[data-buyer-test-panel] button:disabled{opacity:.5;cursor:default}[data-buyer-test-panel] article{padding:12px 0;border-bottom:1px solid var(--line,#637891);overflow-wrap:anywhere}[data-buyer-test-panel] h3{font-size:15px;margin:0}[data-buyer-test-panel] p,[data-buyer-test-panel] li{font-size:13px;line-height:1.5;overflow-wrap:anywhere}[data-buyer-test-panel] .buyer-test-body{max-height:62vh;overflow:auto;padding:12px 0}[data-buyer-test-panel] footer{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding-top:12px}[data-buyer-test-panel] img{filter:brightness(0) invert(.85)}</style><header><h2>'+esc(title)+'</h2><button type="button" data-buyer-test-close data-panel-dismiss="true" aria-label="Close test records" title="Close test records">'+icon('x')+'</button></header><div class="buyer-test-body">'+body+'</div><p role="status" data-buyer-test-status></p></section>');
 }
 function status(message){const el=document.querySelector('[data-buyer-test-status]');if(el)el.textContent=message;}
 function invalidate(){
  ticket++;controller?.abort();controller=null;record=null;busy=false;
 }
 function clear(){
  if(document.querySelector('[data-buyer-test-panel]'))root.closeModal();else invalidate();
 }
 async function request(path,options={}){
  controller?.abort();const abort=new AbortController();controller=abort;
  const timer=setTimeout(()=>abort.abort(),10000);
  try{
   const response=await root.fetch(path,{credentials:'include',cache:'no-store',redirect:'error',...options,signal:abort.signal});
   if(!response.ok)throw Error(response.status===409?'Record changed. Refresh before reviewing it again.':response.status===401||response.status===403?'A signed admin session is required.':response.status===429?'Too many requests. Wait before reviewing again.':'Request was not confirmed. Refresh before another action.');
   return await response.json();
  }finally{clearTimeout(timer);}
 }
 function active(id,at){return actor()===id&&ticket===at&&!!document.querySelector('[data-buyer-test-panel]');}
 async function openList(nextOffset=0){
  if(!actor())return false;offset=nextOffset;record=null;busy=false;
  const id=actor(),at=++ticket;shell('Test records','<p>Loading retained records...</p>');
  try{
   const result=await request(endpoint+'?offset='+offset);if(!active(id,at))return;
   if(result.can_manage!==true){capability={can_manage:false,sign_in_available:currentCapability()?.sign_in_available===true};capabilityActor=id;paintCapability();signInStep();return false;}
   const items=Array.isArray(result.items)?result.items:[];
   shell('Test records','<p>Retained test records: '+esc(result.total)+'.</p>'+items.map(row=>'<article><h3 class="buyer-test-private">'+esc(row.name)+'</h3>'+history(row)+(!row.audit_available?'<p>Review history needs attention before this record can change.</p>':row.other_test_markers?'<p>Other test markers remain on this record.</p>':'')+'<button type="button" data-buyer-test-unmark="'+esc(row.id)+'"'+(!row.can_unmark?' disabled':'')+'>Unmark</button></article>').join('')+(items.length?'':'<p>No test records are stored.</p>')+'<footer><button type="button" data-buyer-test-page="'+Math.max(0,offset-50)+'" title="Previous test records" aria-label="Previous test records"'+(!offset?' disabled':'')+'>'+icon('chevron-left')+'</button><span>Page '+(Math.floor(offset/50)+1)+'</span><button type="button" data-buyer-test-page="'+(offset+50)+'" title="Next test records" aria-label="Next test records"'+(!result.has_more?' disabled':'')+'>'+icon('chevron-right')+'</button><button type="button" data-buyer-test-refresh>Refresh</button></footer>');
   return true;
  }catch(e){if(active(id,at))status(e.message);return false;}
 }
 async function openRecord(buyerId,marked){
  if(!actor())return;record=null;busy=false;
  const id=actor(),at=++ticket;shell(marked?'Mark as test record':'Unmark test record','<p>Loading current review...</p>');
  try{
   const result=await request(endpoint+'/'+encodeURIComponent(buyerId));if(!active(id,at))return;
   if(result.can_manage!==true){capability={can_manage:false,sign_in_available:currentCapability()?.sign_in_available===true};capabilityActor=id;paintCapability();signInStep();return;}
   record=result.record;
   if(!record||record.id!==buyerId)throw Error('Record unavailable. Refresh before reviewing it again.');
   const allowed=marked?record.can_mark===true:record.can_unmark===true;
   shell(marked?'Mark as test record':'Unmark test record','<h3 class="buyer-test-private">'+esc(record.name)+'</h3>'+history(record)+'<p>'+(marked?'This record will be retained outside buyer lists and matching.':'This removes only its reviewed test mark. Existing approval and matching requirements still apply.')+'</p>'+(!allowed?'<p>This action is unavailable for the current record or its other test markers.</p>':'')+'<footer><button type="button" data-buyer-test-save="'+(marked?'mark':'unmark')+'"'+(!allowed?' disabled':'')+'>'+(marked?'Mark as test record':'Unmark')+'</button><button type="button" data-buyer-test-close>Cancel</button></footer>');
  }catch(e){if(active(id,at))status(e.message);}
 }
 async function save(marked){
  if(!actor()||busy||!record||!Number.isSafeInteger(record.revision))return;
  const id=actor(),at=ticket,current=record;busy=true;
  document.querySelectorAll('[data-buyer-test-save]').forEach(el=>el.disabled=true);status('Saving review...');
  try{
   const result=await request(endpoint+'/'+encodeURIComponent(current.id),{method:'POST',headers:{'Content-Type':'application/json','X-WOS-Buyer-Test-Action':'1'},body:JSON.stringify({test:marked,expected_revision:current.revision})});
   if(!active(id,at))return;
   if(!result.ok||!result.record||result.record.id!==current.id||result.record.marked!==marked)throw Error('Review not confirmed. Refresh before another action.');
   root.APP.buyers=(root.APP.buyers||[]).filter(row=>row.id!==current.id);
   root.APP._withheldTestBuyers=null;
   root.dispatchEvent(new CustomEvent('wos:buyer-test-record-changed',{detail:{id:current.id,marked}}));
   const buyers=await request('/api/buyers');if(!active(id,at))return;
   if(!Array.isArray(buyers.buyers))throw Error('Review saved; buyer list could not be reloaded. Refresh the list.');
   root.APP.buyers=buyers.buyers;root.APP._withheldTestBuyers=Number.isSafeInteger(buyers.withheld_test_records)?buyers.withheld_test_records:null;
   if(['buyers','matching','buyers_found'].includes(root.APP.page)&&typeof root.render==='function')root.render();
   const loaded=await openList(offset);if(loaded)status(marked?'Test mark saved. The record is retained.':'Test mark removed. Existing approval requirements still apply.');
  }catch(e){if(active(id,at)){record=null;status(e.message);}}
  finally{if(ticket===at)busy=false;}
 }
 root.wosBuyerTestRecords={cardAction,toolbar,openList};
 if(typeof module==='object'&&module.exports)module.exports={cardAction,toolbar};
 if(typeof document==='undefined')return;
 const priorClose=root.closeModal;
 root.closeModal=function(){
  const panel=document.querySelector('[data-buyer-test-panel]'),result=priorClose.apply(this,arguments),overlay=document.getElementById('modal-overlay');
  if(panel&&overlay?.style.display==='none'){
   invalidate();panel.remove();const target=focus&&focus.isConnected?focus:document.querySelector('[data-buyer-test-list]');focus=null;if(actor()&&target)target.focus();
  }
  return result;
 };
 document.addEventListener('click',event=>{
  const mark=event.target.closest('[data-buyer-test-mark]'),list=event.target.closest('[data-buyer-test-list]'),unmark=event.target.closest('[data-buyer-test-unmark]'),page=event.target.closest('[data-buyer-test-page]'),saveButton=event.target.closest('[data-buyer-test-save]');
  if(event.target.id==='modal-overlay'&&document.querySelector('[data-buyer-test-panel]'))return clear();
  if(event.target.closest('[data-buyer-test-signin]')){
   event.preventDefault();if(actor()&&currentCapability()?.sign_in_available===true&&typeof root.showDashboardLogin==='function'){clear();resetCapability();root.showDashboardLogin('Sign in to manage test records.');}return;
  }
  if(mark||list){focus=mark||list;event.preventDefault();if(mark)openRecord(mark.dataset.buyerTestMark,true);else if(currentCapability()?.can_manage===false)signInStep();else openList(0);}
  else if(unmark)openRecord(unmark.dataset.buyerTestUnmark,false);
  else if(page)openList(Number(page.dataset.buyerTestPage));
  else if(saveButton)save(saveButton.dataset.buyerTestSave==='mark');
  else if(event.target.closest('[data-buyer-test-refresh]'))openList(offset);
  else if(event.target.closest('[data-buyer-test-close]'))clear();
 });
 document.addEventListener('keydown',event=>{if(event.key==='Escape'&&document.querySelector('[data-buyer-test-panel]'))clear();});
 function resetCapability(){capabilityTicket++;capabilityRead?.abort();capabilityRead=null;capability=null;capabilityActor='';paintCapability();}
 root.addEventListener?.('wos:session-ended',()=>{clear();resetCapability();});
})(typeof window==='object'?window:globalThis);
