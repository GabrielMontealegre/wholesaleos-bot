'use strict';
const express = require('express');
const records = require('./record-activity');
const { latestSnapshot } = require('./assistant-snapshot');
const { projectFollowUpV3 } = require('./assistant-follow-up-v3');
const { projectContactReadiness } = require('./assistant-contact-readiness');
const { buildLeadContactBrief } = require('../research/lead-contact-brief');
const { recordLeadContactTap } = require('./lead-contact-tap');

function handoffForRow(row, store) {
  const r = row.contact_readiness;
  if (r?.state !== 'ready_to_reach_out' || r.record?.kind !== 'lead' || r.best_route?.kind !== 'phone') return null;
  const leads = (store.leads || []).filter(lead => lead && records.reference(lead) === r.record.record_ref);
  if (leads.length !== 1) return null;
  const brief = buildLeadContactBrief(leads[0]);
  if ((leads[0].free_contact_routes || []).some(route => route && String(route.value || '').replace(/\D/g,'').replace(/^1(?=\d{10}$)/,'') === r.best_route.value.slice(2) && /^(possible|unconfirmed)$/i.test(String(route.status || '').trim()))) return null;
  if (!brief.call_allowed || !brief.text_allowed || brief.phone?.number !== r.best_route.value) return null;
  return { source_kind: 'derived_assistant_local_handoff', number: brief.phone.number };
}
function registerContactHandoff(app, { db, requireAdmin, now = () => new Date().toISOString(), limiter = (_req, _res, next) => next() }) {
  const path = '/api/assistant/v3/contact-handoff';
  const error = (res, status, code) => res.status(status).json({ code });
  app.all(path, (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const json = res.json;
    res.json = function(body) { return json.call(this, this.statusCode >= 400 ? {code:typeof body?.code === 'string' ? body.code : 'contact_handoff_unavailable'} : body); };
    next();
  }, requireAdmin, limiter, (req, res, next) => {
    if (req.method !== 'POST') return error(res, 405, 'contact_handoff_method_invalid');
    if (Object.keys(req.query || {}).length) return error(res, 400, 'contact_handoff_invalid');
    try {
      const origin = new URL(req.get('origin')), expected = new URL(req.protocol + '://' + req.get('host')).origin;
      if (origin.href !== expected + '/' || req.get('X-WOS-Contact-Handoff') !== '1') throw Error();
    } catch (_) { return error(res, 403, 'contact_handoff_origin_required'); }
    if (!req.is('application/json')) return error(res, 400, 'contact_handoff_invalid');
    next();
  });
  app.post(path, express.json({ strict: true, limit: '4kb' }), (req, res) => {
    try {
      const input = req.body, keys = ['confirm','channel','number','request_id','receipt_id','row_key','record_ref'];
      if (!input || Array.isArray(input) || Object.keys(input).length !== keys.length || keys.some(key => !Object.hasOwn(input,key)) ||
          input.confirm !== true || !['call','text'].includes(input.channel) || typeof input.number !== 'string' || !/^\+1\d{10}$/.test(input.number) ||
          typeof input.request_id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(input.request_id) ||
          typeof input.receipt_id !== 'string' || !/^[a-f0-9]{64}$/.test(input.receipt_id) ||
          typeof input.row_key !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(input.row_key) ||
          typeof input.record_ref !== 'string' || !/^WOS-[A-Z]{2}-\d{4}$/.test(input.record_ref)) return error(res,400,'contact_handoff_invalid');
      const at = now(), actor = req.currentUser?.id, store = db.readDBStrict();
      if (!Array.isArray(store.users)) throw Error();
      if (store.users.filter(user => user && user.id === actor && user.role === 'admin').length !== 1) return error(res,403,'contact_handoff_actor_required');
      const changed = () => error(res,409,'contact_handoff_evidence_changed');
      const receipt = latestSnapshot(store,{now:at,operatorId:actor});
      if (!receipt || receipt.id !== input.receipt_id || receipt.snapshot.version !== 3) return changed();
      const rows = projectFollowUpV3(receipt.snapshot,{now:at}).rows;
      const selected = rows.filter(row => row.canonical_ref === input.row_key);
      if (selected.length !== 1 || selected[0].property.record_binding?.record_ref !== input.record_ref) return changed();
      const row = selected[0];
      row.contact_readiness = projectContactReadiness([row],store,{now:at,exported_at:receipt.snapshot.exported_at,operatorId:actor,canReadRecords:true})[0];
      const handoff = handoffForRow(row,store);
      if (!handoff || handoff.number !== input.number) return changed();
      const lead = store.leads.find(lead => lead && records.reference(lead) === input.record_ref);
      const result = recordLeadContactTap(store,input,{leadId:String(lead.id),operatorId:actor,now:()=>at,
        provenance:{assistant_receipt_id:receipt.id,assistant_row_key:row.canonical_ref}});
      if (result.status !== 200) return error(res,result.status,result.status === 403 ? 'contact_handoff_actor_required' : result.body.code === 'contact_tap_request_conflict' ? 'contact_handoff_request_conflict' : 'contact_handoff_evidence_changed');
      if (result.store !== store) db.writeDB(result.store);
      return res.json(result.body);
    } catch (_) { return error(res,503,'contact_handoff_unavailable'); }
  }, (_failure, _req, res, _next) => error(res,503,'contact_handoff_unavailable'));
}
module.exports = { registerContactHandoff, handoffForRow };
