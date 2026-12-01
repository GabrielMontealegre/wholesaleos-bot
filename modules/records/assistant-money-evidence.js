'use strict';
const records = require('./record-activity');
const FIELDS = ['asking','our_last_offer','buyer_number','closing_costs'];
const CHECKS = ['seller_signature','assignable','closing_date','title_company','owner_record_matches'];
const LABEL = 'Estimated profit - reported, not verified';
const own = (value,key) => value && Object.getOwnPropertyDescriptor(value,key)?.value;
function plain(value) {
  let count=0;
  function visit(v,depth) {
    if(++count>100000||depth>30)throw Error('assistant_money_input_invalid');
    if(v===null||['string','number','boolean'].includes(typeof v))return;
    if(!v||typeof v!=='object'||![Object.prototype,Array.prototype,null].includes(Object.getPrototypeOf(v)))throw Error('assistant_money_input_invalid');
    for(const key of Reflect.ownKeys(v)){const d=Object.getOwnPropertyDescriptor(v,key);if(typeof key!=='string'||!Object.hasOwn(d,'value'))throw Error('assistant_money_input_invalid');visit(d.value,depth+1);}
  }
  visit(value,0);
}
function time(value) {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value))return null;
  const n=Date.parse(value);return Number.isFinite(n)&&new Date(n).toISOString().slice(0,19)===value.slice(0,19)?n:null;
}
function url(value) { try{const u=new URL(value);return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password?u.href:null;}catch(_){return null;} }
function value(status='missing',amount=null,currency=null,source=null,origin=null,reviewed=null) {
  return {status,amount_cents:amount,currency,source_kind:source?.source_kind||null,source_ref:source?.source_ref||null,captured_at:source?.captured_at||null,reviewed_at:reviewed,origin};
}
function cents(amount,zeroAllowed=false) {
  if(typeof amount!=='number'||!Number.isFinite(amount)||amount<0||!/^\d+(?:\.\d{1,2})?$/.test(String(amount)))return {status:'invalid',amount:null};
  const parts=String(amount).split('.'),n=Number(parts[0])*100+Number((parts[1]||'').padEnd(2,'0'));
  if(!Number.isSafeInteger(n))return {status:'invalid',amount:null};
  return {status:n===0&&!zeroAllowed?'missing':null,amount:n};
}
function evidence(entry,origin,index) {
  const link=url(entry?.source_url),captured=time(entry?.captured_at);
  if(!link||captured===null||typeof entry.evidence_text!=='string'||!entry.evidence_text.trim()||entry.source_kind!=='operator_submitted_source')return null;
  return {source_kind:entry.source_kind,source_ref:link,captured_at:entry.captured_at,origin:origin+':'+index};
}
function project({row,binding,canonical,matchProfit,actor,now}={}) {
  const hidden=()=>({visible:false,contract_price:null,buyer_commitment_price:null,cost_basis:null,estimated_profit:null,reported:null,missing_reasons:['not_visible']});
  // Do not inspect private row/canonical inputs when the injected capability is absent.
  if(own(actor,'canReadMoney')!==true||typeof own(actor,'id')!=='string'||!actor.id||own(binding,'operator_id')!==actor.id)return hidden();
  plain(actor);plain(binding);plain(row);
  const clock=time(now);if(clock===null)throw Error('assistant_money_clock_invalid');
  const result={visible:true,contract_price:null,buyer_commitment_price:null,cost_basis:null,estimated_profit:null,reported:{},missing_reasons:[]};
  const receiptShape=typeof binding.receipt_id==='string'&&/^[a-f0-9]{64}$/.test(binding.receipt_id)&&binding.row_key===row.canonical_ref&&time(binding.exported_at)!==null;
  const receipt=receiptShape&&time(binding.exported_at)<=clock;
  for(const field of FIELDS){
    const origin='assistant_snapshot.properties.money.'+field,amount=row.property?.money?.[field];
    const source=receiptShape?{source_kind:'assistant_snapshot_import',source_ref:'receipt:'+binding.receipt_id+'/row:'+binding.row_key,captured_at:binding.exported_at}:null;
    if(!source||amount==null){result.reported[field]=value();continue;}
    const parsed=cents(amount,field==='closing_costs'),status=time(binding.exported_at)>clock?'invalid':parsed.status||'reported';result.reported[field]=value(status,status==='reported'?parsed.amount:null,'USD',source,origin);
  }
  const link=row.property?.record_binding,bound=receipt&&own(binding,'current')===true&&own(binding,'unique')===true&&link&&link.record_ref===binding.record_ref&&time(link.bound_at)!==null&&time(link.bound_at)<=time(binding.exported_at);
  if(!bound){result.missing_reasons.push('binding_required');return result;}
  if(!canonical){result.missing_reasons.push('binding_required');return result;}
  plain(canonical);
  if(canonical.visible===false)return hidden();
  const record=canonical.record;
  if(!record||canonical.kind!==binding.kind||record.id!==binding.record_id||records.reference(record)!==binding.record_ref||record.deleted!=null&&record.deleted!==false||record.deleted_at||record.duplicate!=null&&record.duplicate!==false||record.is_duplicate!=null&&record.is_duplicate!==false||record.duplicate_of){result.missing_reasons.push('binding_required');return result;}
  result.contract_price=value();result.buyer_commitment_price=value();result.cost_basis=value();
  result.estimated_profit={...value(),label:LABEL,flags:null};
  result.missing_reasons.push('no_verified_buyer_commitment_source','costs_reviewed_components_missing');
  // Existing pipeline-money accepts one reported total or configured estimate, not a
  // reviewed component ledger. Neither can establish a complete verified cost basis.
  if(canonical.kind!=='deal'||record.status!=='contract_verified'||record.approval!=='approved')result.missing_reasons.push('contract_review_required');
  else {
    const history=Array.isArray(record.history)?record.history:[];
    const reviews=history.filter(h=>h&&h.action==='status'&&h.to==='contract_verified'&&time(h.at)!==null&&time(h.at)<=clock&&url(h.evidence_url)&&typeof h.operator_id==='string'&&h.operator_id&&h.checks&&Object.keys(h.checks).length===CHECKS.length&&CHECKS.every(k=>h.checks[k]===true));
    const review=reviews.sort((a,b)=>time(b.at)-time(a.at))[0];
    const candidates=history.flatMap((h,i)=>h?.action==='facts_updated'&&Array.isArray(h.changes)?h.changes.filter(c=>c?.field==='contract_price').map(c=>({entry:h,amount:c.new_value,source:evidence(h,'reviewed_deals.history.changes.contract_price',i)})):[]).filter(c=>c.source);
    const latest=Math.max(-Infinity,...candidates.map(c=>time(c.source.captured_at)));
    const current=candidates.filter(c=>time(c.source.captured_at)===latest);
    if(!current.length)result.missing_reasons.push('contract_price_source_missing');
    else if(latest>clock){result.contract_price=value('invalid');result.missing_reasons.push('contract_price_future_capture');}
    else if(!review||current.some(c=>time(c.entry.at)===null||time(c.entry.at)>time(review.at)||time(c.source.captured_at)>time(review.at)))result.missing_reasons.push('contract_price_review_required');
    else if(new Set(current.map(c=>JSON.stringify(c.amount))).size>1){result.contract_price=value('conflict');result.missing_reasons.push('contract_price_conflict');}
    else {
      const c=current[0],currency=record.currency===undefined?'USD':record.currency,parsed=cents(c.amount);
      const status=currency!=='USD'?'invalid':parsed.status||'verified';
      result.contract_price=value(status,status==='verified'?parsed.amount:null,currency==='USD'?'USD':null,c.source,c.source.origin,review.at);
      if(status!=='verified')result.missing_reasons.push('contract_price_'+status);
    }
  }
  if(matchProfit!==undefined&&matchProfit!==null){
    plain(matchProfit);
    const inputs=Array.isArray(matchProfit)?matchProfit:[matchProfit];
    const matches=inputs.filter(m=>canonical.kind==='deal'&&m?.deal_id===record.id&&m.record_ref===binding.record_ref&&typeof m.buyer_id==='string'&&m.buyer_id&&/^BUY-\d{4}$/.test(m.buyer_ref));
    if(matches.length>1){result.estimated_profit={...value('conflict'),label:LABEL,flags:null};result.missing_reasons.push('estimated_profit_multiple_reports');}
    else if(matches.length===1){
      const p=matches[0].profit,provenance=p?.field_provenance;
      const sources=['contract_price','buyer_price'].map(k=>provenance?.[k]);
      const sourced=sources.every(s=>s&&s.source_kind==='imported_report'&&url(s.source_url)&&typeof s.evidence_text==='string'&&s.evidence_text.trim()&&time(s.captured_at)!==null);
      if(p?.reported_only===true&&p.buyer_confirmed===false&&p.proof_of_funds==='Not established'&&p.source_kind==='derived_workflow'&&/^[a-f0-9]{64}$/.test(p.report_id)&&sourced&&p.our_net){
        const low=cents(p.our_net.low,true),high=cents(p.our_net.high,true),currency=p.currency===undefined?'USD':p.currency;
        const invalid=currency!=='USD'||low.status||high.status||high.amount<low.amount||sources.some(s=>time(s.captured_at)>clock);
        const source={source_kind:'derived_workflow',source_ref:'pipeline_report:'+p.report_id,captured_at:sources.slice().sort((a,b)=>time(b.captured_at)-time(a.captured_at))[0].captured_at};
        result.estimated_profit={...value(invalid?'invalid':'reported',invalid?null:{low:low.amount,high:high.amount},currency==='USD'?'USD':null,source,'match_profit.our_net'),label:LABEL,
          flags:{reported_only:true,buyer_confirmed:false,proof_of_funds:p.proof_of_funds,costs_basis:p.costs_basis||null,estimate_label:p.estimate_label||null,missing:Array.isArray(p.missing)?p.missing.slice():[]}};
      }
    }
  }
  if(result.estimated_profit.status==='missing')result.missing_reasons.push('estimated_profit_source_missing');
  return result;
}
module.exports={project};
