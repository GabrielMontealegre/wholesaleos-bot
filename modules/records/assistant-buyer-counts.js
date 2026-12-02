'use strict';

const counts = require('../buyers/deal-buyer-counts');
const records = require('./record-activity');
const jv = require('../deals/jv-workflow');

function projectRows(rows, store, { now, operatorId, canReadBuyers }) {
  if (!Array.isArray(store.buyers)) return rows;
  const authorized = canReadBuyers === true && typeof operatorId === 'string' && !!operatorId &&
    (store.users || []).filter(user => user && user.id === operatorId && user.role === 'admin').length === 1;
  const today = now.slice(0, 10);
  return rows.map(row => {
    const target = row.contact_readiness?.record, ref = row.property.record_binding?.record_ref;
    const found = authorized && target?.kind === 'deal' && target.record_ref === ref ?
      (store.reviewed_deals || []).filter(deal => deal && records.reference(deal) === ref) : [];
    const deal = found.length === 1 ? found[0] : null;
    const visible = !!deal && (deal.deal_kind !== 'jv' || jv.view(deal, now).full_package_evidence_ready === true);
    const buyerCounts = visible ? { ...counts.project(deal, store.buyers, { today }), available: true, reason: null } :
      { source_kind: 'derived_buyer_evidence_counts', as_of: today, available: false, reason: 'not_available',
        fit: null, proof_of_funds: null, unknown: null, signed: null, picked: null,
        signed_reason: 'not_tracked', picked_reason: 'not_tracked', best_fits: [],
        company_dedupe: 'not_tracked', trust_rank: 'not_tracked' };
    return { ...row, buyer_counts: buyerCounts };
  });
}

module.exports = { projectRows };
