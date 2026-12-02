'use strict';
(function(root){
 const DEFAULT_BUYER='Gabriel Montealegre and/or assigns';
 const own=(value,key)=>value&&typeof value==='object'?Object.getOwnPropertyDescriptor(value,key)?.value:undefined;
 const text=(value,max=2000)=>typeof value==='string'&&value.length<=max?value.trim():'';
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function positive(value){return ['string','number'].includes(typeof value)&&/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(String(value))&&Number(value)>0&&Number(value)<=Number.MAX_SAFE_INTEGER;}
 function source(row){const value=own(row,'source_record_url')||own(row,'source_document_url')||own(row,'source_url');if(typeof value!=='string'||value.length>2000)return '';try{const u=new URL(value);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.href:'';}catch{return '';}}
 function idOf(row){const id=own(row,'id');return typeof id==='string'&&id.trim()&&id.length<=256||typeof id==='number'&&Number.isSafeInteger(id)&&id>0?id:null;}
 function eligible(row){
  const op=own(row,'operational_eligibility'),address=text(own(row,'address'));
  return !!(idOf(row)!==null&&
   own(op,'lane')==='working'&&own(op,'property_verified')===true&&own(op,'source_conflict')===false&&
   !['archived','test','synthetic_test_data','preview_only','not_a_saved_lead'].some(key=>own(row,key)===true)&&/^\d+\s+\S+/.test(address)&&!/[<>]/.test(address)&&source(row)&&positive(own(row,'offer'))&&
   !/mail|trustee|servicer|attorney|courthouse|sale_venue|registered_agent|mortgagee/i.test(text(own(row,'property_address_origin')))&&
   !/ai.generated|synthetic|template/i.test(text(own(row,'source_kind'))));
 }
 function candidates(rows){
  if(!Array.isArray(rows))return [];
  const counts=new Map();for(const row of rows){const id=idOf(row);if(id!==null)counts.set(String(id),(counts.get(String(id))||0)+1);}
  return rows.filter(row=>eligible(row)&&counts.get(String(own(row,'id')))===1);
 }
 function selected(rows,id){const found=candidates(rows).filter(row=>String(own(row,'id'))===id);if(found.length!==1)throw Error('Choose a current property with address proof and a recorded offer.');return found[0];}
 function validDate(value){
  if(value==='')return true;if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const [year,month,day]=value.split('-').map(Number),days=[31,year%4===0&&(year%100!==0||year%400===0)?29:28,31,30,31,30,31,31,30,31,30,31];
  return year>=1900&&month>=1&&month<=12&&day>=1&&day<=days[month-1];
 }
 function draft(rows,id,values){
  const row=selected(rows,id);
  if(Object.entries({buyer:100,emd:0,price:32,seller:500,titleCompany:500,closeDate:10,state:2,inspectDays:3}).some(([key,max])=>typeof own(values,key)!=='string'||own(values,key).length>max))throw Error('Check the supplied draft fields.');
  if(own(values,'buyer')!==DEFAULT_BUYER||own(values,'emd')!=='')throw Error('Keep the individual buyer and blank earnest-money terms for review.');
  if(!positive(own(values,'price')))throw Error('Enter a positive draft purchase price.');
  const closeDate=text(own(values,'closeDate'),10),state=text(own(values,'state'),2),inspectDays=text(own(values,'inspectDays'),3);
  if(!validDate(closeDate)||state&&!/^[A-Z]{2}$/.test(state)||inspectDays&&!/^[1-9]\d{0,2}$/.test(inspectDays))throw Error('Check the manually supplied date, state and inspection period.');
  const seller=text(own(values,'seller'),500),titleCompany=text(own(values,'titleCompany'),500);
  if([seller,titleCompany].some(value=>/[<>\x00-\x1f]/.test(value)))throw Error('Use plain text for the supplied parties.');
  return {source_kind:'operator_contract_draft_v1',leadId:own(row,'id'),address:own(row,'address'),buyer:DEFAULT_BUYER,seller,
   price:String(own(values,'price')),emd:'',inspectDays,closeDate,titleCompany,state,status:'Draft',unsigned:true,review_required:true,
   source_snapshot:{address:own(row,'address'),recorded_offer:String(own(row,'offer')),source_url:source(row),source_kind:text(own(row,'source_kind'),120),property_address_origin:text(own(row,'property_address_origin'))}};
 }
 function worksheet(record){
  return ['UNSIGNED WORKING DRAFT - FIELD REVIEW SHEET','No agreement signed. Human review required.',
   ...[['Property','address'],['Buyer','buyer'],['Seller (supplied)','seller'],['Draft purchase price','price'],['Earnest money','emd'],['Inspection days (supplied)','inspectDays'],['Closing date (supplied)','closeDate'],['Governing state (supplied)','state'],['Title company (supplied)','titleCompany']].map(([label,key])=>label+': '+text(own(record,key))),
   'Property source: '+text(own(own(record,'source_snapshot'),'source_url')),
   'Source capture date: not established in this worksheet.',
   'Deposit terms: buyer-funded at assignment or blank for review. No deposit assigned to the operator.'].join('\n');
 }
 const api={DEFAULT_BUYER,positive,eligible,candidates,selected,draft,worksheet};
 if(typeof module==='object'&&module.exports){module.exports=api;return;}
 root.wosContractDraft=api;
 const icon=name=>'<img src="/dashboard/workspace/vendor/lucide-1.60.0/'+name+'.svg" width="20" height="20" alt="" aria-hidden="true">';
 const actor=()=>root.APP?.unlocked&&root.APP?.currentUser?.role==='admin'&&root.APP.currentUser.id;
 let session=null;
 const closeModal=root.closeModal;
 root.closeModal=function(event){const panel=document.querySelector('[data-contract-editor],[data-contract-sheet]'),focus=session?.returnFocus,closing=!event||event.target===document.getElementById('modal-overlay');const result=closeModal.apply(this,arguments);if(panel&&closing){session=null;panel.remove();if(focus?.isConnected)focus.focus();}return result;};
 function clear(){const focus=session?.returnFocus,panel=document.querySelector('[data-contract-editor],[data-contract-sheet]');session=null;if(panel){root.closeModal();panel.remove();}if(focus?.isConnected)focus.focus();}
 const login=root.showDashboardLogin;if(login)root.showDashboardLogin=function(){clear();return login.apply(this,arguments);};
 const signout=root.signOutDashboard;if(signout)root.signOutDashboard=function(){clear();return signout.apply(this,arguments);};
 root.addEventListener('wos:session-ended',clear);root.addEventListener('pagehide',clear);
 function message(value){const el=document.querySelector('[data-contract-message]');if(el)el.textContent=value;}
 function invalidate(){if(session)session.preview=null;const save=document.querySelector('[data-contract-save]');if(save)save.disabled=true;const check=document.querySelector('[data-contract-reviewed]');if(check)check.checked=false;const preview=document.querySelector('[data-contract-preview]');if(preview)preview.replaceChildren();}
 function values(){const get=id=>document.getElementById(id)?.value||'';return {buyer:get('cf-buyer'),seller:get('cf-seller'),price:get('cf-price'),emd:get('cf-emd'),inspectDays:get('cf-inspect'),closeDate:get('cf-close'),titleCompany:get('cf-title'),state:get('cf-state')};}
 function current(){if(!session||session.actor!==actor()){clear();throw Error('Dashboard login required.');}return draft(root.APP.leads,document.getElementById('cf-lead')?.value||'',values());}
 root.renderContracts=function(){
  if(!actor())return '<section id="wos-contract-drafts"><h2>Contract drafts</h2><p>Admin login required.</p></section>';
  const rows=Array.isArray(root.APP.contracts)?root.APP.contracts:[];
  const visible=rows.map((row,index)=>({row,index})).filter(({row})=>own(row,'operator_id')===actor());
  return '<section id="wos-contract-drafts"><header><div><h2>Contract drafts</h2><p>Unsigned worksheets. Human review required.</p></div><button type="button" data-contract-new title="New unsigned worksheet">'+icon('folder')+'New draft</button></header><div class="contract-draft-list">'+
   (visible.length?visible.map(({row,index})=>'<article><div><h3 class="contract-private">'+esc(text(own(row,'address'))||'Stored draft')+'</h3><p>'+esc(text(own(row,'status'))||'Status not recorded')+'</p></div><button type="button" data-contract-view="'+index+'" title="Open stored worksheet">'+icon('arrow-up-right')+'Open worksheet</button></article>').join(''):'<p>No saved drafts.</p>')+(visible.length<rows.length?'<p>'+String(rows.length-visible.length)+' other stored records withheld. Ownership is not established here.</p>':'')+'</div></section>';
 };
 root.openFillContract=function(leadId){
  if(!actor())return;clear();
  let storage;try{storage=root.localStorage.getItem('montsan_contracts');}catch{return root.toast('Draft storage is unavailable. Nothing changed.','error');}
  session={actor:actor(),storage,history:JSON.stringify(root.APP.contracts),preview:null,returnFocus:document.activeElement};
  const rows=candidates(root.APP.leads);
  root.showModal('<section data-contract-editor aria-label="Unsigned contract draft"><header><div><h2>Unsigned contract draft</h2><p>Human review required</p></div><button type="button" data-contract-close data-panel-dismiss="true" aria-label="Close contract draft" title="Close contract draft">'+icon('x')+'</button></header><div class="contract-draft-body"><label class="contract-full">Property<select id="cf-lead"><option value="">Choose a property...</option>'+rows.map(row=>'<option value="'+esc(String(row.id))+'">'+esc(row.address)+' - Recorded offer $'+esc(Number(row.offer).toLocaleString('en-US'))+'</option>').join('')+'</select></label>'+
   (!rows.length?'<p class="contract-full">No properties have both address proof and a positive recorded offer.</p>':'')+
   '<label class="contract-full">Buyer<input id="cf-buyer" readonly value="'+esc(DEFAULT_BUYER)+'"></label><label>Seller (supplied)<input id="cf-seller" maxlength="500"></label><label>Draft purchase price<input id="cf-price" type="number" min="0.01" step="0.01"></label><label>Earnest money<input id="cf-emd" readonly value="" title="Buyer-funded at assignment or blank for review"></label><label>Inspection period (days)<input id="cf-inspect" type="number" min="1" max="999"></label><label>Closing date (supplied)<input id="cf-close" type="date"></label><label>Governing state (supplied)<input id="cf-state" maxlength="2"></label><label class="contract-full">Title company (supplied)<input id="cf-title" maxlength="500"></label><section class="contract-full contract-private" data-contract-preview></section><label class="contract-full contract-review"><input type="checkbox" data-contract-reviewed>I reviewed these draft fields.</label></div><footer><p role="status" data-contract-message></p><div><button type="button" data-contract-prepare>'+icon('list-checks')+'Review worksheet</button><button type="button" data-contract-save disabled>'+icon('check')+'Save unsigned draft</button></div></footer></section>');
  if(leadId!==null&&leadId!==undefined&&rows.some(row=>String(row.id)===String(leadId))){document.getElementById('cf-lead').value=String(leadId);fillSelected();}
 };
 function fillSelected(){
  invalidate();message('');document.querySelector('[data-contract-reviewed]').checked=false;
  for(const id of ['cf-price','cf-emd','cf-inspect','cf-close','cf-state','cf-seller','cf-title'])document.getElementById(id).value='';
  try{const row=selected(root.APP.leads,document.getElementById('cf-lead').value);document.getElementById('cf-price').value=String(row.offer);}catch{message('Choose a property with address proof and a recorded offer.');}
 }
 root.previewContract=function(){
  invalidate();try{const record=current();session.preview=JSON.stringify(record);document.querySelector('[data-contract-preview]').innerHTML='<h3>Draft worksheet</h3><pre>'+esc(worksheet(record))+'</pre><a href="'+esc(record.source_snapshot.source_url)+'" target="_blank" rel="noopener noreferrer" data-contract-source>Property source</a>';message('Unsigned draft ready for field review.');document.querySelector('[data-contract-save]').disabled=!document.querySelector('[data-contract-reviewed]').checked;}catch(error){message(error.message);}
 };
 root.generateContractFinal=async function(){
  try{
   if(typeof root.navigator.locks?.request!=='function')throw Error('Draft storage is unavailable. Nothing saved.');
   await root.navigator.locks.request('wos-contract-drafts-v1',{ifAvailable:true},lock=>{
   if(!lock)throw Error('Draft storage is busy. Review again before saving.');
   const record=current();if(!document.querySelector('[data-contract-reviewed]').checked||session.preview!==JSON.stringify(record))throw Error('Review the current worksheet before saving.');
   if(JSON.stringify(root.APP.contracts)!==session.history||root.localStorage.getItem('montsan_contracts')!==session.storage)throw Error('Saved drafts changed. Reopen this draft before saving.');
   const now=new Date(),item={...record,operator_id:session.actor,id:'C'+root.crypto.randomUUID(),date:now.toISOString(),created_at:now.toISOString()},next=[...(Array.isArray(root.APP.contracts)?root.APP.contracts:[]),item];
   root.save('contracts',next);if(root.localStorage.getItem('montsan_contracts')!==JSON.stringify(next))throw Error('Draft not saved. Existing drafts are unchanged.');
   root.APP.contracts=next;clear();root.navigate('contracts',null);root.toast('Unsigned draft saved. Nothing sent or signed.','success');
   });
  }catch(error){invalidate();message(error.message);}
 };
 root.openContractFill=()=>root.openFillContract(null);root.generateContract=id=>root.openFillContract(id);root.openContractHistory=()=>root.navigate('contracts',null);
 function showStored(index){
  if(!actor())return;clear();const row=root.APP.contracts?.[index];if(!row||own(row,'operator_id')!==actor())return;
  session={actor:actor(),storedIndex:index,returnFocus:document.activeElement};
  root.showModal('<section data-contract-sheet><header><h2>Stored worksheet</h2><button type="button" data-contract-close data-panel-dismiss="true" aria-label="Close stored worksheet" title="Close stored worksheet">'+icon('x')+'</button></header><div class="contract-draft-body contract-private"><pre>'+esc(worksheet(row))+'</pre></div><footer><p role="status" data-contract-message></p><button type="button" data-contract-copy title="Copy unsigned worksheet">'+icon('copy')+'Copy worksheet</button></footer></section>');
 }
 document.addEventListener('change',event=>{
  if(!event.target.closest('[data-contract-editor]'))return;
  if(session?.actor!==actor()){clear();return;}
  if(event.target.id==='cf-lead')return fillSelected();
  if(event.target.matches('[data-contract-reviewed]')){document.querySelector('[data-contract-save]').disabled=!(session.preview&&event.target.checked);return;}
  invalidate();
 });
 document.addEventListener('input',event=>{if(event.target.closest('[data-contract-editor]')&&!event.target.matches('[data-contract-reviewed]'))invalidate();});
 document.addEventListener('keydown',event=>{if(event.key==='Escape'&&document.querySelector('[data-contract-editor],[data-contract-sheet]'))clear();});
 document.addEventListener('click',async event=>{
  if(event.target.id==='modal-overlay'&&session)return clear();
  const el=event.target.closest('button');if(!el)return;
  if(el.matches('[data-contract-new]'))root.openFillContract(null);
  if(el.matches('[data-contract-view]'))showStored(Number(el.dataset.contractView));
  if(el.matches('[data-contract-close]'))clear();
  if(el.matches('[data-contract-prepare]'))root.previewContract();
  if(el.matches('[data-contract-save]'))root.generateContractFinal();
  if(el.matches('[data-contract-copy]')){
   const active=session;if(!active||active.actor!==actor())return clear();
   const record=root.APP.contracts?.[active.storedIndex];if(!record||own(record,'operator_id')!==active.actor)return clear();
   try{await root.navigator.clipboard.writeText(worksheet(record));if(session===active&&actor()===active.actor)message('Worksheet copied. Nothing sent or signed.');}catch{if(session===active)message('Copy unavailable. Nothing sent.');}
  }
 });
})(typeof window==='object'?window:globalThis);
