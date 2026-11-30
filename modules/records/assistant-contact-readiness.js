'use strict';
const records=require('./record-activity');
const {buildLeadContactBrief}=require('../research/lead-contact-brief');
const COLLECTIONS=[['lead','leads'],['deal','reviewed_deals'],['buyer','buyers'],['match','record_matches']];
const own=(v,k)=>v&&Object.getOwnPropertyDescriptor(v,k)?.value;
function plain(value){let n=0;function check(v,d){if(++n>300000||d>35)throw Error('assistant_readiness_data_invalid');if(v===null||['string','number','boolean'].includes(typeof v))return;if(!v||typeof v!=='object'||![Object.prototype,Array.prototype,null].includes(Object.getPrototypeOf(v)))throw Error('assistant_readiness_data_invalid');for(const k of Reflect.ownKeys(v)){const p=Object.getOwnPropertyDescriptor(v,k);if(typeof k!=='string'||!Object.hasOwn(p,'value'))throw Error('assistant_readiness_data_invalid');check(p.value,d+1);}}check(value,0);}
function valueKey(route,value){return route==='phone'?String(value||'').replace(/\D/g,'').replace(/^1(?=\d{10}$)/,''):String(value||'').trim().toLowerCase();}
function base(state='reported_only',reason=null){return {source_kind:'derived_assistant_contact_readiness',state,binding_state:'reported_only',reason,best_route:null,record:null,cautions:[],contact_commands_allowed:false};}
function projectContactReadiness(rows,store,options){
 plain(rows);plain(options);
 // The capability is injected only by the signed route, never by snapshot data.
 if(own(options,'canReadRecords')!==true||typeof own(options,'operatorId')!=='string'||!options.operatorId)return rows.map(()=>base());
 const tables=Object.fromEntries(COLLECTIONS.map(([,key])=>[key,own(store,key)||[]]));plain(tables);
 const all=COLLECTIONS.flatMap(([kind,key])=>tables[key].map(record=>({kind,record}))).filter(({record})=>record&&typeof record==='object'&&record.id!=null&&record.id!==''&&(record.deleted==null||record.deleted===false)&&!record.deleted_at);
 const refs=new Map(),ids=new Map();
 for(const target of all){const ref=records.reference(target.record),key=JSON.stringify([target.kind,target.record.id]);refs.set(ref,[...(refs.get(ref)||[]),target]);ids.set(key,(ids.get(key)||0)+1);}
 const clock=Date.parse(options.now);if(!Number.isFinite(clock))throw Error('assistant_readiness_clock_invalid');
 return rows.map(row=>{
  const p=row.property,b=p.record_binding;if(!b)return base();
  if(Date.parse(b.bound_at)>Date.parse(options.exported_at)||Date.parse(b.bound_at)>clock+300000){const r=base('binding_refused','future_time');r.binding_state='refused';return r;}
  let validRef=false;try{validRef=records.ref(b.record_ref)===b.record_ref;}catch(_){/* Unrecognized references remain unlinked. */}
  const found=validRef?refs.get(b.record_ref)||[]:[];
  if(!found.length){const r=base('unlinked','record_not_found');r.binding_state='unlinked';return r;}
  const target=found[0],r=target.record;
  const duplicate=found.length!==1||r.duplicate!=null&&r.duplicate!==false||r.is_duplicate!=null&&r.is_duplicate!==false||!!r.duplicate_of||ids.get(JSON.stringify([target.kind,r.id]))!==1;
  if(duplicate){const result=base('unlinked','ambiguous_record');result.binding_state='unlinked';return result;}
  const result=base('not_reachable');result.binding_state='bound';result.record={kind:target.kind,record_ref:b.record_ref};
  if(!['lead','deal'].includes(target.kind)){result.reason='property_record_required';return result;}
  // Snapshot restrictions remove matching routes from an independent copy only.
  const blocked=p.contacts.filter(c=>c.dnc==='yes');
  const current={...r,free_contact_routes:(r.free_contact_routes||[]).filter(route=>!blocked.some(c=>{
    const kind=/phone/i.test(route.route_kind||'')?'phone':/email/i.test(route.route_kind||'')?'email':null;
    return kind===c.route&&(c.value===null||valueKey(c.route,c.value)===valueKey(kind,route.value));
  }))};
  const brief=buildLeadContactBrief(current);
  if(row.refusal||brief.readiness.refused){result.reason='owner_refused';return result;}
  if(!brief.readiness.ready){result.reason=brief.readiness.reason;return result;}
  result.state='ready_to_reach_out';result.reason=null;
  const date=brief.context.sale_date;
  if(row.deadline_resolution?.past_due||date?.iso&&date.iso<row.deadline_resolution?.today)result.cautions.push('confirm_ownership_first');
  else if(!date)result.cautions.push('sale_date_unknown');
  const best=brief.readiness.best_route;
  if(best)result.best_route={kind:best.kind,value:best.kind==='phone'?brief.phone.number:best.value,source_kind:best.source_kind,source_url:best.source_url,evidence_text:best.evidence_text,captured_at:best.captured_at||best.source_captured_at||null};
  if(blocked.length)result.cautions.push('reported_route_restricted');
  if(!result.best_route)result.cautions.push('sourced_route_needed');
  return result;
 });
}
module.exports={projectContactReadiness};
