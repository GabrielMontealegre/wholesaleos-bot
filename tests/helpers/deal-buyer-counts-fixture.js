'use strict';
const { snapshot } = require('./assistant-people-fixture');
const now = '2026-11-29T16:00:00Z';
function buyer(id = 'buyer-a', changes = {}) {
  return { id, name: 'Synthetic buyer ' + id, record_ref: 'BUY-1001',
    assistant_find: { approval: 'approved', classification: 'end_buyer',
      buy_box: { state: 'TX', areas: ['Fixture City'], types: ['house'], price_min: 50000, price_max: 200000 },
      strategy_profile: { funding: ['cash'], pof_date: '2026-11-01' } }, ...changes };
}
function deal(changes = {}) {
  return { id: 'fixture-deal', record_ref: 'WOS-TX-1031', deal_kind: 'cash',
    state: 'TX', city: 'Fixture City', county: 'Fixture County', zip: '75001', property_type: 'house', asking_price: 100000, ...changes };
}
function canonical() {
  return { users: [{ id: 'synthetic-admin', role: 'admin' }], reviewed_deals: [deal()],
    buyers: [buyer(), buyer('buyer-b', { assistant_find: { ...buyer().assistant_find, strategy_profile: { funding: ['hard_money'], pof_date: '2026-11-01' } } })] };
}
function file() { const value = snapshot(); value.properties[0].label = 'Synthetic buyer evidence property'; return value; }
const options = { now, operatorId: 'synthetic-admin', filename: 'synthetic-buyers.json', allowV3: true };
module.exports = { now, buyer, deal, canonical, file, options };
