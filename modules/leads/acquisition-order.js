'use strict';
const quality=require('./property-quality');
const triage=require('./triage');
const fit=require('../buyers/buyer-fit');
const profiles=require('../sources/distress-list-profiles');
const source=require('../research/source-evidence-adapter');
const dates=require('../research/normalize-source-date');
const identity=require('../research/property-identity');
const REASONS=Object.freeze({
 distress_in_market:'Source-backed distress in an active buyer market.',
 distress_outside_market:'Source-backed distress; no active buyer market matches this location.',
 distress_market_unknown:'Source-backed distress; an active buyer market has not been recorded.',
 market_location_unconfirmed:'Source-backed distress; the buyer-market location needs review.',
 no_distress:'No property-specific distress evidence recorded. Retained for research.',
 distress_unconfirmed:'Distress evidence needs source review. The record is retained.',
 property_unconfirmed:'Source-backed distress; verify the property address before acquisition review.',
 property_blocked:'Property review is blocked. The record is retained.'
});
const KINDS=Object.freeze({foreclosure_notice:'foreclosure',trustee_sale:'foreclosure',trustee_sale_list:'foreclosure',foreclosure:'foreclosure',
 tax_sale:'tax_sale',tax_sale_notice:'tax_sale',tax_delinquent:'tax_delinquent',code_case:'code_case',code_violation:'code_case',lis_pendens:'lis_pendens',probate:'probate'});
const PATTERNS=Object.freeze({foreclosure:/\b(?:foreclosure|trustee'?s?\s+sale|substitute\s+trustee)\b/i,
 tax_sale:/\b(?:tax\s+(?:sale|foreclosure)|sale\s+for\s+(?:delinquent\s+)?taxes)\b/i,
 tax_delinquent:/\b(?:delinquent\s+tax(?:es)?|tax(?:es)?\s+(?:due|delinquent))\b/i,
 code_case:/\b(?:code\s+(?:case|violation)|property\s+maintenance\s+violation)\b/i,
 lis_pendens:/\blis\s+pendens\b/i,probate:/\b(?:probate|estate\s+case)\b/i});
function own(row,key){const d=row&&typeof row==='object'&&Object.getOwnPropertyDescriptor(row,key);return d&&Object.hasOwn(d,'value')?d.value:undefined;}
function text(value){return typeof value==='string'?value.trim().replace(/\s+/g,' '):'';}
function first(row,keys){for(const key of keys){const value=text(own(row,key));if(value)return value;}return '';}
// Stored JSON is data-only. Refuse hostile fixture objects before existing evidence readers run.
function dataOnly(value,seen=new Set(),depth=0){
 if(value==null)return true;
 if(typeof value!=='object')return ['string','boolean'].includes(typeof value)||typeof value==='number'&&Number.isFinite(value);
 if(depth>12||seen.has(value)||Object.getOwnPropertySymbols(value).length)return false;
 const proto=Object.getPrototypeOf(value);
 if(proto!==null&&proto!==(Array.isArray(value)?Array.prototype:Object.prototype))return false;
 seen.add(value);
 const descriptors=Object.getOwnPropertyDescriptors(value);
 for(const descriptor of Object.values(descriptors))if(!Object.hasOwn(descriptor,'value')||!dataOnly(descriptor.value,seen,depth+1))return false;
 seen.delete(value);return true;
}
function timestamp(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)||!dates.normalizeSourceDate(value.slice(0,10)).iso||!Number.isFinite(Date.parse(value)))return '';
 const normalized=new Date(value).toISOString();return normalized===value||normalized.replace('.000Z','Z')===value?normalized:'';
}
function marketData(buyer){
 if(!buyer||typeof buyer!=='object'||Array.isArray(buyer)||!dataOnly(buyer))return false;
 const find=own(buyer,'assistant_find'),box=own(find,'buy_box');
 if(find!=null&&(typeof find!=='object'||Array.isArray(find))||box!=null&&(typeof box!=='object'||Array.isArray(box)))return false;
 if(['name','source','notes','status','verified_by','verified_at','source_url'].some(key=>own(buyer,key)!=null&&typeof own(buyer,key)!=='string'))return false;
 if(['approval','classification','status'].some(key=>own(find,key)!=null&&typeof own(find,key)!=='string'))return false;
 const lists=[own(buyer,'states'),own(buyer,'cities'),own(find,'states'),own(find,'areas'),own(box,'areas'),own(box,'zips')];
 if(lists.some(value=>value!=null&&(!Array.isArray(value)||value.some(item=>typeof item!=='string'||!text(item)))))return false;
 return [own(buyer,'state'),own(buyer,'city'),own(box,'state')].every(value=>value==null||typeof value==='string');
}
function context(buyers,now){
 const at=timestamp(now);if(!at)throw new TypeError('acquisition_order_clock_invalid');
 if(!Array.isArray(buyers))throw new TypeError('acquisition_order_buyers_invalid');
 const markets=triage.buyerMarkets(buyers.filter(marketData)).filter(buyer=>{
  const find=buyer.assistant_find,box=find.buy_box;
  return find.states.some(value=>text(value))||find.areas.some(value=>text(value))||Array.isArray(box.zips)&&box.zips.length>0;
 });
 return {now:at,markets};
}
function distress(row,now){
 const details=own(row,'source_details');
 const declared=[own(row,'distress_source_kind'),own(row,'source_family'),own(row,'source_kind'),own(details,'source_type')]
  .map(value=>{const key=text(value).toLowerCase();return Object.hasOwn(KINDS,key)?KINDS[key]:'';}).filter(Boolean);
 if(!declared.length)return {kind:'',confirmed:false,declared:false};
 const kind=declared[0];if(declared.some(value=>value!==kind))return {kind:'',confirmed:false,declared:true};
 const url=first(row,['source_record_url','source_document_url','source_url']);
 let parsed;try{parsed=new URL(url);}catch(_){return {kind,confirmed:false,declared:true};}
 const proofUrl=first(row,['source_proof_url']);
 const proof=first(row,['source_proof_text','source_text','source_excerpt','source_page_text','property_address_evidence_text']);
 const captured=timestamp(first(row,['source_captured_at','captured_at','retrieved_at']));
 const reference=first(row,['source_reference','source_row_reference','pdf_page_reference','source_record_id','document_number']);
 const profile=profiles.profileForSourceId(first(row,['source_id','source_adapter_id']));
 const sourceKind=source.classifySourceUrl(url);
 const confirmed=['https:','http:'].includes(parsed.protocol)&&!parsed.username&&!parsed.password&&(!proofUrl||proofUrl===url)&&
  !!captured&&captured<=now&&!!reference&&!!proof&&PATTERNS[kind].test(proof)&&
  ['pdf_document','exact_property_record','list_page'].includes(sourceKind)&&
  (!profile||(profiles.urlAllowedForProfile(profile,url)&&Object.hasOwn(KINDS,profile.source_kind)&&KINDS[profile.source_kind]===kind));
 return {kind,confirmed,declared:true};
}
function location(row,property){
 const parsed=identity.parseAddress(property.reported_address),norm=value=>text(value).toLowerCase();
 for(const key of ['city','state','zip','zip_code','county','metro'])if(own(row,key)!=null&&typeof own(row,key)!=='string')return null;
 const zip=first(row,['zip','zip_code']);
 if(!parsed.state||!parsed.city||!parsed.zip||
  text(own(row,'state'))&&norm(own(row,'state'))!==norm(parsed.state)||
  text(own(row,'city'))&&norm(own(row,'city'))!==norm(parsed.city)||zip&&zip.slice(0,5)!==parsed.zip.slice(0,5))return null;
 const profile=profiles.profileForSourceId(first(row,['source_id','source_adapter_id']));
 const county=profile?profile.county:'';
 if(profile&&(norm(profile.state)!==norm(parsed.state)||text(own(row,'county'))&&norm(own(row,'county')).replace(/\s+county$/,'')!==norm(county).replace(/\s+county$/,'')))return null;
 return {city:parsed.city,state:parsed.state,zip:parsed.zip,county};
}
function evaluate(row,ctx,properties){
 const out=(rank,reason,kind='')=>({rank,reason,reason_text:REASONS[reason],distress_kind:kind,
  source_kind:'derived_workflow',not_lead_evidence:true,not_contact_permission:true});
 if(!row||typeof row!=='object'||Array.isArray(row)||!dataOnly(row))return out(4,'property_blocked');
 let property;
 // Only the current synchronous request's canonical classifier Map may be reused.
 // Stored/client property_quality is never a cache input.
 try{property=properties instanceof Map?Map.prototype.get.call(properties,row):null;
  if(!property||property.source_kind!=='derived_workflow'||property.not_property_proof!==true)property=quality.classify(row);
 }catch(_){return out(4,'property_blocked');}
 if(property.status==='blocked')return out(4,'property_blocked');
 const evidence=distress(row,ctx.now);
 if(!evidence.declared)return out(3,'no_distress');
 if(!evidence.confirmed)return out(3,'distress_unconfirmed');
 if(property.status!=='verified')return out(2,'property_unconfirmed');
 const place=location(row,property);if(!place)return out(1,'market_location_unconfirmed',evidence.kind);
 const covered=ctx.markets.some(buyer=>{const result=fit.fitLead(buyer,place);return result.fits&&!result.unknown.length;});
 return covered?out(0,'distress_in_market',evidence.kind):out(1,ctx.markets.length?'distress_outside_market':'distress_market_unknown',evidence.kind);
}
function classify(row,{buyers=[],now}){return evaluate(row,context(buyers,now));}
function project(rows,buyers,{now,properties}){
 if(!Array.isArray(rows))throw new TypeError('acquisition_order_rows_invalid');
 const ctx=context(buyers,now),byLead=new Map(),counts={total:rows.length,in_market:0,outside_market:0,market_unknown:0,research:0,property_review:0,reasons:{}};
 for(const row of rows){
  const state=evaluate(row,ctx,properties);byLead.set(row,state);counts.reasons[state.reason]=(counts.reasons[state.reason]||0)+1;
  const key=({distress_in_market:'in_market',distress_outside_market:'outside_market',distress_market_unknown:'market_unknown',market_location_unconfirmed:'market_unknown',no_distress:'research',distress_unconfirmed:'research',property_unconfirmed:'property_review',property_blocked:'property_review'})[state.reason];counts[key]++;
 }
 const ordered=rows.slice().sort((a,b)=>byLead.get(a).rank-byLead.get(b).rank);
 return {ordered,byLead,counts};
}
module.exports={classify,project,REASONS};
