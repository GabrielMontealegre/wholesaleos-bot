'use strict';

const fit = require('./buyer-fit');
const strategy = require('./buyer-strategy-profile');

function restricted(buyer) {
  return buyer.do_not_contact === true || buyer.removed === true || buyer.refused === true ||
    buyer.deleted === true || !!buyer.deleted_at ||
    [buyer.status, buyer.assistant_find?.status, buyer.assistant_find?.approval].some(value =>
      ['do_not_contact', 'removed', 'refused', 'rejected'].includes(String(value || '').toLowerCase()));
}

// Display-only criteria evidence; neither a buyer commitment nor outreach authority.
function project(deal, buyers, { today }) {
  if (strategy.dayNumber(today) === null) throw Error('buyer_counts_clock_invalid');
  const result = { source_kind: 'derived_buyer_evidence_counts', as_of: today,
    fit: 0, proof_of_funds: 0, unknown: 0, signed: null, picked: null,
    signed_reason: 'not_tracked', picked_reason: 'not_tracked', best_fits: [],
    company_dedupe: 'not_tracked', trust_rank: 'not_tracked' };
  const groups = new Map();
  for (const buyer of buyers) {
    if (!buyer || typeof buyer.id !== 'string' || !buyer.id) continue;
    groups.set(buyer.id, [...(groups.get(buyer.id) || []), buyer]);
  }
  const candidates = [];
  for (const [key, copies] of groups) {
    if (copies.some(restricted)) continue;
    // Conflicting copies of an identity cannot borrow one another's evidence.
    if (copies.some(buyer => JSON.stringify(buyer) !== JSON.stringify(copies[0]))) { result.unknown++; continue; }
    const buyer = copies[0], box = buyer.assistant_find?.buy_box || {}, report = buyer.assistant_find || {};
    const evaluated = fit.fitLead(buyer, deal);
    if (!fit.approvedForMatching(buyer) || evaluated.reasons.some(reason => reason.endsWith(' differs'))) continue;
    const geography = typeof deal.state === 'string' && deal.state.trim() &&
      [deal.city, deal.county, deal.metro, deal.zip, deal.zip_code].some(value => typeof value === 'string' && value.trim());
    const price = [deal.asking_price, deal.list_price, deal.price].some(value => typeof value === 'number' && Number.isFinite(value) && value > 0);
    const criteria = (box.state || report.states?.length) && (box.areas?.length || report.areas?.length || box.zips?.length) &&
      (box.price_min != null || box.price_max != null);
    if (!geography || !price || !criteria || !evaluated.fits || evaluated.unknown.length) { result.unknown++; continue; }
    const profile = strategy.profileOf(buyer);
    const pof = strategy.pofCurrent(profile, today) && Array.isArray(profile.funding) && profile.funding.includes('cash');
    result.fit++; if (pof) result.proof_of_funds++;
    const name = buyer.name || report.name;
    if (typeof name === 'string' && name.trim() && name.length <= 200 && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name)) candidates.push({ key, name, pof });
  }
  candidates.sort((a, b) => Number(b.pof) - Number(a.pof) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  result.best_fits = candidates.slice(0, 4).map(({ name }) => name);
  return result;
}

module.exports = { project };
