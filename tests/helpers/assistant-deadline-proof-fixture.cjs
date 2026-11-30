'use strict';
const {fixture}=require('./assistant-snapshot-v3-fixture');
const {PROFILES}=require('../../modules/sources/county-source-profile-registry');
const profile=PROFILES.find(p=>p.source_kind==='trustee_sale_notice'&&p.parser_options.sale_date_fields?.includes('sale_date'));
function proof(raw='10/16/2026') { return {raw_text:raw,raw_field:'sale_date',source_adapter_id:profile.source_id,source_kind:profile.source_kind,source_url:profile.source_url,source_ref:0}; }
function snapshot(raw='10/16/2026') { const s=fixture();s.touches=[];s.properties[0].label='Synthetic raw-proof property';s.properties[0].deadline.raw_proof=proof(raw);return s; }
module.exports={proof,snapshot,profile};
