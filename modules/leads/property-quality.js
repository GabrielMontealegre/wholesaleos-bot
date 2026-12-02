'use strict';
const identity=require('../research/property-identity');
const evidence=require('../research/property-address-evidence');
const operations=require('../research/operational-lead-eligibility');
const testRecords=require('../buyers/buyer-record-visibility');
const sourceAdapter=require('../research/source-evidence-adapter');
const REASONS=Object.freeze({
 address_missing:'Property address is missing.',
 address_placeholder:'The address field contains an import heading or placeholder.',
 address_shape:'The record does not contain a plausible street address.',
 locality_missing:'City and state or a ZIP code are needed to locate this address.',
 non_property_address:'The source identifies this as a mailing, office or sale-location address.',
 source_conflict:'The property and source link need conflict review.',
 test_record:'This record is marked as test data.',
 generated_source:'Source is marked as generated or synthetic, not property evidence.',
 verified:'Property address has source proof; other acquisition checks still apply.',
 plausible:'Address looks plausible; property and source evidence still need review.'
});
function own(row,key){const d=row&&typeof row==='object'&&Object.getOwnPropertyDescriptor(row,key);return d&&Object.hasOwn(d,'value')?d.value:undefined;}
function text(value){return typeof value==='string'?value.trim().replace(/\s+/g,' '):'';}
function classify(row){
 let address='',addressOrigin='';
 const result=(status,reason)=>({status,rank:status==='verified'?0:status==='plausible'?1:2,reason,reason_text:REASONS[reason],source_kind:'derived_workflow',not_property_proof:true,reported_address:address,address_origin:addressOrigin});
 if(!row||typeof row!=='object'||Array.isArray(row))return result('blocked','address_missing');
 if(testRecords.isTestRecord(row))return result('blocked','test_record');
 if(['synthetic','template','test_fixture','synthetic_fixture','ai_generated','auto_generated'].includes(text(own(row,'source_kind')).toLowerCase().replace(/[- ]/g,'_')))return result('blocked','generated_source');
 const property=own(row,'property');
 for(const [origin,value] of [['property_address',own(row,'property_address')],['address',own(row,'address')],['normalized_address',own(row,'normalized_address')],['property.full_address',own(property,'full_address')]]){
  if(text(value)){address=text(value);addressOrigin=origin;break;}
 }
 if(!address)return result('blocked','address_missing');
 if(/^(?:column\s*\d+|unnamed(?:\s*:\s*\d+)?|n\/?a|unknown|tbd|null|undefined)$/i.test(address))return result('blocked','address_placeholder');
 if(/[<>\u0000-\u001f]/.test(address))return result('blocked','address_shape');
 const origin=text(own(row,'property_address_origin'));
 if(/mail|trustee|servicer|attorney|courthouse|sale_venue|registered_agent|mortgagee/i.test(origin))return result('blocked','non_property_address');
 const street=address.split(',')[0];
 if(!/^\d{1,7}[A-Za-z]?(?:-\d{1,7})?\s+/.test(street)||!/[A-Za-z]/.test(street)||
  !/\b(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|ct|court|cir|circle|blvd|boulevard|way|pl|place|pkwy|parkway|hwy|highway|ter|terrace|trl|trail|loop|run|sq|square|plaza|expressway|expy|fwy|freeway)\b/i.test(street))return result('blocked','address_shape');
 const parsed=identity.parseAddress(address);
 const city=text(own(row,'city'))||parsed.city;
 const state=text(own(row,'state'))||parsed.state;
 const zip=text(own(row,'zip'))||text(own(row,'zip_code'))||parsed.zip;
 if(!(city&&/^[A-Za-z]{2}$/.test(state))&&!/^\d{5}(?:-\d{4})?$/.test(zip))return result('blocked','locality_missing');
 const proof=['source_proof_text','source_text','source_excerpt','source_page_text','property_address_evidence_text'].map(key=>text(own(row,key))).filter(Boolean).join(' | ');
 const role=evidence.roleForAddressInText(address,proof);
 if(role&&!['subject_property','unlabeled_address'].includes(role))return result('blocked','non_property_address');
 if(operations.sourceConflict(row))return result('blocked','source_conflict');
 const url=['source_record_url','source_document_url','source_url'].map(key=>text(own(row,key))).find(Boolean)||text(own(property,'canonical_source_url'))||text(own(property,'source_url'));
 let safeSource=false;try{const parsed=new URL(url);safeSource=['http:','https:'].includes(parsed.protocol)&&!parsed.username&&!parsed.password;}catch(_){}
 const kind=safeSource?sourceAdapter.classifySourceUrl(url):'';
 const reference=['source_reference','source_row_reference','source_record_id','source_row_id'].some(key=>{const value=own(row,key);return !!text(value)||typeof value==='number'&&Number.isFinite(value);});
 const boundSource=['pdf_document','exact_property_record'].includes(kind)||kind==='list_page'&&reference;
 return own(row,'source_structured_address_verified')===true&&['subject_property','unlabeled_address'].includes(role)&&safeSource&&boundSource&&operations.verifiedPropertyAddress(row)?result('verified','verified'):result('plausible','plausible');
}
function counts(rows){
 const result={total:0,verified:0,plausible:0,blocked:0,reasons:{}};
 for(const row of Array.isArray(rows)?rows:[]){const quality=classify(row);result.total++;result[quality.status]++;if(quality.status==='blocked')result.reasons[quality.reason]=(result.reasons[quality.reason]||0)+1;}
 return result;
}
module.exports={classify,counts,REASONS};
