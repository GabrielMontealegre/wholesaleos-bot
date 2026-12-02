'use strict';
const quality = require('./property-quality');
const { buildLeadContactBrief } = require('../research/lead-contact-brief');
const { resolveSourceSaleDate } = require('../research/resolve-source-sale-date');
const { normalizeSourceDate } = require('../research/normalize-source-date');
const origins = require('../research/sale-date-origin');
const text = value => typeof value === 'string' ? value.trim() : '';
const own = (row, key) => row && Object.getOwnPropertyDescriptor(row, key)?.value;
function project(row, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today || '') || !Number.isFinite(Date.parse(today + 'T00:00:00Z')) || new Date(today + 'T00:00:00Z').toISOString().slice(0,10) !== today) throw Error('notice_workability_clock_invalid');
  const out = (eligible, reason, cautions = []) => ({ source_kind:'derived_notice_workability', eligible, reason, cautions, contact_commands_allowed:false, not_property_proof:true });
  if (!row || typeof row !== 'object' || Array.isArray(row)) return out(false, 'record_invalid');
  if (!(typeof row.id === 'string' && row.id.trim() || typeof row.id === 'number' && Number.isFinite(row.id))) return out(false,'record_identity_missing');
  const kind = ['category','source_kind','source_type','source_family','source_id','source_adapter_id'].map(key => text(own(row,key))).join(' ');
  if (!/foreclos|trustee_sale|trustee.sale|preforeclosure/i.test(kind)) return out(false, 'not_foreclosure_notice');
  if (quality.classify(row).status !== 'verified') return out(false, 'property_unverified');
  if (['duplicate','is_duplicate','deleted'].some(key => own(row,key) != null && own(row,key) !== false) || own(row,'duplicate_of') || own(row,'deleted_at') || own(row,'duplicate_of_id')) return out(false, 'duplicate_or_unverifiable');
  const brief = buildLeadContactBrief(row);
  if (!brief.readiness.ready) return out(false, brief.readiness.reason || 'restrictions_unverified');
  const cautions = [];
  // Resolve only current raw, source-bound sale fields; stored ISO/lifecycle copies are not date proof.
  const sourceText = ['source_proof_text','source_text','source_excerpt','source_page_text'].map(key => text(own(row,key))).filter(Boolean).join(' | ');
  let sale = '';
  for (const field of [...origins.GENERIC_DATE_FIELDS,...origins.SALE_DATE_ORIGINS]) {
    const raw = text(own(row,field));
    const origin = field === 'event_date' ? row.event_date_origin || row.sale_date_or_event_date_origin : field === 'sale_date_or_event_date' ? row.sale_date_or_event_date_origin : field === 'sale_date' ? row.sale_date_origin || field : field;
    if (!raw || !sourceText.includes(raw) || !origins.isSaleDateOrigin(origin,row.source_adapter_id || row.source_id)) continue;
    const resolved = resolveSourceSaleDate({raw_text:raw,raw_field:field,source_adapter_id:row.source_adapter_id || row.source_id,source_url:row.source_document_url || row.source_url,document_text:sourceText,index_sale_date_text:row.index_sale_date_text});
    const iso = normalizeSourceDate(raw).iso || resolved.resolved_iso;
    if (iso) { sale = iso; break; }
  }
  if (!sale) cautions.push('sale_date_unknown');
  if (sale && sale < today || row.source_no_longer_listed === true || row.source_listing_status === 'not_present_in_latest_monthly_list') cautions.push('confirm_ownership_first');
  if (!brief.readiness.best_route) cautions.push('sourced_route_needed');
  return out(true, cautions.includes('confirm_ownership_first') ? 'status_check_only' : 'ready_for_owner_review', cautions);
}
function projectRows(rows, today, identityRows = rows) {
  const counts = {total:0,eligible:0,blocked:0,reasons:{},cautions:{}};
  const ids = new Map();
  for (const row of identityRows) { const key=String(row && row.id); ids.set(key,(ids.get(key)||0)+1); }
  const projections=rows.map(row=>{const p=project(row,today);if(ids.get(String(row && row.id))>1)return {...p,eligible:false,reason:'record_identity_ambiguous',cautions:[]};return p;});
  for (const p of projections) { counts.total++; counts[p.eligible?'eligible':'blocked']++; if (!p.eligible) counts.reasons[p.reason]=(counts.reasons[p.reason]||0)+1; for (const c of p.cautions) counts.cautions[c]=(counts.cautions[c]||0)+1; }
  return {projections,counts};
}
function summarize(rows,today) { return projectRows(rows,today).counts; }
module.exports = {project,projectRows,summarize};
