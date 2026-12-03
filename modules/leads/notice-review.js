'use strict';
const acquisition=require('./acquisition-order');
const contact=require('../research/lead-contact-brief');
const dates=require('../research/normalize-source-date');
const resolver=require('../research/resolve-source-sale-date');
const origins=require('../research/sale-date-origin');
const noticeFields=require('../research/notice-field-evidence');
const REASONS=Object.freeze({workable:'Source-backed notice with a known owner in an active buyer market.',status_check:'Confirm current ownership and source status first.',
 source_review:'Source or buyer-market evidence needs review.',identity:'The record identity is missing or duplicated.',duplicate:'Duplicate status needs review.',workflow_review:'Workflow status needs review.',
 inactive:'The workflow is closed or archived.',owner_review:'The owner identity or role needs review.',property_unverified:'Property source proof needs review.',
 owner_refused:'The owner asked not to be contacted.',institutional_owner:'The source identifies an institutional owner.',ownership_changed:'The recorded ownership has changed.',
 restrictions_unverified:'Contact restrictions need review.'});
function own(row,key){const d=row&&typeof row==='object'&&Object.getOwnPropertyDescriptor(row,key);return d&&Object.hasOwn(d,'value')?d.value:undefined;}
function text(value){return typeof value==='string'?value.trim().replace(/\s+/g,' '):'';}
function id(row){const value=own(row,'id');return typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)?value:'';}
function rawTiming(row,today){
 const proof=['source_proof_text','source_text','source_excerpt','source_page_text'].map(key=>text(own(row,key))).find(Boolean)||'';
 const sourceId=text(own(row,'source_adapter_id'))||text(own(row,'source_id'));
 const sourceUrl=text(own(row,'source_document_url'))||text(own(row,'source_url'));
 const rawPayload=own(own(row,'source_normalized'),'raw_payload');
 const choices=[];
 for(const raw of [rawPayload,row]){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))continue;
  const directRaw=text(own(raw,'sale_date_raw'))||text(own(raw,'sale_date_raw_text'));
  const origin=text(own(raw,'sale_date_origin'));
  if(directRaw&&proof.includes(directRaw)&&(!origin||origins.isSaleDateOrigin(origin,sourceId)||noticeFields.SALE_DATE_ORIGINS.has(origin))){choices.push({value:directRaw,field:'sale_date'});break;}
  for(const field of origins.SALE_DATE_ORIGINS){
   const value=text(own(raw,field)),origin=text(own(raw,field+'_origin'));
   if(value&&(!origin||origins.isSaleDateOrigin(origin,sourceId))&&proof.includes(value))choices.push({value,field});
  }
  for(const field of origins.GENERIC_DATE_FIELDS){
   const value=text(own(raw,field));if(value&&origins.isSaleDateOrigin(text(own(raw,field+'_origin')),sourceId)&&proof.includes(value))choices.push({value,field});
  }
  if(choices.length)break;
 }
 const labeled=noticeFields.labeledSaleDate(proof);if(labeled.date)choices.push({value:labeled.date,field:'sale_date'});
 const resolved=[];let uncertain=!!(text(own(rawPayload,'source_url'))&&text(own(rawPayload,'source_url'))!==sourceUrl);
 for(const item of choices){
  const normalized=dates.normalizeSourceDate(item.value);
  if(normalized.iso)resolved.push(normalized.iso);
  else if(normalized.reason==='ambiguous_numeric_order'){
   const result=resolver.resolveSourceSaleDate({raw_text:item.value,raw_field:item.field,source_adapter_id:sourceId,source_url:sourceUrl,document_text:proof,index_sale_date_text:text(own(row,'index_sale_date_text'))});
   if(result.status==='RESOLVED')resolved.push(result.resolved_iso);else uncertain=true;
  }else uncertain=true;
 }
 const unique=[...new Set(resolved)];
 const missing=own(row,'source_no_longer_listed')===true||/^(source_no_longer_listed|not_present_in_latest_monthly_list)$/i.test(text(own(row,'source_listing_status')));
 const iso=!uncertain&&unique.length===1?unique[0]:null;
 return {date_status:iso?'confirmed':'unconfirmed',sale_date:iso,status_check:missing||!!(iso&&iso<today),
  caution:missing?'Source no longer listed - confirm ownership and status first.':iso&&iso<today?'Sale date passed - confirm ownership first.':!iso?'Sale date not confirmed - ask on the call.':'Review the current notice before contacting the owner.'};
}
function project(rows,buyers,{now,today,allRows=rows,properties}){
 if(!dates.normalizeSourceDate(today).iso||!/^\d{4}-\d{2}-\d{2}$/.test(today))throw new TypeError('notice_review_day_invalid');
 if(!Array.isArray(allRows))throw new TypeError('notice_review_rows_invalid');
 const ordered=acquisition.project(rows,buyers,{now,properties}),ids=new Map();
 for(const row of allRows){const key=id(row);if(key)ids.set(key,(ids.get(key)||0)+1);}
 const byLead=new Map(),counts={total:rows.length,workable:0,status_check:0,blocked:0,reasons:{}};
 for(const row of rows){
  const priority=ordered.byLead.get(row);
  const state={version:1,eligible:false,mode:'blocked',reason:'source_review',reason_text:REASONS.source_review,
   source_kind:'derived_workflow',not_contact_permission:true,date_status:'unconfirmed',sale_date:null,caution:''};
  let reason='source_review';
  if(priority.rank===0){
   const key=id(row),duplicate=['duplicate','is_duplicate','duplicate_record'].some(field=>own(row,field)!=null&&own(row,field)!==false)||
    ['duplicate_of','duplicate_of_lead_id'].some(field=>own(row,field)!=null&&(typeof own(row,field)!=='string'||!!text(own(row,field))));
   const workflow=text(own(row,'status')).toLowerCase().replace(/[ -]+/g,'_');
   if(!key||ids.get(key)!==1)reason='identity';
   else if(duplicate)reason='duplicate';
   else if(own(row,'status')!=null&&typeof own(row,'status')!=='string')reason='workflow_review';
   else if(['closed','dead','archived','not_interested'].includes(workflow))reason='inactive';
   else{
    let brief;try{brief=contact.buildLeadContactBrief(row);}catch(_){brief=null;}
    const name=text(brief&&brief.owner&&brief.owner.name);
    if(!name||/^(unknown|not recorded|not available|n\/?a|column\s*\d+|unnamed)$/i.test(name)||/\bBANK\b|^(?:CITY OF|COUNTY OF|STATE OF|UNITED STATES|U\.?S\.? DEPARTMENT|HOUSING AUTHORITY)\b/i.test(name))reason='owner_review';
    else if(!brief.readiness.ready)reason=Object.hasOwn(REASONS,brief.readiness.reason)?brief.readiness.reason:'restrictions_unverified';
    else{
     const timing=rawTiming(row,today);Object.assign(state,timing,{eligible:true,mode:timing.status_check?'status_check':'review'});
     reason=timing.status_check?'status_check':'workable';
    }
   }
  }
  state.reason=reason;state.reason_text=REASONS[reason];byLead.set(row,state);
  counts.reasons[reason]=(counts.reasons[reason]||0)+1;
  if(state.eligible){counts.workable++;if(state.mode==='status_check')counts.status_check++;}else counts.blocked++;
 }
 const sorted=ordered.ordered.slice().sort((a,b)=>Number(byLead.get(b).eligible)-Number(byLead.get(a).eligible));
 return {ordered:sorted,byLead,counts,acquisition:ordered};
}
module.exports={project,REASONS};
