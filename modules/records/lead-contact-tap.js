'use strict';
const records = require('./record-activity');
const { buildLeadContactBrief } = require('../research/lead-contact-brief');

function recordLeadContactTap(store, input, { leadId, operatorId, now, provenance }) {
  const reject = (status, code) => ({ status, body: { code }, store });
  if (!Array.isArray(store.leads) || !Array.isArray(store.users) ||
      (store.activities != null && !Array.isArray(store.activities))) throw Error();
  if (store.record_activity_sequence != null && (!Number.isSafeInteger(store.record_activity_sequence) || store.record_activity_sequence < 0) ||
      (store.activities || []).some(row => !row || row.record_sequence != null && (!Number.isSafeInteger(row.record_sequence) || row.record_sequence < 0))) throw Error();
  const actors = store.users.filter(user => user && user.id === operatorId && user.role === 'admin');
  if (actors.length !== 1) return reject(403, 'contact_tap_actor_required');
  const leads = store.leads.filter(row => row && String(row.id) === leadId);
  if (leads.length !== 1) return reject(409, 'contact_tap_lead_unavailable');
  const brief = buildLeadContactBrief(leads[0]);
  if (!brief.call_allowed || !brief.text_allowed || brief.phone.number !== input.number) return reject(409, 'contact_tap_evidence_changed');
  const prior = (store.activities || []).filter(row => row && row.contact_request_id === input.request_id);
  if (prior.length) {
    if (prior.length !== 1 || prior[0].operator_id !== operatorId || prior[0].lead_id !== leadId ||
        prior[0].contact_channel !== input.channel || prior[0].contact_number !== input.number ||
        provenance && Object.keys(provenance).some(key => prior[0][key] !== provenance[key])) return reject(409, 'contact_tap_request_conflict');
    return { status: 200, body: { ok: true, duplicate: true, activity_id: prior[0].activity_id }, store };
  }
  const timestamp = now();
  if (typeof timestamp !== 'string' || !Number.isFinite(Date.parse(timestamp))) throw Error();
  const after = records.recordEvent(store, 'lead', leadId, 'local_contact_requested',
    input.channel === 'call' ? 'Phone app requested; no call outcome recorded.' : 'Messages app requested; no text sent by the server.',
    { now: timestamp, operatorId, channel: 'local_device' },
    { contact_request_id: input.request_id, contact_channel: input.channel, contact_number: brief.phone.number, ...provenance });
  return { status: 200, body: { ok: true, duplicate: false, activity_id: after.activities.at(-1).activity_id }, store: after };
}
module.exports = { recordLeadContactTap };
