'use strict';
const { decodeSnapshot, MAX_BYTES } = require('./assistant-snapshot');
const profiles = require('../sources/county-source-profile-registry');
const { resolveSourceSaleDate } = require('../research/resolve-source-sale-date');
const { dayAt } = require('./calendar-day');
const BASE = ['schema', 'version', 'generated_at', 'deals', 'buyers', 'texts', 'calls', 'emails_waiting', 'open_items', 'agents', 'outreach'];
const HOUR = 3600000;
function invalid() { throw Error('assistant_follow_up_v3_invalid'); }
function record(value, required, allowed = required) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid();
  if (required.some(key => !Object.hasOwn(value, key)) || Reflect.ownKeys(value).some(key => !allowed.includes(key) || !Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'))) invalid();
}
function text(value, max = 300, nullable = false) {
  if (nullable && value === null) return;
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value)) invalid();
}
function identifier(value) { if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value)) invalid(); }
function timestamp(value, limit = Infinity) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) invalid();
  const at = Date.parse(value);
  if (!Number.isFinite(at) || at > limit || new Date(at).toISOString().slice(0, 19) !== value.slice(0, 19)) invalid();
  return at;
}
function file(value) {
  if (typeof value !== 'string' || value.length > 200 || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(value) || value.includes('..') || value.split('/').some(part => !part)) invalid();
}
function list(value, max) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > max || Reflect.ownKeys(value).length !== value.length + 1) invalid();
  for (let i = 0; i < value.length; i++) if (!Object.hasOwn(value, i)) invalid();
  return value;
}
function plain(value) {
  let count = 0;
  function visit(node, depth) {
    if (++count > 100000 || depth > 20) invalid();
    if (node === null || ['string', 'boolean'].includes(typeof node) || typeof node === 'number' && Number.isFinite(node)) return;
    if (!node || typeof node !== 'object' || ![Object.prototype, Array.prototype, null].includes(Object.getPrototypeOf(node))) invalid();
    for (const key of Reflect.ownKeys(node)) {
      const descriptor = Object.getOwnPropertyDescriptor(node, key);
      if (typeof key !== 'string' || !Object.hasOwn(descriptor, 'value')) invalid();
      visit(descriptor.value, depth + 1);
    }
  }
  visit(value, 0);
}
function validate(snapshot, options) {
  plain(snapshot); plain(options);
  record(options, ['now'], ['now', 'latest_exported_at', 'today']);
  if (options.today !== undefined) timestamp(options.today + 'T00:00:00Z');
  const clock = timestamp(options.now), limit = clock + 5 * 60000;
  record(snapshot, [...BASE, 'exported_at', 'properties', 'touches']);
  if (snapshot.version !== 3) invalid();
  const exported = timestamp(snapshot.exported_at, limit);
  if (options.latest_exported_at !== undefined && exported < timestamp(options.latest_exported_at, limit)) invalid();
  if (timestamp(snapshot.generated_at, exported) > exported) invalid();
  if (Buffer.byteLength(JSON.stringify(snapshot), 'utf8') > MAX_BYTES) invalid();
  // Reuse the exact legacy validator without enabling a new production upload version.
  const base = Object.fromEntries(BASE.map(key => [key, snapshot[key]]));
  base.version = 2;
  decodeSnapshot(Buffer.from(JSON.stringify(base)), { now: new Date(limit).toISOString() });
  for (const buyer of snapshot.buyers) if (Object.hasOwn(buyer, 'last_reply_at')) timestamp(buyer.last_reply_at, exported);
  const refs = new Set(), propertySources = new Set(), eventIds = new Set(), eventSources = new Set();
  for (const property of list(snapshot.properties, 1000)) {
    record(property, ['canonical_ref', 'source_refs', 'label', 'market', 'owner', 'contacts', 'deadline', 'money'], ['canonical_ref', 'source_refs', 'label', 'market', 'owner', 'contacts', 'deadline', 'money', 'record_binding', 'people', 'buyer_number_attribution']);
    if (Object.hasOwn(property, 'record_binding')) {
      record(property.record_binding, ['record_ref', 'bound_at']);
      text(property.record_binding.record_ref, 128); timestamp(property.record_binding.bound_at);
    }
    identifier(property.canonical_ref); if (refs.has(property.canonical_ref)) invalid(); refs.add(property.canonical_ref);
    text(property.label); text(property.market, 300, true);
    const sources = list(property.source_refs, 100);
    for (const source of sources) {
      record(source, ['file', 'row', 'captured_at', 'kind']); file(source.file); text(source.row, 128); text(source.kind, 80);
      timestamp(source.captured_at, Math.min(exported, limit));
      const key = JSON.stringify([source.file, source.row]);
      if (propertySources.has(key)) invalid(); propertySources.add(key);
    }
    record(property.owner, ['display', 'deceased', 'kind']); text(property.owner.display, 200, true); text(property.owner.kind, 80);
    if (typeof property.owner.deceased !== 'boolean') invalid();
    for (const contact of list(property.contacts, 100)) {
      record(contact, ['route', 'value', 'status', 'dnc'], ['route', 'value', 'source_ref', 'status', 'dnc']);
      if (!['phone', 'email'].includes(contact.route) || contact.status !== 'possible' || !['yes', 'no', 'unknown'].includes(contact.dnc)) invalid();
      text(contact.value, 320, true);
      // Missing/out-of-range source coordinates are withheld, not evidence for a route.
    }
    if (property.deadline !== null) {
      record(property.deadline, ['kind', 'value', 'source_ref', 'evidence', 'resolver_state'], ['kind', 'value', 'source_ref', 'evidence', 'resolver_state', 'raw_proof']);
      text(property.deadline.kind, 80); text(property.deadline.value, 80); text(property.deadline.evidence, 4000, true); text(property.deadline.resolver_state, 80);
      if (Object.hasOwn(property.deadline, 'raw_proof')) {
        const proof = property.deadline.raw_proof;
        record(proof, ['raw_text', 'raw_field', 'source_adapter_id', 'source_kind', 'source_url', 'source_ref'], ['raw_text', 'raw_field', 'source_adapter_id', 'source_kind', 'source_url', 'source_ref', 'document_text', 'index_sale_date_text']);
        for (const key of ['raw_text', 'raw_field', 'source_adapter_id', 'source_kind']) text(proof[key], 80);
        text(proof.source_url, 2048);
        if (!Number.isSafeInteger(proof.source_ref)) invalid();
        if (Object.hasOwn(proof, 'document_text')) text(proof.document_text, 4000);
        if (Object.hasOwn(proof, 'index_sale_date_text')) text(proof.index_sale_date_text, 200);
      }
    }
    record(property.money, ['asking', 'our_last_offer', 'buyer_number', 'closing_costs']);
    for (const value of Object.values(property.money)) if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER)) invalid();
    const people = Object.hasOwn(property, 'people') ? list(property.people, 20) : [], personRefs = new Set();
    const sourceIndex = value => Number.isSafeInteger(value) && value >= 0 && value < sources.length;
    for (const person of people) {
      record(person, ['person_ref', 'display', 'role', 'role_source_ref', 'role_evidence']);
      text(person.person_ref, 64); text(person.display, 200);
      if (personRefs.has(person.person_ref) || !['seller', 'owner_heir', 'seller_agent', 'listing_agent', 'buyer', 'buyer_agent', 'title', 'partner', 'unknown'].includes(person.role)) invalid();
      personRefs.add(person.person_ref);
      if (!(person.role === 'unknown' && person.role_source_ref === null) && !sourceIndex(person.role_source_ref)) invalid();
      if (!(person.role === 'unknown' && person.role_evidence === '')) text(person.role_evidence, 1000);
    }
    if (Object.hasOwn(property, 'buyer_number_attribution')) {
      const attribution = property.buyer_number_attribution;
      record(attribution, ['person_ref', 'source_ref', 'evidence']); text(attribution.person_ref, 64); text(attribution.evidence, 1000);
      if (property.money.buyer_number === null || !sourceIndex(attribution.source_ref) || !people.some(person => person.person_ref === attribution.person_ref && person.role === 'buyer')) invalid();
    }
  }
  for (const event of list(snapshot.touches, 10000)) {
    record(event, ['event_id', 'canonical_ref', 'channel', 'direction', 'at', 'kind', 'speaker_role', 'source'], ['event_id', 'canonical_ref', 'channel', 'direction', 'at', 'kind', 'speaker_role', 'source', 'quote']);
    identifier(event.event_id); if (eventIds.has(event.event_id)) invalid(); eventIds.add(event.event_id);
    if (event.canonical_ref !== null) identifier(event.canonical_ref);
    if (!['sms', 'email', 'call', 'facebook', 'other'].includes(event.channel) || !['out', 'in'].includes(event.direction) || !['touch', 'reply', 'refusal'].includes(event.kind)) invalid();
    text(event.speaker_role, 80); timestamp(event.at, Math.min(exported, limit));
    record(event.source, ['file', 'line']); file(event.source.file);
    if (!Number.isSafeInteger(event.source.line) || event.source.line < 1) invalid();
    const key = JSON.stringify([event.source.file, event.source.line]);
    if (eventSources.has(key)) invalid(); eventSources.add(key);
    if (Object.hasOwn(event, 'quote')) text(event.quote, 4000);
    if (event.kind === 'refusal' && (!Object.hasOwn(event, 'quote') || event.direction !== 'in' || event.speaker_role.trim().toLowerCase() === 'us')) invalid();
  }
  const copy = JSON.parse(JSON.stringify(snapshot));
  for (const property of copy.properties) for (const contact of property.contacts) {
    const supported = Number.isSafeInteger(contact.source_ref) && contact.source_ref >= 0 && contact.source_ref < property.source_refs.length;
    if (!supported) { contact.value = null; contact.source_ref = null; }
  }
  return copy;
}
function validateFollowUpV3(snapshot, options) {
  try { return validate(snapshot, options); } catch (_) { invalid(); }
}
function deadlineResolution(property, today, clock) {
  const deadline = property.deadline, proof = deadline?.raw_proof;
  const result = { status:'UNKNOWN', resolved_iso:null, past_due:false, reason:'deadline_unproven:missing_raw_proof', today, source:null, audit:[] };
  if (!proof) return result;
  const profile = profiles.profileForSourceId(proof.source_adapter_id), source = property.source_refs[proof.source_ref];
  let url;
  try { url = new URL(proof.source_url); } catch (_) { /* Wrong origin remains an unknown row. */ }
  if (!profile || !source || proof.source_ref < 0 || timestamp(source.captured_at) > clock || profile.source_kind !== proof.source_kind ||
      !profile.parser_options?.sale_date_fields?.includes(proof.raw_field) || !profiles.sourceHostAllowed(profile, proof.source_url) ||
      !url || url.username || url.password || deadline.kind !== 'sale_date') {
    result.reason = 'deadline_unproven:forged_or_wrong_origin'; return result;
  }
  const resolved = resolveSourceSaleDate(proof);
  result.source = {source_ref:proof.source_ref, captured_at:source.captured_at, source_adapter_id:profile.source_id,
    source_kind:profile.source_kind, state:profile.state, raw_field:proof.raw_field, source_url:proof.source_url};
  result.status = resolved.status;
  result.reason = resolved.status === 'RESOLVED' ? null : 'deadline_unproven:' + resolved.reason;
  result.resolved_iso = resolved.status === 'RESOLVED' ? resolved.resolved_iso : null;
  result.past_due = resolved.status === 'RESOLVED' && resolved.resolved_iso < today;
  if (deadline.resolver_state !== resolved.status) result.audit.push({field:'resolver_state',old_value:deadline.resolver_state});
  if (resolved.status === 'RESOLVED' && deadline.value !== resolved.resolved_iso) result.audit.push({field:'value',old_value:deadline.value});
  if (deadline.source_ref !== proof.source_ref) result.audit.push({field:'source_ref',old_value:deadline.source_ref});
  return result;
}
function projectFollowUpV3(snapshot, options) {
  const input = validateFollowUpV3(snapshot, options), clock = timestamp(options.now);
  const today = options.today || dayAt(options.now, 'America/Mazatlan');
  const linked = new Map(input.properties.map(property => [property.canonical_ref, []])), unlinked = [];
  for (const event of input.touches) {
    if (!linked.has(event.canonical_ref)) unlinked.push(event);
    else if (timestamp(event.at) <= clock) linked.get(event.canonical_ref).push(event);
  }
  const rows = input.properties.map(property => {
    // Refusal is sticky; equal-time replies win over an outbound touch conservatively.
    const events = linked.get(property.canonical_ref).slice().sort((a, b) => timestamp(a.at) - timestamp(b.at) || (a.direction === 'out' ? 0 : 1) - (b.direction === 'out' ? 0 : 1) || (a.event_id < b.event_id ? -1 : a.event_id > b.event_id ? 1 : 0));
    const refusal = events.filter(event => event.kind === 'refusal').at(-1) || null;
    const dnc = property.contacts.some(contact => contact.dnc === 'yes');
    let lastReply = null, outbound = [];
    for (const event of events) {
      if (event.kind === 'reply' && event.direction === 'in') { lastReply = event; outbound = []; }
      if (event.kind === 'touch' && event.direction === 'out' && event.speaker_role === 'us') outbound.push(event);
    }
    let status, due = null;
    if (refusal) status = 'refusal_reported';
    else if (dnc) status = 'do_not_contact';
    else if (lastReply && !outbound.length) { status = 'reply_owed'; due = lastReply.at; }
    else if (!outbound.length) { status = 'first_contact_not_logged'; due = options.now; }
    else {
      const hours = outbound.length === 1 ? 24 : outbound.length === 2 ? 72 : 168;
      due = new Date(timestamp(outbound.at(-1).at) + hours * HOUR).toISOString();
      timestamp(due);
      status = timestamp(due) <= clock ? 'follow_up_due' : 'upcoming';
    }
    const deadline = deadlineResolution(property, today, clock), cadenceStatus = status;
    if (deadline.past_due && !refusal && !dnc) status = 'past_due';
    return { canonical_ref: property.canonical_ref, property, status, cadence_status:cadenceStatus, deadline_resolution:deadline, due_at: due, outbound_step: outbound.length, refusal,
      contact_commands_allowed: false, deadline_requires_resolver: property.deadline !== null, spread: null,
      spread_reason: property.money.closing_costs === null ? 'closing_costs_missing' : 'contract_price_and_cost_basis_review_required' };
  });
  return { source_kind: 'derived_assistant_follow_up_preview', exported_at: input.exported_at, rows, unlinked_events: unlinked };
}
module.exports = { validateFollowUpV3, projectFollowUpV3 };
