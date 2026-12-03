'use strict';
const markets=require('../../dashboard/wos-source-market-profiles');
const policy=require('./distress-list-operational-policy'),technical=require('./distress-list-profiles');
function value(row,key){const d=row&&typeof row==='object'&&Object.getOwnPropertyDescriptor(row,key);return d&&Object.hasOwn(d,'value')&&typeof d.value==='string'?d.value.trim().replace(/\s+/g,' ').toLowerCase():'';}
function reviewForMarket(input){
 const market=markets.find(item=>['city','county','state'].every(key=>value(input,key)===value(item,key)));
 if(!market)return null;
 const sources=market.source_ids.map(id=>{
  const profile=policy.profileForSourceId(id),metadata=technical.profileForSourceId(id);
  if(!profile||!metadata||value(profile,'county')!==value(market,'county')||value(profile,'state')!==value(market,'state')||profile.enabled!==false||profile.runnable!==false||profile.auto_select!==false||profile.should_ingest!==false)return null;
  return {source_id:id,source_name:profile.source_name,source_url:profile.source_url,source_kind:profile.source_kind,
   access:metadata.access,source_checked_at:metadata.sample_checked_at,status_label:profile.status_label,
   manual_reason:metadata.manual_reason,enabled:false,runnable:false,auto_select:false,should_ingest:false};
 });
 if(sources.some(item=>!item))return null;
 return {version:1,review_only:true,metadata_only:true,not_lead_evidence:true,not_contact_permission:true,
  market:{city:market.city,county:market.county,state:market.state},source_profiles:sources};
}
module.exports={MARKETS:markets,reviewForMarket};
