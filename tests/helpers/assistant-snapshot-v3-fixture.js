'use strict';
const { fixture: v2 } = require('./assistant-snapshot-v2-fixture');
function fixture() {
  return { ...v2(), version: 3, generated_at: '2026-11-29T15:00:00Z', exported_at: '2026-11-29T15:00:00Z',
    properties: [{ canonical_ref: 'P-0001', label: 'Property P-0001', market: 'Synthetic City, ST',
      source_refs: [{file:'owner-list-2026-11-28-a.txt',row:'N-001',captured_at:'2026-11-28T03:10:00Z',kind:'county_owner_list'},
        {file:'skiptrace-2026-11-28.json',row:'N-001',captured_at:'2026-11-28T09:40:00Z',kind:'skip_trace_result'}],
      owner:{display:'Owner A (synthetic)',deceased:false,kind:'person'},
      contacts:[{route:'phone',value:'+15550100001',source_ref:1,status:'possible',dnc:'unknown'},
        {route:'email',value:'owner.a@example.test',source_ref:1,status:'possible',dnc:'unknown'}],
      deadline:{kind:'sale_date',value:'2026-12-15',source_ref:0,evidence:'named-date text',resolver_state:'single_valid'},
      money:{asking:null,our_last_offer:null,buyer_number:null,closing_costs:null}}],
    touches:[{event_id:'T-0001',canonical_ref:'P-0001',channel:'sms',direction:'out',at:'2026-11-28T15:05:00Z',kind:'touch',speaker_role:'us',source:{file:'interactions.jsonl',line:101}},
      {event_id:'T-0002',canonical_ref:'P-0001',channel:'sms',direction:'in',at:'2026-11-28T18:30:00Z',kind:'refusal',quote:'Not interested, please stop.',speaker_role:'owner',source:{file:'interactions.jsonl',line:102}},
      {event_id:'T-0003',canonical_ref:null,channel:'email',direction:'in',at:'2026-11-28T19:00:00Z',kind:'reply',speaker_role:'unknown',source:{file:'interactions.jsonl',line:103}}] };
}
module.exports = { fixture };
