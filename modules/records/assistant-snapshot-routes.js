'use strict';
const express = require('express');
const crypto = require('node:crypto');
const { appendSnapshot, latestSnapshot, requestReceiptId, MAX_BYTES } = require('./assistant-snapshot');
const { projectFollowUpV3 } = require('./assistant-follow-up-v3');
const { projectContactReadiness } = require('./assistant-contact-readiness');
const { handoffForRow } = require('./assistant-contact-handoff');
const { projectRows: projectMoneyRows } = require('./assistant-money-view');
const { projectRows: projectBuyerCounts } = require('./assistant-buyer-counts');
const CODES = new Set(['fields_invalid', 'field_invalid', 'id_invalid', 'date_invalid', 'clock_invalid', 'money_invalid',
  'source_file_invalid', 'source_url_invalid', 'schema_invalid', 'version_invalid', 'generated_at_invalid', 'duplicate_id',
  'reference_invalid', 'array_invalid', 'rank_invalid', 'file_invalid', 'file_too_large', 'store_invalid', 'actor_required', 'filename_invalid', 'request_invalid', 'request_conflict']);
function requireSnapshotPayload(req, res, next) {
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ ok: false, code: 'assistant_snapshot_method_invalid' });
  if (req.method === 'GET' && (req.get('transfer-encoding') || Number(req.get('content-length') || 0) !== 0)) return res.status(400).json({ ok: false, code: 'assistant_snapshot_file_invalid' });
  if (req.method === 'POST' && !req.is('application/octet-stream')) return res.status(415).json({ ok: false, code: 'assistant_snapshot_content_type_required' });
  next();
}
function registerAssistantSnapshotRoutes(app, { db, requireAdmin, requireV3Admin = (req, res) => res.status(401).json({code:'SESSION_REQUIRED'}), canUseV3 = () => false, now = () => new Date().toISOString() }) {
  if (typeof requireAdmin !== 'function' || typeof requireV3Admin !== 'function' || typeof canUseV3 !== 'function' || typeof db?.readDBStrict !== 'function' || typeof db?.writeDB !== 'function') throw Error('assistant_snapshot_dependencies_required');
  const route = '/api/dashboard/assistant-snapshots';
  const noStore = (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); };
  function error(res, failure) {
    const suffix = typeof failure?.code === 'string' && failure.code.replace(/^assistant_snapshot_/, '');
    const known = CODES.has(suffix) && failure.code === 'assistant_snapshot_' + suffix;
    res.status(known ? failure.status || 400 : 503).json({ ok: false, code: known ? failure.code : 'assistant_snapshot_unavailable' });
  }
  function uploadGuard(req, res, next) {
    try {
      const origin = new URL(req.get('origin'));
      const expected = new URL(req.protocol + '://' + req.get('host')).origin;
      if (origin.origin !== expected || origin.href !== origin.origin + '/' ||
          req.get('X-WOS-Assistant-Import') !== '1') return res.status(403).json({ ok: false, code: 'assistant_snapshot_origin_required' });
    } catch (_) { return res.status(403).json({ ok: false, code: 'assistant_snapshot_origin_required' }); }
    if (!req.is('application/octet-stream')) return res.status(415).json({ ok: false, code: 'assistant_snapshot_content_type_required' });
    next();
  }
  function versionGuard(req, res, next) {
    const version = req.get('X-WOS-Assistant-Version');
    if (version !== undefined && version !== '3') return res.status(400).json({ ok:false, code:'assistant_snapshot_version_invalid' });
    req.assistantUploadActor = req.currentUser?.id;
    try {
      const protectedContext = version === '3' || latestSnapshot(db.readDBStrict(), {now:now(),operatorId:req.currentUser?.id})?.snapshot.version === 3;
      if (!protectedContext) return next();
      return requireV3Admin(req, res, () => { req.assistantV3Actor = req.currentUser?.id; req.assistantV3Marker = version === '3'; next(); });
    } catch (failure) { error(res, failure); }
  }
  function recheckV3(req, res, next) {
    try {
      const protectedContext = req.assistantV3Actor || latestSnapshot(db.readDBStrict(), {now:now(),operatorId:req.currentUser?.id})?.snapshot.version === 3;
      if (!protectedContext) return next();
      return requireV3Admin(req, res, () => {
        if (req.currentUser?.id !== req.assistantUploadActor) return res.status(409).json({ok:false,code:'assistant_snapshot_request_conflict'});
        next();
      });
    } catch (failure) { error(res, failure); }
  }
  app.get(route, noStore, requireAdmin, (req, res) => {
    try {
      const at = now(), signed = canUseV3(req, res) === true;
      const store = db.readDBStrict();
      let latest = latestSnapshot(store, { now: at, operatorId: req.currentUser?.id }), followUp = null;
      const withheld = latest?.snapshot.version === 3 && !signed;
      if (withheld) latest = null;
      else if (latest?.snapshot.version === 3) {
        followUp = { ...projectFollowUpV3(latest.snapshot, {now:at}), snapshot_id:latest.id };
        const readiness=projectContactReadiness(followUp.rows,store,{now:at,exported_at:latest.snapshot.exported_at,operatorId:req.currentUser?.id,canReadRecords:signed});
        followUp.rows=followUp.rows.map((row,index)=>{
          const current={...row,contact_readiness:readiness[index]};
          const actor=(store.users||[]).filter(user=>user&&user.id===req.currentUser?.id&&user.role==='admin');
          return {...current,local_handoff:actor.length===1?handoffForRow(current,store):null};
        });
        const money=projectMoneyRows(followUp.rows,store,{now:at,receipt:latest,operatorId:req.currentUser?.id,canReadMoney:signed});
        followUp.rows=followUp.rows.map((row,index)=>({...row,money_evidence:money[index]}));
        followUp.rows=projectBuyerCounts(followUp.rows,store,{now:at,operatorId:req.currentUser?.id,canReadBuyers:signed});
        latest = { ...latest, snapshot:{...latest.snapshot,properties:followUp.rows.map(row=>row.property)} };
      }
      res.json({ ok: true, latest, now:at, follow_up_v3:followUp, v3_requires_signed_session:withheld,
      viewer_scope: crypto.createHash('sha256').update(JSON.stringify(['assistant-device-scope-v1', req.currentUser.id])).digest('hex'),
      capabilities: { can_import: !withheld, can_import_v3:signed, schema: 'wos-assistant-snapshot', version: 1, supported_versions: signed ? [1, 2, 3] : [1, 2], max_bytes: MAX_BYTES } }); }
    catch (failure) { error(res, failure); }
  });
  app.post(route, noStore, requireAdmin, uploadGuard, versionGuard, express.raw({ type: 'application/octet-stream', limit: MAX_BYTES }), recheckV3, (req, res) => {
    try {
      const at = now(), operatorId = req.currentUser?.id, before = db.readDBStrict();
      const requestId = req.get('X-WOS-Assistant-Request') || undefined;
      const after = appendSnapshot(before, req.body, { now: at, operatorId, filename: req.get('X-WOS-Assistant-Filename'), requestId, allowV3:req.assistantV3Marker === true && !!req.assistantV3Actor });
      if (after !== before) db.writeDB(after);
      const receipt = after === before ? after.assistant_snapshots.find(row => row.id === requestReceiptId(operatorId, requestId)) : after.assistant_snapshots[after.assistant_snapshots.length - 1];
      res.json({ ok: true, id: receipt.id, imported_at: receipt.imported_at, generated_at: receipt.generated_at, file_sha256: receipt.file_sha256 });
    } catch (failure) { error(res, failure); }
  }, (failure, req, res, next) => {
    if (failure?.type === 'entity.too.large') return res.status(413).json({ ok: false, code: 'assistant_snapshot_file_too_large' });
    error(res, failure);
  });
}
module.exports = { registerAssistantSnapshotRoutes, requireSnapshotPayload };
