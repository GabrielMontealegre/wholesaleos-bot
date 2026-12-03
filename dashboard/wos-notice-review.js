'use strict';
(function(root){
 const app=()=>root.APP||{};
 const own=(row,key)=>{const d=row&&typeof row==='object'&&Object.getOwnPropertyDescriptor(row,key);return d&&Object.hasOwn(d,'value')?d.value:undefined;};
 const esc=value=>String(value==null?'':value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const icon=name=>'<img src="/dashboard/workspace/vendor/lucide-1.60.0/'+name+'.svg" width="20" height="20" alt="" aria-hidden="true"'+(name==='x'?'':' style="filter:invert(.5)"')+'>';
 const reasons={distress_in_market:[0,'Source-backed distress in an active buyer market.'],distress_outside_market:[1,'Source-backed distress; no active buyer market matches this location.'],distress_market_unknown:[1,'An active buyer market has not been recorded.'],market_location_unconfirmed:[1,'Buyer-market location needs review.'],no_distress:[3,'No property-specific distress evidence recorded. Retained for research.'],distress_unconfirmed:[3,'Distress evidence needs source review.'],property_unconfirmed:[2,'Source-backed distress; verify the property address before acquisition review.'],property_blocked:[4,'Property review is blocked. The record is retained.']};
 const fields=['id','address','property_address','normalized_address','city','state','county','zip','zip_code','metro','source_kind','source_family','distress_source_kind','source_id','source_adapter_id','source_record_url','source_document_url','source_url','source_proof_url','source_proof_text','source_text','source_excerpt','source_page_text','property_address_evidence_text','source_reference','source_row_reference','source_record_id','document_number','pdf_page_reference','captured_at','source_captured_at','retrieved_at','source_structured_address_verified','property_address_origin','source_address_conflict','source_address_conflict_warning','test','synthetic_test_data','fixture','owner_clue','owner_name_if_visible','owner_type','seller_type','status','archived','do_not_contact','do_not_call','contact_workflow_outcome','contact_workflow_status','sale_outcome','duplicate','is_duplicate','duplicate_of','duplicate_of_lead_id','sale_date_raw','sale_date_raw_text','sale_date','sale_date_origin','auction_date','trustee_sale_date','foreclosure_sale_date','date_of_sale','event_date','event_date_origin','sale_date_or_event_date','sale_date_or_event_date_origin','source_no_longer_listed','source_listing_status','index_sale_date_text','property.full_address','property.source_url','property.canonical_source_url','source_details.source_type','owner_record.owner_name','owner_record.owner_type','owner_record.owner_role','source_normalized.raw_payload.sale_date','source_normalized.raw_payload.sale_date_origin','source_normalized.raw_payload.sale_date_raw'];
 let fresh=new WeakMap(),meta=null,message='',focus=null;
 fields.push('duplicate_record','source_normalized.raw_payload.source_url');
 for(const field of ['sale_date','auction_date','date_of_sale','trustee_sale_date','foreclosure_sale_date','sale_date_or_event_date','event_date','sale_date_raw','sale_date_raw_text'])for(const prefix of ['','source_normalized.raw_payload.']){fields.push(prefix+field,prefix+field+'_origin');}
 function actor(){return typeof root.noticeReviewActorKey==='function'?root.noticeReviewActorKey():'';}
 function basis(row){
  const values=[];
  for(const field of fields){let current=row;for(const key of field.split('.')){if(current==null){current=undefined;break;}const d=typeof current==='object'&&Object.getOwnPropertyDescriptor(current,key);if(d&&!Object.hasOwn(d,'value'))return null;current=d?d.value:undefined;}
   if(current!=null&&!['string','boolean','number'].includes(typeof current))return null;values.push(current);
  }return values;
 }
 function clear(error=''){fresh=new WeakMap();meta=null;message=error;}
 function adopt(response){
  if(!response||response.actor!==actor()||response.rows!==app().leads||response.version!==1||response.mode!==(app()._workableNoticeOnly===true)){clear();return;}
  clear();meta={...response,loaded:response.rows.length};
  for(const row of response.rows){const priority=own(row,'acquisition_order'),key=own(priority,'reason'),rule=typeof key==='string'&&Object.hasOwn(reasons,key)?reasons[key]:null,snapshot=basis(row);
   if(!rule||!snapshot||own(priority,'version')!==1||own(priority,'rank')!==rule[0]||own(priority,'source_kind')!=='derived_workflow'||own(priority,'not_lead_evidence')!==true||own(priority,'not_contact_permission')!==true)continue;
   const review=own(row,'notice_review'),eligible=response.available===true&&own(review,'version')===1&&own(review,'source_kind')==='derived_workflow'&&own(review,'not_contact_permission')===true&&own(review,'eligible')===true&&rule[0]===0&&['review','status_check'].includes(own(review,'mode'));
   fresh.set(row,{snapshot,rank:rule[0],reason:rule[1],eligible,mode:eligible?own(review,'mode'):'blocked',caution:eligible&&typeof own(review,'caution')==='string'?own(review,'caution'):'',sale_date:eligible?own(review,'sale_date'):null});
  }
 }
 function read(row,property){
  if(!meta||meta.actor!==actor()||meta.rows!==app().leads||meta.loaded!==app().leads.length||meta.mode!==(app()._workableNoticeOnly===true))return null;
  const state=fresh.get(row),current=basis(row);if(!state||!current||current.some((v,i)=>v!==state.snapshot[i]))return null;
  const q=property||(typeof root.leadQueuePropertyQuality==='function'?root.leadQueuePropertyQuality(row):null);
  if(q&&q.status==='blocked'||state.rank<=1&&q&&q.status!=='verified')return null;
  return state;
 }
 function compare(a,b,ap,bp){const x=read(a,ap),y=read(b,bp);if(!x&&!y)return 0;return Number(!!y?.eligible)-Number(!!x?.eligible)||(x?x.rank:3)-(y?y.rank:3);}
 function reason(row){const state=read(row);return state?'<div data-acquisition-reason style="font-size:11px;font-weight:400;line-height:1.4;white-space:normal;overflow-wrap:anywhere;max-width:260px;margin-top:4px;color:var(--muted,#64748b)">'+esc(state.reason)+'</div>':'';}
 function available(){return !!(meta&&meta.actor===actor()&&meta.available===true&&app().isAdmin===true);}
 function count(value){return Number.isSafeInteger(value)&&value>=0?String(value):'Not measured';}
 function controls(){
  const active=app()._workableNoticeOnly===true,m=meta&&meta.actor===actor()?meta:null,c=m&&m.counts,n=m&&m.reviewCounts;
  return '<section data-notice-review-bar style="padding:12px 0;border-bottom:1px solid var(--line,#d1d5db);margin-bottom:12px;min-width:0"><style>[data-notice-review-bar] button,[data-q2-cards] button,[data-q2-cards] a{min-height:44px;display:inline-flex;align-items:center;justify-content:center;gap:6px;max-width:100%;white-space:normal;font:inherit;font-size:13px;padding:8px 12px;border:1px solid var(--line,#64748b);border-radius:6px;background:transparent;color:inherit;cursor:pointer}[data-notice-review-bar] img,[data-q2-cards] img{filter:brightness(.65)}[data-q2-cards]{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:12px}[data-q2-cards] article{min-width:0;padding:14px;border:1px solid var(--line,#64748b);border-radius:8px;overflow-wrap:anywhere}[data-q2-cards] h3{font-size:16px;margin:0 0 8px}[data-q2-cards] p{font-size:13px;line-height:1.5;margin:6px 0}[data-q2-cards] footer{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}</style><div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">'+
   (app().isAdmin===true||active?'<label style="min-height:44px;display:inline-flex;align-items:center;gap:8px;font-size:13px"><input type="checkbox" data-q2-workable'+(active?' checked':'')+((app()._leadsLoading||!available())&&!active?' disabled':'')+' style="width:18px;height:18px">Workable notices</label>':'')+
   '<button type="button" data-q2-refresh title="Refresh notices" aria-label="Refresh notices"'+(app()._leadsLoading?' disabled':'')+'>'+icon('refresh-cw')+'</button></div><p data-q2-counts style="font-size:12px;line-height:1.5;overflow-wrap:anywhere;margin:6px 0">All filtered records: '+count(c&&c.total)+'. Source-backed in buyer markets: '+count(c&&c.in_market)+'. Research records: '+count(c&&c.research)+'.'+(n?' Workable notices: '+count(n.workable)+'. Status checks: '+count(n.status_check)+'.':'')+'</p><p role="status" style="font-size:12px;margin:4px 0">'+esc(message||(app()._leadsLoading?'Loading current records...':!available()&&app().isAdmin===true?'Signed admin session required for the workable view.':''))+'</p></section>';
 }
 function safeUrl(row){const value=own(row,'source_record_url')||own(row,'source_document_url')||own(row,'source_url');try{const url=new URL(value);return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password?url.href:'';}catch(_){return '';}}
 function cards(rows){
  if(!available())return '<p role="status">'+esc(message||'A signed admin review is required. Return to all records or refresh after signing in.')+'</p>';
  const shown=rows.filter(row=>read(row)?.eligible);
  if(!shown.length)return '<p role="status">'+(app()._leadsLoading?'Loading workable notices...':'No workable notices match this view. All records remain retained.')+'</p>';
  return '<div data-q2-cards>'+shown.map(row=>{const state=read(row),owner=own(own(row,'owner_record'),'owner_name')||own(row,'owner_name_if_visible')||own(row,'owner_clue'),url=safeUrl(row),address=typeof root.leadQueueAddress==='function'?root.leadQueueAddress(row):own(row,'property_address')||own(row,'address'),reference=own(row,'source_reference')||own(row,'source_row_reference')||own(row,'document_number');
   const captured=own(row,'source_captured_at')||own(row,'captured_at')||own(row,'retrieved_at'),clock=root.wosCardClock;
   return '<article data-q2-notice="'+esc(own(row,'id'))+'"><h3 class="q2-private">'+esc(address)+'</h3><p>'+esc(state.mode==='status_check'?'Ownership/status check':'Source-backed notice')+'</p><p>Owner in source: <span class="q2-private">'+esc(owner)+'</span></p><p>'+esc(state.caution)+'</p><p>Source captured: '+esc(clock?clock.formatTime(captured,meta.now):'Unknown')+'</p><p>Sale date: '+esc(clock&&state.sale_date?clock.formatDate(state.sale_date):'Not confirmed')+'</p><p>Source reference: '+esc(reference||'Not recorded')+'</p><footer><button type="button" data-q2-open="'+esc(own(row,'id'))+'" title="Open the retained lead record">'+icon('chevron-right')+'Open record</button>'+(url?'<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer" title="Review the recorded source">'+icon('arrow-up-right')+'Source</a>':'')+'</footer></article>';
  }).join('')+'</div>';
 }
 function removePrivateView(){
  if(document.querySelector('[data-q2-record]'))root.closeModal();
  document.querySelectorAll('[data-q2-cards]').forEach(node=>node.remove());
  document.querySelectorAll('[data-notice-review-bar]').forEach(node=>{node.outerHTML=controls();});
 }
 function fail(code){clear(code==='HTTP 401'||code==='HTTP 403'?'A signed admin session is required.':code==='HTTP 429'?'Too many requests. Refresh later.':'The lead list was not confirmed. Refresh before another review.');if(typeof document!=='undefined')removePrivateView();}
 function openRecord(row){
  const state=read(row);if(!state?.eligible||!available())return;
  const owner=own(own(row,'owner_record'),'owner_name')||own(row,'owner_name_if_visible')||own(row,'owner_clue'),url=safeUrl(row);
  focus=document.activeElement;
  root.showModal('<section data-q2-record style="min-width:0;overflow-wrap:anywhere"><button type="button" data-q2-close data-panel-dismiss="true" aria-label="Close source record" title="Close source record" style="float:right;width:44px;height:44px">'+icon('x')+'</button><h2 style="font-size:18px;margin:8px 50px 12px 0">Loaded source record</h2><p class="q2-private">'+esc(root.leadQueueAddress(row))+'</p><p>Owner in source: <span class="q2-private">'+esc(owner)+'</span></p><p>'+esc(state.caution)+'</p><h3 style="font-size:14px">Recorded source excerpt</h3><blockquote class="q2-private" style="white-space:pre-wrap;margin:8px 0">'+esc(own(row,'source_proof_text')||own(row,'source_text')||'Not recorded')+'</blockquote>'+(url?'<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer" style="display:inline-flex;align-items:center;min-height:44px">Review source</a>':'')+'</section>');
  const panel=document.querySelector('[data-q2-record]');if(panel){panel.tabIndex=-1;panel.focus({preventScroll:true});}
 }
 root.wosNoticeReview={adopt,read,compare,reason,controls,cards,clear,fail};
 if(typeof document==='undefined')return;
 const close=root.closeModal;
 root.closeModal=function(){const panel=document.querySelector('[data-q2-record]'),result=close.apply(this,arguments);if(panel&&document.getElementById('modal-overlay')?.style.display==='none'){panel.remove();if(app().unlocked&&focus?.isConnected)focus.focus({preventScroll:true});focus=null;}return result;};
 document.addEventListener('change',event=>{if(!event.target.matches('[data-q2-workable]'))return;const checked=event.target.checked;if(checked&&!available()){event.target.checked=false;return;}app()._workableNoticeOnly=checked;root.loadLeadsFromAPI({offset:0,resetPage:true});if(typeof root.render==='function')root.render();});
 document.addEventListener('click',event=>{const refresh=event.target.closest('[data-q2-refresh]'),open=event.target.closest('[data-q2-open]');if(event.target.closest('[data-q2-close]')){root.closeModal();return;}if(refresh){event.preventDefault();root.loadLeadsFromAPI({offset:0,resetPage:true});if(typeof root.render==='function')root.render();}else if(open&&!app()._leadsLoading){event.preventDefault();const row=(app().leads||[]).find(r=>own(r,'id')===open.dataset.q2Open);if(row)openRecord(row);}});
 const navigate=root.navigate;if(typeof navigate==='function')root.navigate=function(page){if(page!=='leads'){if(app()._noticeReadAbort)app()._noticeReadAbort.abort();app()._workableNoticeOnly=false;clear();app()._noticeReviewResponse=null;}return navigate.apply(this,arguments);};
 root.addEventListener('wos:session-ended',()=>{if(app()._noticeReadAbort)app()._noticeReadAbort.abort();clear();app()._workableNoticeOnly=false;app()._noticeReviewResponse=null;removePrivateView();});
 if(app()._noticeReviewResponse)adopt(app()._noticeReviewResponse);
})(typeof window==='object'?window:globalThis);
