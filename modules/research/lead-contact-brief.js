'use strict';

const operational = require('./operational-lead-eligibility');
const roles = require('./contact-route-roles');
const provenance = require('./field-provenance');
const { buildContactCardContext } = require('./contact-card-context');

function text(value) { return typeof value === 'string' ? value.trim() : ''; }
function digits(value) { return text(value).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); }
function status(value) { return text(value).toLowerCase().replace(/[ -]+/g, '_'); }
function sourceUrl(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch (_) { return ''; }
}
function blockedRoute(row, route) {
  if (route.risk_flags != null && !Array.isArray(route.risk_flags)) return true;
  for (const key of ['do_not_call', 'do_not_contact', 'dnc', 'litigator', 'operator_disproved']) {
    if (route[key] != null && typeof route[key] !== 'boolean') return true;
  }
  const flags = Array.isArray(route.risk_flags) ? route.risk_flags.map(status) : [];
  const rejected = ['wrong', 'wrong_number', 'rejected', 'disconnected', 'do_not_call', 'do_not_contact'];
  const invalidated = Array.isArray(row.contact_workflow_invalidated_routes) ? row.contact_workflow_invalidated_routes : [];
  return route.operator_disproved === true || route.do_not_call === true || route.do_not_contact === true ||
    route.dnc === true || route.litigator === true || rejected.includes(status(route.status)) ||
    flags.some(flag => rejected.includes(flag) || flag === 'operator_wrong_number_reported') ||
    invalidated.some(item => digits(item && item.value) === digits(route.value));
}
function institution(row) {
  return [row.owner_type, row.owner_record && row.owner_record.owner_type, row.seller_type]
    .some(value => /^(bank|bank_owned|government|government_owned|government_office)$/.test(status(value))) ||
    /\bBANK\b|^(?:CITY OF|COUNTY OF|STATE OF|UNITED STATES|U\.?S\.? DEPARTMENT|HOUSING AUTHORITY)\b/i.test(text(row.owner_record && row.owner_record.owner_name));
}
function owner(row) {
  if (row.owner_record && row.owner_record.owner_role === 'taxpayer_of_record') return { name: null, origin: null };
  for (const [origin, value] of [
    ['owner_record.owner_name', row.owner_record && row.owner_record.owner_name],
    ['owner_name_if_visible', row.owner_name_if_visible], ['owner_clue', row.owner_clue]
  ]) if (text(value)) return { name: text(value), origin };
  return { name: null, origin: null };
}

// Presentation only: recompute from canonical evidence, never trust cached readiness.
function buildLeadContactBrief(input) {
  const row = input || {};
  const routes = (Array.isArray(row.free_contact_routes) ? row.free_contact_routes : []).filter(route =>
    route && typeof route === 'object' && /phone/i.test(text(route.route_kind)) &&
    /^[+\d().\s-]+$/.test(text(route.value)) && digits(route.value).length === 10 &&
    provenance.routeHasProvenance(route) && sourceUrl(route.source_url) && !blockedRoute(row, route));
  const confirmed = routes.filter(route => roles.sellerContactEligibility(route).status === roles.SELLER_CONTACT_ELIGIBLE &&
    text(route.evidence_text).replace(/\D/g, '').includes(digits(route.value)));
  const selected = confirmed[0] || routes[0] || null;
  const eligibility = operational.classify({ ...row, free_contact_routes: confirmed });
  const lifecycle = row.lifecycle_status || {};
  const ownershipNeedsReview = ['SOLD_TO_THIRD_PARTY', 'REVERTED_TO_LENDER'].includes(text(row.sale_outcome));
  const uncertainRestrictions = ['do_not_call', 'do_not_contact'].some(key => row[key] != null && typeof row[key] !== 'boolean') ||
    (lifecycle.quarantined != null && typeof lifecycle.quarantined !== 'boolean');
  const identity = owner(row);
  // D-018 readiness is independent of phone availability and call/text permission.
  const property = operational.classify(row);
  const refusal = row.do_not_contact === true || status(row.contact_workflow_outcome) === 'not_interested' || status(row.contact_workflow_status) === 'closed_not_interested';
  const ready = !refusal && property.property_verified && !property.source_conflict && !!identity.name &&
    !institution(row) && !ownershipNeedsReview && (row.archived == null || row.archived === false) && (row.do_not_contact == null || row.do_not_contact === false);
  const allowed = Boolean(identity.name && confirmed[0] && eligibility.callable && !institution(row) && !ownershipNeedsReview && lifecycle.quarantined !== true && !uncertainRestrictions);
  const number = selected ? '+1' + digits(selected.value) : null;
  const secondary = [...(Array.isArray(row.free_contact_routes) ? row.free_contact_routes : []), row.mailing_route].filter(Boolean).find(route => {
    const kind = text(route.route_kind);
    return /^(?:owner_)?(?:email|form|reply_link|mailing|mail)$/.test(kind) && text(route.value) &&
      provenance.routeHasProvenance(route) && sourceUrl(route.source_url) &&
      roles.sellerContactEligibility(route).status === roles.SELLER_CONTACT_ELIGIBLE &&
      route.do_not_contact !== true && !['wrong','rejected','disconnected','do_not_contact'].includes(status(route.status)) &&
      (route.do_not_contact == null || route.do_not_contact === false) &&
      (route.risk_flags == null || Array.isArray(route.risk_flags) && !route.risk_flags.some(f => /wrong|reject|do_not_contact/i.test(String(f)))) &&
      route.operator_disproved !== true && !(Array.isArray(row.contact_workflow_invalidated_routes) ? row.contact_workflow_invalidated_routes : []).some(r => text(r && r.value).toLowerCase() === text(route.value).toLowerCase()) &&
      text(route.evidence_text).toLowerCase().includes(text(route.value).toLowerCase());
  });
  const best = allowed ? selected : secondary;
  const bestRoute = best ? {kind:allowed ? 'phone' : text(best.route_kind).replace(/^owner_/, ''),value:allowed ? number : text(best.value),
    source_kind:text(best.source_kind),source_url:sourceUrl(best.source_url),evidence_text:text(best.evidence_text),captured_at:text(best.captured_at || best.source_captured_at) || null} : null;
  return {
    source_kind: 'derived_contact_brief', owner: identity, context: buildContactCardContext(row),
    readiness: { ready, refused:refusal, best_route:ready ? bestRoute : null, reason:refusal ? 'owner_refused' : !property.property_verified || property.source_conflict ? 'property_unverified' :
      !identity.name ? 'owner_unverified' : institution(row) ? 'institutional_owner' : ownershipNeedsReview ? 'ownership_changed' : row.archived === true ? 'record_archived' : ready ? null : 'restrictions_unverified' },
    phone: selected ? {
      number, confirmed: confirmed.includes(selected),
      label: confirmed.includes(selected) ? 'Source-backed owner or occupant number' : 'Possible number - not confirmed',
      source_kind: selected.source_kind, source_url: sourceUrl(selected.source_url), evidence_text: text(selected.evidence_text),
      captured_at: text(selected.captured_at || selected.source_captured_at) || null
    } : null,
    call_allowed: allowed, text_allowed: allowed,
    call_href: allowed ? 'tel:' + number : null, text_href: allowed ? 'sms:' + number : null,
    local_action_only: true,
    reason: allowed ? 'Review the linked source before contacting this person.' :
      institution(row) || ownershipNeedsReview ? 'Review this owner\'s role and current ownership before contacting anyone.' :
      lifecycle.quarantined === true ? 'Verify the lead date and current status before contacting anyone.' :
      !selected ? 'Find the owner\'s phone in the source record.' :
      !confirmed.length ? 'The source does not confirm that this number reaches the owner or occupant.' :
      'Review the property, owner and contact restrictions before contacting anyone.'
  };
}

module.exports = { buildLeadContactBrief };
