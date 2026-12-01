'use strict';
const {fixture}=require('./assistant-snapshot-v3-fixture');
function snapshot(){const s=fixture();s.touches=[];s.properties[0].label='Synthetic role property';s.properties[0].record_binding={record_ref:'WOS-TX-1031',bound_at:'2026-11-29T14:00:00Z'};s.properties[0].money.buyer_number=130000;return s;}
function withPeople(s=snapshot()){
  const result=structuredClone(s),p=result.properties[0];
  p.people=[{person_ref:'seller-agent',display:'Synthetic Agent',role:'seller_agent',role_source_ref:0,role_evidence:'Source reports this person as seller agent.'},
    {person_ref:'buyer',display:'Synthetic Buyer',role:'buyer',role_source_ref:1,role_evidence:'Source reports this person as buyer.'},
    {person_ref:'unknown',display:'Synthetic Unknown',role:'unknown',role_source_ref:null,role_evidence:''}];
  p.buyer_number_attribution={person_ref:'buyer',source_ref:1,evidence:'Source reports this buyer supplied the reported number.'};return result;
}
module.exports={snapshot,withPeople};
