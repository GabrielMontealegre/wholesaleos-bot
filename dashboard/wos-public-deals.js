// wos-public-deals.js - "Best Public Deals" queue section on the main Dashboard.
// Reads/refreshes the deal-board snapshot cache (never saved leads).
'use strict';

(function () {
  var API_LATEST = '/api/dashboard/research-queue/current';
  var SNAPSHOT_TIMEOUT_MS = 20000;
  var API_RUN = '/api/dashboard/free-public-deal-board/run';
  var API_CONTACT_WORKFLOW = '/api/dashboard/free-public-deal-board/contact-workflow';
  var API_DISCOVERY_ANSWER = '/api/dashboard/free-public-deal-board/discovery-answer';
  var API_DOCUMENT_REVIEW_CLEAR = '/api/dashboard/free-public-deal-board/document-review-clear';
  var API_OFFICIAL_NOTICE_SCAN = '/api/dashboard/free-public-deal-board/official-notice/scan';
  var API_OFFICIAL_NOTICE_CONFIRM = '/api/dashboard/free-public-deal-board/official-notice/confirm';
  var API_MANUAL_EVIDENCE_UPLOAD = '/api/dashboard/free-public-deal-board/manual-evidence/upload';
  var API_MANUAL_EVIDENCE_PROPOSAL = '/api/dashboard/free-public-deal-board/manual-evidence/proposal';
  var API_MANUAL_COMP_CONFIRMATION = '/api/dashboard/free-public-deal-board/manual-evidence/comp-confirmation';
  var API_MANUAL_SUBJECT_CONFIRMATION = '/api/dashboard/free-public-deal-board/manual-evidence/subject-fact-confirmation';
  var API_PAIRING_TOKEN = '/api/auth/pairing-token';
  var API_MARKET_DEMAND_INDEX = '/api/dashboard/market-demand-index?limit=400';
  var API_COUNTY_APPRAISAL_PREVIEW = '/api/dashboard/research-queue/county-appraisal-preview';
  var API_COUNTY_APPRAISAL_AUDIT = '/api/dashboard/research-queue/county-appraisal-audit?county=Ellis&state=TX';
  var API_COUNTY_APPRAISAL_STAGE = '/api/dashboard/research-queue/county-appraisal-stage';
  var API_COUNTY_PARCEL_SYNC = '/api/dashboard/research-queue/county-parcel-sync';
  var LOCAL_HELPER = 'http://127.0.0.1:8797';
  var SUPPORTED_HELPER_PROTOCOLS = [1];
  var lastData = null;
  var snapshotControllers = new Set();
  var dealGlossary = [];
  var lastNote = '';
  var pendingRequestId = 0;
  var activeRequestId = 0;
  var snapshotWatchdogTimer = null;
  var snapshotMountId = 0;
  var snapshotWatchdogEnabled = true;
  var marketDemandFetchInFlight = false;
  var marketDemandData = null;
  var countyCoverageData = null;
  var countyCoverageError = '';
  var countyAuditData = null;
  var countyAuditError = '';
  var countyAuditDetail = null;
  var manualEvidenceObjectUrls = [];
  var localHelperState = { running: false, paired: false, capture_running: false, checked: false, helper_build: '', helper_protocol_version: null, subject_facts_supported: false, sold_comps_supported: false };
  var localCaptureResults = {};
  var dataByMarket = {};
  var MARKET_PRESETS = [
    { key: 'dallas', label: 'Dallas County, TX', city: 'Dallas', county: 'Dallas', state: 'TX' },
    { key: 'san_antonio', label: 'San Antonio / Bexar, TX', city: 'San Antonio', county: 'Bexar', state: 'TX' },
    { key: 'detroit', label: 'Detroit / Wayne, MI', city: 'Detroit', county: 'Wayne', state: 'MI' },
    { key: 'san_diego', label: 'San Diego County, CA', city: 'San Diego', county: 'San Diego', state: 'CA' },
    { key: 'los_angeles', label: 'Los Angeles County, CA', city: 'Los Angeles', county: 'Los Angeles', state: 'CA' },
    { key: 'houston', label: 'Houston / Harris, TX (proof lane)', city: 'Houston', county: 'Harris', state: 'TX' }
  ].concat(Array.isArray(window.WOSSourceMarketProfiles) ? window.WOSSourceMarketProfiles : []);
  var selectedMarketKey = readStoredMarketKey();

  function readStoredMarketKey() {
    try {
      var stored = window.localStorage && window.localStorage.getItem('wos_public_deals_market');
      if (MARKET_PRESETS.some(function (market) { return market.key === stored; })) return stored;
    } catch (_) { /* local storage unavailable */ }
    return 'dallas';
  }

  function selectedMarket() {
    return MARKET_PRESETS.find(function (market) { return market.key === selectedMarketKey; }) || MARKET_PRESETS[0];
  }

  function selectedMarketLabel() {
    return selectedMarket().label;
  }

  function reviewOnlyMarket() { return selectedMarket().review_only === true; }

  function syncMarketControls(section) {
    var reviewOnly = reviewOnlyMarket();
    var run = section.querySelector('#wos-public-deals-run');
    var auto = section.querySelector('#wos-public-deals-auto');
    if (run) run.hidden = reviewOnly;
    if (auto && auto.closest('label')) auto.closest('label').style.display = reviewOnly ? 'none' : 'flex';
    var note = section.querySelector('[data-source-market-status]');
    if (note) {
      note.hidden = !reviewOnly;
      var text = reviewOnly ? 'Source review pending. Read-only market.' : '';
      if (note.textContent !== text) note.textContent = text;
    }
  }

  function sourceProfileReviewHtml(data) {
    var profile = data && data.source_profile_review, selected = selectedMarket();
    var rows = profile && profile.source_profiles;
    var valid = profile && profile.version === 1 && profile.review_only === true && profile.metadata_only === true &&
      profile.not_lead_evidence === true && profile.not_contact_permission === true &&
      profile.market && ['city','county','state'].every(function (key) { return profile.market[key] === selected[key]; }) &&
      Array.isArray(rows) && rows.length === selected.source_ids.length && new Set(rows.map(function (row) { return row && row.source_id; })).size === rows.length &&
      rows.every(function (row) {
        if (!row || selected.source_ids.indexOf(row.source_id) < 0 || row.enabled !== false || row.runnable !== false || row.auto_select !== false || row.should_ingest !== false) return false;
        try { var url = new URL(row.source_url); return url.protocol === 'https:' && !url.username && !url.password && typeof row.source_name === 'string'; } catch (_) { return false; }
      });
    if (!valid) return '<p role="status">Source profile review unavailable. Collection remains unavailable here.</p>';
    var access = {open:'Previously recorded open access',login:'Operator sign-in required',captcha:'Operator verification required',forbidden:'Access restricted'};
    return '<section data-source-profile-review style="min-width:0;overflow-wrap:anywhere"><h3 style="font-size:16px;margin:4px 0 8px">' + esc(selected.label) + '</h3><p style="font-size:12px">Live source access: not checked. Sources are not enabled.</p>' + rows.map(function (row) {
      var checked = typeof row.source_checked_at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.source_checked_at) ? row.source_checked_at : '';
      var date = checked ? new Date(checked + 'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}) : 'Not recorded';
      return '<article data-source-profile="' + esc(row.source_id) + '" style="padding:12px 0;border-top:1px solid #d1d5db"><h4 style="font-size:14px;margin:0 0 4px">' + esc(row.source_name) + '</h4><p style="font-size:12px;margin:4px 0">' + esc(access[row.access] || 'Access not reviewed') + '. Saved review: ' + esc(date) + '.</p><p style="font-size:12px;margin:4px 0">' + esc(row.manual_reason || 'Source not enabled.') + '</p><a href="' + esc(row.source_url) + '" target="_blank" rel="noopener noreferrer" style="display:inline-flex;align-items:center;gap:6px;min-height:44px;max-width:100%;font-size:13px" title="Open the recorded source index"><img src="/dashboard/workspace/vendor/lucide-1.60.0/arrow-up-right.svg" width="18" height="18" alt="" aria-hidden="true" style="filter:brightness(0) invert(.7)">Source index</a></article>';
    }).join('') + '</section>';
  }

  function selectedMarketStoreKey() {
    var market = selectedMarket();
    return [market.city, market.county, market.state].map(function (value) {
      return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
    }).join('|');
  }

  function latestUrl() {
    var market = selectedMarket();
    return API_LATEST + '?city=' + encodeURIComponent(market.city) +
      '&county=' + encodeURIComponent(market.county) + '&state=' + encodeURIComponent(market.state);
  }

  function storeSelectedMarket(key) {
    selectedMarketKey = MARKET_PRESETS.some(function (market) { return market.key === key; }) ? key : 'dallas';
    try {
      if (window.localStorage) window.localStorage.setItem('wos_public_deals_market', selectedMarketKey);
    } catch (_) { /* local storage unavailable */ }
  }

  function headers() {
    return { 'Content-Type': 'application/json' };
  }

  function authHeaders() {
    return {};
  }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function link(label, url) {
    if (!url) return '';
    return '<a href="' + esc(url) + '" target="_blank" rel="noopener" style="color:#2563eb;text-decoration:underline;margin-right:8px;">' + esc(label) + '</a>';
  }

  function addressSearchLinks(address) {
    var value = String(address || '').trim();
    if (!value) return [];
    var encoded = encodeURIComponent(value);
    var map = 'https://www.google.com/maps/search/?api=1&query=' + encoded;
    return [
      { label: 'Zillow subject search', url: 'https://www.zillow.com/homes/' + encoded + '_rb/' },
      { label: 'Redfin subject search', url: 'https://www.redfin.com/search?q=' + encoded },
      { label: 'Realtor.com subject search', url: 'https://www.realtor.com/realestateandhomes-search/' + encoded },
      { label: 'Google Maps', url: map },
      { label: 'Street View', url: map }
    ];
  }

  function chip(label, value, color) {
    return '<span style="display:inline-block;margin:2px 6px 2px 0;padding:3px 10px;border-radius:12px;background:' + (color || '#eef2ff') + ';color:#111;font-size:12px;font-weight:600;">' + esc(label) + ': ' + esc(value) + '</span>';
  }

  function statusColor(status) {
    if (status === 'CALL_READY') return '#bbf7d0';
    if (status === 'OUTREACH_READY') return '#bfdbfe';
    if (status === 'MAIL_READY') return '#ccfbf1';
    if (/BLOCKED/.test(status || '')) return '#fecaca';
    return '#e5e7eb';
  }

  function rowStateColor(status) {
    if (status === 'CALL_READY') return '#bbf7d0';
    if (status === 'OUTREACH_READY') return '#bfdbfe';
    if (status === 'MAIL_READY') return '#ccfbf1';
    if (status === 'NEEDS_CONTACT_SEARCH') return '#e0f2fe';
    if (status === 'NEEDS_SKIP_TRACE') return '#fed7aa';
    if (status === 'NEEDS_COMPS') return '#fde68a';
    if (status === 'TITLE_NEEDED') return '#ddd6fe';
    if (status === 'CLOSED_NOT_INTERESTED') return '#e5e7eb';
    return '#e5e7eb';
  }

  function safeArray(value) {
    return Array.isArray(value) ? value : [];
  }

  function lifecycleChip(row) {
    var state = row && row.lifecycle_status;
    if (!state || !state.status) return '';
    var color = state.quarantined ? '#fecaca' : state.status === 'FRESH' ? '#bbf7d0' : '#e5e7eb';
    return ' <span title="' + esc(state.reason_text || '') + '" style="font-weight:600;font-size:11px;padding:2px 8px;border-radius:10px;background:' + color + ';color:#111827;">' + esc(state.status) + '</span>';
  }

  function ledgerList(row) {
    var ledger = row && row.enrichment_ledger;
    var attempts = safeArray(ledger && ledger.attempts).slice(-5).reverse();
    if (!attempts.length) return '';
    return '<details style="margin-top:4px;font-size:11px;color:#374151;"><summary style="cursor:pointer;color:#2563eb;">What we tried (' + esc(String(safeArray(ledger.attempts).length)) + ')</summary>' +
      '<ul style="margin:4px 0 0 18px;padding:0;">' +
      attempts.map(function (attempt) {
        return '<li>' + esc(attempt.lane || 'lane') + ' - ' + esc(attempt.outcome || 'UNKNOWN') +
          ' - ' + esc(attempt.reason_code || '') + ' - $' + esc(String(attempt.cost_usd == null ? 0 : attempt.cost_usd)) + '</li>';
      }).join('') + '</ul></details>';
  }

  function localDateIso() {
    var today = new Date();
    return today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
  }

  function saleDateInfo(row) {
    var iso = String(row && row.sale_date_iso || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return { iso: '', passed: false, days: null };
    var today = localDateIso();
    var days = Math.round((Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) -
      Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, Number(today.slice(8, 10)))) / 86400000);
    return { iso: iso, passed: iso < today, days: days };
  }

  function saleDateBadge(row) {
    var info = saleDateInfo(row);
    if (!info.iso) return '';
    if (info.passed) return ' <span style="font-weight:600;font-size:11px;padding:2px 8px;border-radius:10px;background:#fecaca;color:#991b1b;">Sale date passed - verify status</span>';
    var label = row.sale_date_or_event_date || info.iso;
    return ' <span style="font-weight:600;font-size:11px;padding:2px 8px;border-radius:10px;background:#dbeafe;color:#1e3a8a;">Sale: ' + esc(label) + ' (in ' + esc(info.days) + ' days)</span>';
  }

  function currentPage() {
    return (window.APP && window.APP.page) || '';
  }

  function marketSelectHtml() {
    return '<div style="min-width:0;max-width:100%"><label style="font-size:12px;color:#374151;display:flex;align-items:center;gap:6px;white-space:nowrap;max-width:100%;">Market ' +
      '<select id="wos-public-deals-market" style="border:1px solid #cbd5e1;border-radius:7px;padding:6px 8px;background:#fff;color:#111827;font-size:12px;min-width:0;max-width:100%;min-height:44px">' +
      MARKET_PRESETS.map(function (market) {
        var label = market.review_only === true ? market.city + ' / ' + market.county : market.label;
        return '<option value="' + esc(market.key) + '"' + (market.key === selectedMarketKey ? ' selected' : '') + '>' + esc(label) + '</option>';
      }).join('') + '</select></label><p data-source-market-status hidden style="font-size:12px;margin:4px 0;white-space:normal">Source review pending. Read-only market.</p></div>';
  }

  function contactWorkflowControl(row) {
    var attempts = safeArray(row.contact_workflow_attempts);
    var lastAttempt = row.contact_workflow_outcome ? '<div style="font-size:11px;color:#374151;margin-top:6px;">Last contact attempt: <b>' +
      esc(String(row.contact_workflow_outcome || '').replace(/_/g, ' ')) + '</b>' +
      (row.contact_workflow_at ? ' at ' + esc(row.contact_workflow_at) : '') +
      (attempts.length ? ' (' + esc(String(attempts.length)) + ' attempts)' : '') + '</div>' : '';
    if (row.row_state === 'CLOSED_NOT_INTERESTED') {
      return '<div style="font-size:11px;color:#374151;margin-top:6px;padding:6px 8px;border:1px solid #d1d5db;border-radius:7px;background:#f9fafb;">' +
        'Closed: <b>not interested</b>' + (row.contact_workflow_at ? ' at ' + esc(row.contact_workflow_at) : '') + '</div>';
    }
    if (row.contact_workflow_complete === true) {
      return '<div style="font-size:11px;color:#065f46;margin-top:6px;padding:6px 8px;border:1px solid #bbf7d0;border-radius:7px;background:#f0fdf4;">' +
        'Contact recorded: <b>' + esc(String(row.contact_workflow_outcome || 'contacted').replace(/_/g, ' ')) + '</b>' +
        (row.contact_workflow_at ? ' at ' + esc(row.contact_workflow_at) : '') +
        (attempts.length ? ' (' + esc(String(attempts.length)) + ' attempts)' : '') + '</div>';
    }
    if (['CALL_READY', 'OUTREACH_READY', 'MAIL_READY'].indexOf(row.row_state) === -1) return lastAttempt;
    return lastAttempt + '<div class="wos-contact-workflow" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:7px;padding:7px 8px;border:1px solid #bfdbfe;border-radius:7px;background:#eff6ff;">' +
      '<label style="font-size:11px;color:#1e3a8a;font-weight:600;">Contact outcome ' +
      '<select class="wos-contact-outcome" style="margin-left:4px;border:1px solid #93c5fd;border-radius:6px;padding:5px 7px;background:#fff;color:#111827;font-size:11px;">' +
      '<option value="">Select outcome</option><option value="reached">Reached</option><option value="left_message">Left message</option>' +
      '<option value="wrong_number">Wrong number</option><option value="not_interested">Not interested</option><option value="follow_up">Follow up</option>' +
      '</select></label>' +
      '<button type="button" class="wos-contact-save" style="padding:5px 9px;border-radius:6px;border:1px solid #2563eb;background:#2563eb;color:#fff;font-size:11px;font-weight:600;cursor:pointer;">Mark contacted</button>' +
      '<span class="wos-contact-message" style="font-size:11px;color:#6b7280;">Nothing changes until you save an outcome.</span></div>';
  }

  function routeInvalidated(row, route) {
    if (route && route.operator_disproved === true) return true;
    if (safeArray(route && route.risk_flags).indexOf('OPERATOR_WRONG_NUMBER_REPORTED') !== -1) return true;
    var value = String(route && route.value || '').trim();
    return Boolean(value && safeArray(row && row.contact_workflow_invalidated_routes).some(function (item) {
      return String(item && item.value || '').trim() === value;
    }));
  }

  function contactRouteName(route) {
    return route.contact_name || route.person_name || route.entity_name || route.owner_name ||
      route.taxpayer_name || route.source_stated_name || 'Not stated by source';
  }

  function contactRouteLine(row, route, sellerEligible) {
    var value = String(route.value || '').trim();
    var role = route.role || 'unknown';
    var checked = route.last_checked_at || route.source_last_checked_at || route.checked_at ||
      row.source_last_checked_at || row.last_checked_at || 'Not recorded';
    var controls = '';
    if (sellerEligible && route.route_kind === 'phone' && !enhancedSourceContact(row)) {
      controls = ' <a class="wos-seller-call" href="tel:' + esc(value) + '" style="font-size:11px;font-weight:700;color:#065f46;">Call seller</a>' +
        ' <button type="button" class="wos-copy-seller-number" data-contact-value="' + esc(value) + '" style="padding:2px 6px;border:1px solid #86efac;border-radius:5px;background:#f0fdf4;color:#065f46;font-size:10px;cursor:pointer;">Copy number</button>';
    }
    return '<div class="wos-contact-route" data-contact-role="' + esc(role) + '" data-contact-eligibility="' + esc(route.seller_contact_eligibility || 'RESEARCH_ONLY') + '" style="font-size:11px;margin-top:5px;padding:6px 8px;border:1px solid ' + (sellerEligible ? '#86efac' : '#fde68a') + ';border-radius:6px;background:' + (sellerEligible ? '#f0fdf4' : '#fffbeb') + ';">' +
      '<div><b>' + esc(value) + '</b>' + controls + '</div>' +
      '<div>Person/entity: <b>' + esc(contactRouteName(route)) + '</b> | Role: <b>' + esc(String(role).replace(/_/g, ' ')) + '</b> | Eligibility: <b>' + esc(route.seller_contact_eligibility || 'RESEARCH_ONLY') + '</b></div>' +
      '<div>Evidence: ' + esc(route.evidence_text || 'Not recorded') + ' ' + link('contact proof', route.source_url) + '</div>' +
      '<div>Last checked: ' + esc(checked) + (route.seller_contact_eligibility_reason ? ' | ' + esc(route.seller_contact_eligibility_reason) : '') + '</div>' +
      '</div>';
  }

  function contactRoutesHtml(row) {
    var routes = safeArray(row && row.free_contact_routes).filter(function (route) {
      return route && route.value && !routeInvalidated(row, route);
    });
    if (!routes.length) return '';
    var eligible = routes.filter(function (route) { return route.seller_contact_eligibility === 'SELLER_CONTACT_ELIGIBLE'; });
    var research = routes.filter(function (route) { return route.seller_contact_eligibility !== 'SELLER_CONTACT_ELIGIBLE'; });
    var html = '';
    if (eligible.length) {
      html += '<div class="wos-seller-contact-routes" style="margin-top:6px;"><div style="font-size:12px;font-weight:700;color:#065f46;">Seller contact routes</div>' +
        eligible.map(function (route) { return contactRouteLine(row, route, true); }).join('') + '</div>';
    }
    if (research.length) {
      html += '<div class="wos-research-contact-routes" style="margin-top:6px;"><div style="font-size:12px;font-weight:700;color:#92400e;">Research contacts - not the seller</div>' +
        research.map(function (route) { return contactRouteLine(row, route, false); }).join('') + '</div>';
    }
    return html;
  }

  function phoneReadinessHtml(row) {
    var routes = safeArray(row && row.free_contact_routes).filter(function (route) {
      return route && route.route_kind === 'phone' && route.value && !routeInvalidated(row, route);
    });
    var sellerPhone = routes.find(function (route) {
      return route.seller_contact_eligibility === 'SELLER_CONTACT_ELIGIBLE';
    });
    var lifecycle = row && row.lifecycle_status || {};
    if (sellerPhone && lifecycle.quarantined === true) {
      return '<div class="wos-phone-readiness" style="font-size:12px;margin-top:5px;padding:6px 8px;border:1px solid #fca5a5;border-radius:6px;background:#fef2f2;color:#991b1b;"><b>Phone found, but do not call yet.</b> The seller phone has source proof, but the lead date or current status is still unverified.</div>';
    }
    if (sellerPhone) {
      return '<div class="wos-phone-readiness" style="font-size:12px;margin-top:5px;padding:6px 8px;border:1px solid #86efac;border-radius:6px;background:#f0fdf4;color:#065f46;"><b>Verified seller phone available.</b> Review the linked phone evidence before calling.</div>';
    }
    if (routes.length) {
      return '<div class="wos-phone-readiness" style="font-size:12px;margin-top:5px;padding:6px 8px;border:1px solid #fde68a;border-radius:6px;background:#fffbeb;color:#92400e;"><b>Phone candidate found, but it is not call-ready.</b> The source does not prove that this number reaches the owner or occupant.</div>';
    }
    return '<div class="wos-phone-readiness" style="font-size:12px;margin-top:5px;color:#6b7280;"><b>No seller-eligible phone found.</b> Email is optional and is not required for this workflow.</div>';
  }

  function documentReviewItem(item) {
    var docUrl = item && item.document_url || '';
    return '<div class="wos-document-review-item" data-queue-key="' + esc(item.queue_key || '') + '" data-document-url="' + esc(docUrl) + '" style="border:1px solid #fecaca;border-radius:10px;padding:10px 12px;margin-bottom:8px;background:#fff;">' +
      '<div style="font-weight:700;font-size:13px;margin-bottom:3px;">' + esc(item.queue_key || 'document review') + ' <span style="font-weight:600;font-size:11px;padding:2px 8px;border-radius:10px;background:#fee2e2;">Terminal review</span></div>' +
      '<div style="font-size:12px;color:#374151;">' +
        (item.market && item.market.county ? esc(item.market.county) + ' County, ' : '') +
        (item.market && item.market.state ? esc(item.market.state) : '') +
        ' - ' + link('Open document', docUrl) + '</div>' +
      '<div style="font-size:12px;margin-top:3px;color:#374151;">Reason: <b>' + esc(item.latest_reason_code || '') + '</b>' +
        (item.latest_reason_text ? ' - ' + esc(item.latest_reason_text) : '') + '</div>' +
      '<div style="font-size:11px;color:#6b7280;margin-top:4px;">This is read-only until you click Mark reviewed. It only clears the terminal review flag for this document URL.</div>' +
      '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:7px;">' +
        '<button type="button" class="wos-document-review-clear" style="padding:5px 9px;border-radius:6px;border:1px solid #dc2626;background:#dc2626;color:#fff;font-size:11px;font-weight:600;cursor:pointer;">Mark reviewed</button>' +
        '<span class="wos-document-review-message" style="font-size:11px;color:#6b7280;">Nothing changes until you click.</span>' +
      '</div>' +
      '</div>';
  }

  function documentReviewPanel(data) {
    var review = data && data.document_reextraction_terminal_review || {};
    var items = safeArray(review.items);
    var body = items.length
      ? items.map(documentReviewItem).join('')
      : '<div style="font-size:12px;color:#6b7280;">No terminal document reviews right now.</div>';
    return panelBox('Documents Needing Review <span style="font-weight:600;font-size:11px;padding:2px 8px;border-radius:10px;background:#fecaca;">' + esc(review.total_count || 0) + '</span>',
      'Read-only terminal review queue from stored source documents. This does nothing until clicked.',
      body,
      '#fca5a5');
  }

  function afterSalePanel(data) {
    var items = safeArray(data && data.post_sale_candidates);
    var visible = items.slice(0, 20);
    var total = Number(data && data.post_sale_candidate_total) || items.length;
    var invalidated = Math.max(0, Number(data && data.post_sale_invalidated) || 0);
    var body = visible.length ? visible.map(function (item) {
      var url = String(item.source_url || '');
      var sourceLink = /^https:\/\//i.test(url) ? link('Official source', url) : 'Official source link unavailable';
      return '<div style="border-top:1px solid #e5e7eb;padding:8px 0;font-size:12px;">' +
        '<div style="font-weight:600;color:#111827;">' + esc(item.property_address || 'Property address not established') + '</div>' +
        '<div style="color:#374151;">Scheduled sale: ' + esc(item.sale_date || 'Date unresolved') +
        ' · Outcome unknown — the sale may have been postponed, cancelled or completed.</div>' +
        '<div>' + sourceLink + '</div>' +
        '<div style="color:#6b7280;">Next: check for a newer notice, recorded deed, or current owner record.</div>' +
        '</div>';
    }).join('') : '<div style="font-size:12px;color:#6b7280;">No past-sale notices have been retained for this market yet.</div>';
    if (total > visible.length) body += '<div style="font-size:11px;color:#6b7280;">Showing ' + esc(visible.length) + ' of ' + esc(total) + ' retained notices.</div>';
    body += '<div style="font-size:11px;color:#6b7280;">Excluded after proof review: ' + esc(invalidated) + '</div>';
    return panelBox('After the sale · ' + esc(total),
      'Separate from active leads. A passed date does not prove a completed sale or a current owner.', body, '#d1d5db');
  }

  var MANUAL_EVIDENCE_SLOTS = [
    { key: 'subject_property', label: '1. Subject property', sources: ['Zillow', 'Redfin', 'Realtor.com', 'Google Maps'] },
    { key: 'sold_comp', label: '2. Sold comp', sources: ['Zillow sold result', 'Redfin sold result', 'Realtor.com sold result', 'County sales record'] },
    { key: 'county_appraisal_record', label: '3. County appraisal record', sources: ['County appraisal district', 'County parcel record'] },
    { key: 'auction_status', label: '4. Auction / sale status', sources: ['County auction page', 'Official source document'] },
    { key: 'skip_trace', label: '5. Phone / skip-trace evidence', sources: ['CyberBackgroundChecks', 'Official public contact page', 'Public search result'] }
  ];

  var MANUAL_FIELD_LABELS = {
    normalized_address: 'Address', property_kind: 'Property type', beds: 'Beds', baths: 'Baths', sqft: 'Sqft', year_built: 'Year built',
    lot_size: 'Lot size', latitude: 'Latitude', longitude: 'Longitude',
    public_estimate: 'Provider estimate (clue only; not a sold comp)', zestimate: 'Zestimate clue (not a sold comp)', list_price: 'List price clue', asking_price: 'Asking price clue', source_url: 'Source URL', comp_address: 'Comp address', parcel_id: 'Parcel / APN',
    sold_status: 'Sold status', sold_price: 'Sold price', sold_date: 'Sold date', similarity_basis: 'Similarity basis', land_use: 'Land use',
    distance_miles: 'Distance miles', owner_name: 'Possible owner name', taxpayer_name: 'Taxpayer name', assessed_value: 'Assessed value clue',
    tax_value: 'Tax value clue', sale_date: 'Sale date', status: 'Sale status', minimum_bid: 'Minimum bid clue',
    redemption_amount: 'Redemption amount clue', contact_value: 'Phone number or optional outreach link', contact_route_kind: 'Contact type',
    contact_classification: 'Who this may reach', seller_owner_confirmed: 'I confirmed this is the owner / seller'
  };

  function manualFieldInput(item, key) {
    var value = item && item.fields && item.fields[key];
    var propertyNumeric = ['beds', 'baths', 'sqft', 'year_built', 'lot_size'].indexOf(key) !== -1;
    var impossibleZero = propertyNumeric && (value === null || value === undefined || value === '' ||
      !Number.isFinite(Number(String(value).replace(/[^0-9.-]/g, ''))) || Number(String(value).replace(/[^0-9.-]/g, '')) <= 0);
    var base = 'class="wos-manual-field" data-field="' + esc(key) + '" style="width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:6px;padding:5px 7px;background:#fff;color:#111827;font-size:11px;"';
    if (key === 'seller_owner_confirmed') {
      return '<label style="display:flex;align-items:center;gap:6px;font-size:11px;color:#374151;"><input type="checkbox" ' + base + (value === true ? ' checked' : '') + '> ' + esc(MANUAL_FIELD_LABELS[key]) + '</label>';
    }
    if (key === 'contact_classification') {
      var choices = [
        ['unknown_unverified_contact', 'Unknown / unverified contact'],
        ['possible_owner_contact', 'Possible owner contact'],
        ['possible_household_or_relative_contact', 'Possible household / relative'],
        ['trustee_servicer_or_attorney_contact', 'Trustee / servicer / attorney']
      ];
      return '<label style="font-size:10px;color:#6b7280;">' + esc(MANUAL_FIELD_LABELS[key]) + '<select ' + base + '>' + choices.map(function (choice) {
        return '<option value="' + esc(choice[0]) + '"' + (String(value || 'unknown_unverified_contact') === choice[0] ? ' selected' : '') + '>' + esc(choice[1]) + '</option>';
      }).join('') + '</select></label>';
    }
    if (key === 'contact_route_kind') {
      return '<label style="font-size:10px;color:#6b7280;">' + esc(MANUAL_FIELD_LABELS[key]) + '<select ' + base + '>' +
        ['phone', 'email', 'form', 'reply_link'].map(function (choice) { return '<option value="' + choice + '"' + (String(value || '') === choice ? ' selected' : '') + '>' + esc(choice.replace(/_/g, ' ')) + '</option>'; }).join('') +
        '</select></label>';
    }
    return '<label style="font-size:10px;color:#6b7280;">' + esc(MANUAL_FIELD_LABELS[key] || key.replace(/_/g, ' ')) +
      '<input type="text" ' + base + ' value="' + esc(impossibleZero ? '' : value || '') + '"' + (impossibleZero ? ' placeholder="Unknown"' : '') + '></label>';
  }

  function manualEvidenceItem(item, evaluation) {
    var keys = Object.keys(MANUAL_FIELD_LABELS).filter(function (key) {
      if (item.evidence_type === 'sold_comp') return ['comp_address', 'parcel_id', 'sold_status', 'sold_price', 'sold_date', 'source_url', 'similarity_basis', 'land_use', 'property_kind', 'distance_miles', 'latitude', 'longitude', 'beds', 'baths', 'sqft', 'year_built', 'lot_size'].indexOf(key) !== -1;
      if (item.evidence_type === 'skip_trace') return ['normalized_address', 'owner_name', 'contact_value', 'contact_route_kind', 'contact_classification', 'seller_owner_confirmed', 'source_url'].indexOf(key) !== -1;
      if (item.evidence_type === 'county_appraisal_record') return ['normalized_address', 'owner_name', 'taxpayer_name', 'parcel_id', 'assessed_value', 'tax_value', 'year_built', 'land_use', 'source_url'].indexOf(key) !== -1;
      if (item.evidence_type === 'auction_status') return ['normalized_address', 'sale_date', 'status', 'minimum_bid', 'redemption_amount', 'source_url'].indexOf(key) !== -1;
      return ['normalized_address', 'property_kind', 'beds', 'baths', 'sqft', 'year_built', 'lot_size', 'latitude', 'longitude', 'public_estimate', 'zestimate', 'list_price', 'asking_price', 'source_url'].indexOf(key) !== -1;
    });
    var conflicts = safeArray(item.conflicts);
    var screenshotUrl = /^\/api\/dashboard\/free-public-deal-board\/manual-evidence\/screenshot\/[0-9a-f-]{36}$/i.test(String(item.screenshot_url || '')) ? item.screenshot_url : '';
    var sourceUrl = String(item.fields && item.fields.source_url || '');
    var sourceLink = /^https:\/\/(?:[a-z0-9-]+\.)?(?:zillow|redfin|realtor)\.com\//i.test(sourceUrl)
      ? '<div style="font-size:10px;margin-top:4px;">' + link('Open captured source page', sourceUrl) + '</div>' : '';
    var evaluatedComp = item.evidence_type === 'sold_comp' ? safeArray(evaluation && evaluation.comp_grid_comps).find(function (comp) {
      return String(comp && comp.screenshot_id || '') === String(item.screenshot_id || '');
    }) : null;
    var compVerdict = evaluatedComp
      ? '<div style="font-size:10px;margin-top:5px;color:' + (evaluatedComp.rejected_reason ? '#991b1b' : '#166534') + ';"><b>Strict-grid verdict:</b> ' +
        esc(evaluatedComp.rejected_reason ? String(evaluatedComp.rejected_reason).replace(/_/g, ' ') : 'accepted after explicit confirmation') + '</div>'
      : '';
    var subjectOnly = item.evidence_type === 'subject_property';
    return '<div class="wos-manual-proposal" data-evidence-id="' + esc(item.evidence_id || '') + '" data-evidence-type="' + esc(item.evidence_type || '') + '" style="border:1px solid ' + (item.operator_confirmed ? '#86efac' : '#fcd34d') + ';border-radius:7px;padding:8px;margin-top:7px;background:' + (item.operator_confirmed ? '#f0fdf4' : '#fffbeb') + ';">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;"><b style="font-size:11px;">' + esc(String(item.evidence_type || '').replace(/_/g, ' ')) + ' from ' + esc(item.source_name || 'screenshot') + '</b>' +
      '<span style="font-size:10px;padding:2px 7px;border-radius:9px;background:' + (item.operator_confirmed ? '#bbf7d0' : '#fde68a') + ';">' + (item.operator_confirmed ? 'CONFIRMED' : 'UNCONFIRMED OCR PROPOSAL') + '</span></div>' +
      '<div style="font-size:10px;color:#6b7280;margin-top:3px;">Captured ' + esc(item.captured_at || '') + ' - screenshot ' + esc(item.screenshot_id || '') + '</div>' +
      (screenshotUrl ? '<img class="wos-evidence-image" data-screenshot-url="' + esc(screenshotUrl) + '" alt="Captured evidence region" loading="lazy" style="display:block;max-width:min(100%,520px);max-height:300px;object-fit:contain;margin-top:7px;border:1px solid #d1d5db;border-radius:4px;background:#fff;">' : '') + sourceLink +
      compVerdict + (conflicts.length ? '<div style="font-size:11px;color:#991b1b;margin-top:5px;"><b>Conflict - no overwrite:</b> ' + conflicts.map(function (conflict) { return esc(conflict.field + ': official "' + conflict.official_value + '" vs screenshot "' + conflict.screenshot_value + '"'); }).join(' | ') + '</div>' : '') +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:6px;margin-top:7px;">' + keys.map(function (key) { return manualFieldInput(item, key); }).join('') + '</div>' +
      '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:7px;"><button type="button" class="wos-manual-confirm" style="padding:5px 9px;border-radius:6px;border:1px solid #047857;background:#047857;color:#fff;font-size:11px;font-weight:700;cursor:pointer;">' + (subjectOnly ? 'Save proposed fields' : item.operator_confirmed ? 'Update confirmed evidence' : 'Confirm these fields') + '</button>' +
      (item.evidence_type === 'sold_comp' && item.operator_confirmed ? '<button type="button" class="wos-manual-unconfirm" style="padding:5px 9px;border-radius:6px;border:1px solid #b91c1c;background:#fff;color:#b91c1c;font-size:11px;font-weight:700;cursor:pointer;">Remove confirmation</button>' : '') +
      '<span class="wos-manual-proposal-message" style="font-size:10px;color:#6b7280;">Nothing counts until you confirm.</span></div></div>';
  }

  function subjectFactsPanel(proposals, evaluation) {
    var definitions = [
      { attribute: 'living_area', label: 'Living area', fields: ['sqft'] },
      { attribute: 'bedrooms', label: 'Bedrooms', fields: ['beds'] },
      { attribute: 'bathrooms', label: 'Bathrooms', fields: ['baths'] },
      { attribute: 'year_built', label: 'Year built', fields: ['year_built'] },
      { attribute: 'lot_size', label: 'Lot size', fields: ['lot_size'] },
      { attribute: 'property_type', label: 'Property type', fields: ['property_kind'] },
      { attribute: 'coordinates', label: 'Coordinates', fields: ['latitude', 'longitude'] }
    ];
    var readiness = evaluation && evaluation.subject_grid_readiness || {};
    var readyByName = {};
    safeArray(readiness.attributes).forEach(function (entry) { readyByName[entry.attribute] = entry.status === 'READY'; });
    var subjects = safeArray(proposals).filter(function (item) { return item.evidence_type === 'subject_property'; });
    function proposedField(name) {
      for (var index = subjects.length - 1; index >= 0; index -= 1) {
        var candidate = subjects[index];
        if (candidate.fields && candidate.fields[name] !== null && candidate.fields[name] !== undefined && candidate.fields[name] !== '') {
          return { item: candidate, value: candidate.fields[name] };
        }
      }
      return null;
    }
    var rows = definitions.map(function (definition) {
      var values = definition.fields.map(function (name) { return { name: name, proposal: proposedField(name) }; }).filter(function (entry) { return entry.proposal; });
      var allConfirmed = values.length === definition.fields.length && values.every(function (entry) {
        var record = entry.proposal.item.field_confirmations && entry.proposal.item.field_confirmations[entry.name];
        return record && record.confirmed === true && record.confirmed_by && record.confirmed_at;
      });
      var status = readyByName[definition.attribute] ? 'READY' : values.length ? 'PROPOSED-UNCONFIRMED' : 'MISSING';
      var details = values.map(function (entry) {
        var proposal = entry.proposal;
        var confirmation = proposal.item.field_confirmations && proposal.item.field_confirmations[entry.name];
        var confirmed = confirmation && confirmation.confirmed === true && confirmation.confirmed_by && confirmation.confirmed_at;
        var numericValue = Number(String(proposal.value == null ? '' : proposal.value).replace(/[^0-9.-]/g, ''));
        var impossibleZero = ['sqft', 'beds', 'baths', 'year_built', 'lot_size'].indexOf(entry.name) !== -1 && (!Number.isFinite(numericValue) || numericValue <= 0);
        var screenshot = proposal.item.screenshot_url || '';
        return '<div style="margin-top:4px;"><b>' + esc(entry.name.replace(/_/g, ' ')) + ':</b> ' + esc(impossibleZero ? 'Unknown' : proposal.value) +
          (screenshot ? ' <a href="' + esc(screenshot) + '" target="_blank" rel="noopener">view screenshot</a>' : '') +
          ' <button type="button" class="wos-subject-field-confirm" data-evidence-id="' + esc(proposal.item.evidence_id || '') + '" data-field-name="' + esc(entry.name) + '" data-confirmed="' + (confirmed ? 'false' : 'true') + '"' + (impossibleZero && !confirmed ? ' disabled title="A zero or invalid property measurement cannot be confirmed as a real fact."' : '') + ' style="padding:3px 7px;border-radius:5px;border:1px solid ' + (confirmed ? '#b91c1c' : '#047857') + ';background:#fff;color:' + (confirmed ? '#b91c1c' : '#047857') + ';font-size:10px;font-weight:700;cursor:' + (impossibleZero && !confirmed ? 'not-allowed' : 'pointer') + ';">' + (confirmed ? 'Un-confirm' : 'Confirm') + '</button></div>';
      }).join('');
      return '<div style="border:1px solid #e5e7eb;border-radius:6px;padding:6px;background:#fff;"><b>' + esc(definition.label) + '</b> <span style="font-size:9px;padding:2px 6px;border-radius:8px;background:' + (status === 'READY' ? '#bbf7d0' : status === 'MISSING' ? '#fee2e2' : '#fde68a') + ';">' + status + '</span>' +
        (details || '<div style="font-size:10px;color:#6b7280;margin-top:4px;">' + (status === 'READY' ? 'Official row evidence available; no operator-captured proposal.' : 'No operator-captured value.') + '</div>') + (allConfirmed ? '' : '') + '</div>';
    }).join('');
    return '<div class="wos-subject-facts-panel" style="margin-top:8px;padding:8px;border:1px solid #a7f3d0;border-radius:7px;background:#ecfdf5;font-size:11px;"><b>Subject facts required by the strict comp grid</b><div style="font-size:10px;color:#4b5563;margin-top:2px;">Each captured value remains excluded until you confirm that exact field.</div><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:6px;margin-top:6px;">' + rows + '</div></div>';
  }

  function manualUploadSlot(slot) {
    return '<div class="wos-manual-upload-slot" data-evidence-type="' + esc(slot.key) + '" style="border:1px solid #dbeafe;border-radius:7px;padding:7px;background:#f8fafc;">' +
      '<div style="font-size:11px;font-weight:700;color:#1e3a8a;margin-bottom:5px;">' + esc(slot.label) + '</div>' +
      '<select class="wos-manual-source" aria-label="' + esc(slot.label) + ' source" style="width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:6px;padding:5px;background:#fff;font-size:10px;">' + slot.sources.map(function (source) { return '<option value="' + esc(source) + '">' + esc(source) + '</option>'; }).join('') + '</select>' +
      '<input class="wos-manual-source-url" type="url" placeholder="Paste the exact page URL" style="width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:6px;padding:5px;margin-top:5px;font-size:10px;">' +
      '<input class="wos-manual-file" aria-label="' + esc(slot.label) + ' screenshot file" type="file" accept="image/png,image/jpeg,image/webp" style="width:100%;font-size:10px;margin-top:5px;">' +
      '<button type="button" class="wos-manual-upload" style="width:100%;padding:5px 7px;margin-top:5px;border-radius:6px;border:1px solid #2563eb;background:#2563eb;color:#fff;font-size:10px;font-weight:700;cursor:pointer;">Upload screenshot</button>' +
      '<div class="wos-manual-upload-message" style="font-size:10px;color:#6b7280;margin-top:4px;">PNG, JPG or WebP, max 8MB.</div></div>';
  }

  function captureReasonLabel(code) {
    return ({
      MISSING_SOLD_PRICE: 'missing a sold price', MISSING_SOLD_DATE: 'missing a sold date', MISSING_ADDRESS: 'missing a complete address',
      ADDRESS_EQUALS_SUBJECT: 'was the subject property itself', OCR_UNREADABLE: 'could not be read from the screenshot',
      DISTANCE_OVER_ONE_MILE: 'was beyond one mile', SOLD_DATE_OUTSIDE_WINDOW: 'was outside the sold-date window',
      PRICE_BELOW_FLOOR: 'was below the price floor', PROPERTY_TYPE_MISMATCH: 'had the wrong property type',
      GRID_REJECTED_OTHER: 'failed another unchanged comp-grid check', BLOCKED_TEXT_DETECTED: 'was stopped by the site',
      HTTP_403: 'returned access denied', HTTP_429: 'returned a rate limit'
    })[code] || String(code || 'unknown reason').toLowerCase().replace(/_/g, ' ');
  }

  function captureResultLine(result) {
    var name = ({ zillow: 'Zillow', redfin: 'Redfin', realtor: 'Realtor.com' })[result.source] || result.source || 'Source';
    var outcome = result.outcome_code || '';
    var lead = '';
    if (outcome === 'PROPOSALS_CREATED') lead = result.proposals + ' unconfirmed proposal(s) created from ' + result.cards_detected + ' visible sold card(s)';
    else if (outcome === 'WRONG_PAGE_TYPE') lead = 'the page was ' + String(result.url_kind || 'unknown').replace(/_/g, ' ') + ', not usable sold results';
    else if (outcome === 'NO_SOLD_CARDS_ON_PAGE') lead = 'the sold-results page showed no sold cards';
    else if (outcome === 'SELECTOR_MATCHED_NOTHING') lead = result.page_state === 'client_render_timeout' ? 'the sold cards did not finish loading before the safe timeout' : 'the sold-results container loaded but no supported card markup was found';
    else if (outcome === 'BLOCKED_STOPPED') lead = 'the site blocked access, so the helper stopped without retrying';
    else if (outcome === 'CANDIDATES_DISCARDED_BY_GRID') lead = result.candidates_built + ' candidate(s) were found but none could be uploaded safely';
    else lead = result.cards_detected + ' card(s) were found, but required visible fields were missing';
    var reasons = safeArray(result.discards).map(function (item) { return item.count + ' ' + captureReasonLabel(item.reason_code); });
    return '<div style="margin-top:3px;"><b>' + esc(name) + ':</b> ' + esc(lead) + (reasons.length ? ' (' + esc(reasons.join(', ')) + ')' : '') + '.</div>';
  }

  function captureResultsMarkup(queueKey) {
    var run = localCaptureResults[queueKey];
    if (!run || !safeArray(run.source_results).length) return '';
    return '<div class="wos-helper-diagnostics" style="margin-top:6px;padding:6px 7px;border:1px solid #ddd6fe;border-radius:6px;background:#fff;color:#374151;">' +
      safeArray(run.source_results).map(captureResultLine).join('') +
      '<div style="margin-top:4px;color:#6b7280;">Total: ' + esc(run.screenshots || 0) + ' screenshot(s), ' + esc(run.proposals || 0) + ' unconfirmed proposal(s). Nothing counts until you confirm it.</div></div>';
  }

  function officialNoticeDossierHtml(notice, readiness, row) {
    if (!notice || !row || !row.queue_key) return '';
    var proposals = safeArray(notice.proposals);
    var confirmations = safeArray(notice.confirmations);
    var assessment = notice.sale_assessment || { sale_status: 'UNKNOWN' };
    var labels = {
      sale_date: 'Sale date', sale_time: 'Sale time', sale_location: 'Sale location', county: 'County',
      trustee_or_substitute_trustee: 'Trustee', mortgagee_or_beneficiary: 'Mortgagee',
      mortgage_servicer: 'Loan servicer', deed_of_trust_date: 'Date loan document was signed',
      deed_of_trust_instrument_or_volume_page: 'Recorded document number',
      original_principal_amount: 'Original loan amount - not the current payoff.',
      property_legal_description: 'Legal property description',
      notice_publication_date: 'Notice publication date', stated_amounts_on_notice: 'Other amount printed on notice'
    };
    var confirmedIds = new Set(confirmations.map(function (item) { return item.id; }));
    var confirmedValue = function (field) {
      var item = confirmations.find(function (entry) { return entry.field === field && entry.confirmed === true; });
      return item ? item.value : '';
    };
    var verified = confirmations.length ? confirmations.map(function (item) {
      var principalContext = item.field === 'original_principal_amount'
        ? ' Loan date: ' + esc(confirmedValue('deed_of_trust_date') || 'not confirmed') +
          '; recorded document: ' + esc(confirmedValue('deed_of_trust_instrument_or_volume_page') || 'not confirmed') +
          '. This is NOT the current payoff.' : '';
      return '<div><b>' + esc(labels[item.field] || item.field) + ':</b> ' + esc(item.value) +
        principalContext + ' ' + link('Official PDF', item.document_url) + '<small>Confirmed ' + esc(item.confirmed_at || '') + '</small></div>';
    }).join('') : '<div>No notice field has been confirmed by you.</div>';
    var clueRows = proposals.filter(function (item) { return !confirmedIds.has(item.id); }).map(function (item) {
      var crop = '/api/dashboard/free-public-deal-board/official-notice/crop/' + encodeURIComponent(item.crop_ref || '');
      return '<div class="wos-notice-proposal" data-proposal-id="' + esc(item.id) + '" style="border-top:1px solid #e5e7eb;padding:6px 0;">' +
        '<b>' + esc(labels[item.field] || item.field) + ':</b> ' + esc(item.value) +
        (item.field === 'original_principal_amount' ? ' (not the current payoff)' : '') +
        (item.amount_type ? ' <small>(' + esc(item.amount_type.replace(/_/g, ' ')) + ')</small>' : '') +
        ' <b style="color:#92400e;">UNCONFIRMED' + (item.confidence_status === 'LOW_CONFIDENCE' ? ' - LOW CONFIDENCE' : '') + '</b>' +
        '<div>OCR confidence ' + esc(item.confidence) + '/100; page ' + esc(item.page_number) + '. ' + link('Official PDF', item.document_url) + '</div>' +
        '<div style="font-size:10px;">Source line: ' + esc(item.source_line || '') + '</div>' +
        (item.crop_ref ? '<img src="' + esc(crop) + '" loading="lazy" alt="Source line crop for review" style="display:block;max-width:100%;max-height:110px;margin:5px 0;border:1px solid #cbd5e1;" />' : '<div style="color:#991b1b;">Source crop missing; cannot confirm.</div>') +
        (item.confidence_status === 'LOW_CONFIDENCE' ? '<label><input type="checkbox" class="wos-notice-crop-viewed"> I opened and checked this crop</label> ' : '') +
        '<button type="button" class="wos-notice-confirm"' + (item.crop_ref ? '' : ' disabled') +
        ' style="padding:4px 8px;border:1px solid #047857;background:#fff;color:#047857;cursor:pointer;">Confirm this one field</button>' +
        '<div class="wos-notice-message" style="font-size:10px;color:#991b1b;"></div></div>';
    }).join('');
    var status = assessment.sale_status === 'SCHEDULED' ? 'Scheduled by a confirmed future sale date' :
      assessment.sale_status === 'DATE_PASSED' ? 'The confirmed sale date has passed; outcome not verified' :
      assessment.sale_status === 'SUPERSEDED_BY_NEWER_NOTICE' ? 'A newer dated notice exists for this same property' :
      assessment.sale_status === 'NOT_FOUND_IN_CURRENT_ARCHIVE' ? 'The document was not found in the current archive; outcome unknown' :
      'Sale status unknown until you confirm a source date';
    var appraised = notice.county_appraised_value != null ? '<div>County appraised value: $' + esc(Number(notice.county_appraised_value).toLocaleString('en-US')) + '. This is a clue, not a sale price or debt.</div>' : '';
    var gate = function (key, title, fallback) {
      var entry = readiness && readiness[key] || {};
      return '<div><b>' + title + ': ' + esc(entry.status || 'UNKNOWN') + '</b> - ' + esc(entry.reason || fallback) + '</div>';
    };
    return '<details class="wos-official-notice-dossier" data-queue-key="' + esc(row.queue_key) + '" open style="margin-top:8px;padding:8px;border:1px solid #a7b9aa;border-radius:7px;background:#f7faf7;font-size:11px;">' +
      '<summary style="cursor:pointer;font-weight:700;font-size:12px;">Official notice dossier</summary>' +
      '<div style="margin-top:7px;"><b>WHAT WE VERIFIED</b>' + verified +
      '<div><b>Sale status:</b> ' + esc(status) + (assessment.days_until_sale != null ? ' (' + esc(assessment.days_until_sale) + ' days until sale)' : '') + '</div></div>' +
      '<div style="margin-top:7px;"><b>WHAT IS A CLUE</b>' + (clueRows || '<div>No readable notice fields have been proposed yet.</div>') + appraised +
      '<div>Possible equity: UNKNOWN until both a supported value and the current amount due are known.</div></div>' +
      '<div style="margin-top:7px;"><b>WHAT IS NOT KNOWN</b>' +
      '<div>Current payoff: Not published. Only the loan servicer can state the current payoff.</div>' +
      '<div>This notice does not verify a seller phone. Check the separately sourced contact route before calling.</div>' +
      '<div>Three qualifying sold comps: verify three nearby, similar, recent sales before relying on a value.</div></div>' +
      '<div style="margin-top:7px;border-top:1px solid #cbd5e1;padding-top:6px;">' +
      gate('can_contact', 'Can contact', 'A sourced seller route and current sale evidence are needed.') +
      gate('can_value', 'Can value', 'Three confirmed qualifying sold comps are needed.') +
      gate('ready_to_offer', 'Ready to offer', 'Do not offer until identity, date, value and seller facts are verified.') + '</div>' +
      '<div style="margin-top:7px;">' + link('Open Ellis notice archive', 'https://www.co.ellis.tx.us/Archive.aspx?AMID=60') +
      '<label>Official notice or archive URL <input class="wos-notice-url" type="url" value="' + esc(notice.document_url || '') + '" style="width:min(100%,370px);padding:4px;border:1px solid #9ca3af;" /></label> ' +
      '<button type="button" class="wos-notice-scan" style="padding:5px 8px;border:1px solid #166534;background:#fff;color:#166534;cursor:pointer;">Find notice and read for proposals</button>' +
      '<div class="wos-notice-scan-message" style="font-size:10px;color:#991b1b;">No scan runs until you click. OCR does not confirm anything.</div></div>' +
      '</details>';
  }

  function fullIdentityCountChips(data) {
    var counts = data && data.full_snapshot_identity_counts || {};
    return [['All-market source rows', 'rows_total'], ['All-market properties', 'properties_total'],
      ['Internal address mismatches', 'queue_key_address_mismatch'],
      ['Sale-venue mixups', 'sale_venue_contaminated'], ['Identity unresolved', 'identity_unresolved']]
      .filter(function (entry) { return counts[entry[1]] != null && Number.isFinite(Number(counts[entry[1]])); })
      .map(function (entry) { return chip(entry[0], counts[entry[1]], '#f3f4f6'); }).join('');
  }

  function discoveryHtml(discovery, queueKey) {
    if (!discovery) return '';
    var ledger = safeArray(discovery.gap_ledger);
    var known = ledger.filter(function (entry) { return entry.current_status === 'VERIFIED'; });
    var clues = ledger.filter(function (entry) { return entry.current_status === 'CLUE'; });
    var openRecords = ledger.filter(function (entry) { return entry.source_class === 'ON_RECORD' && entry.current_status === 'UNKNOWN'; }).slice(0, 6);
    var questions = safeArray(discovery.questions);
    var sourceLink = function (label, url) { return /^https?:\/\//i.test(String(url || '')) ? link(label, url) : ''; };
    var fact = function (entry) {
      var propertyNumber = ['living_area', 'beds', 'baths', 'year_built', 'lot_size'].indexOf(String(entry.field || '')) !== -1;
      var numeric = Number(String(entry.value == null ? '' : entry.value).replace(/[^0-9.-]/g, ''));
      var value = propertyNumber && (!Number.isFinite(numeric) || numeric <= 0) ? 'Unknown' : entry.value;
      return '<li><b>' + esc(entry.label) + ':</b> ' + esc(value) +
        (entry.source_url ? ' ' + sourceLink('Source', entry.source_url) : '') + '</li>';
    };
    return '<section class="wos-discovery" data-queue-key="' + esc(queueKey) + '" style="margin-top:10px;border-top:1px solid #d1d5db;padding-top:9px;font-size:11px;color:#1f2937;">' +
      '<b style="font-size:13px;color:' + (discovery.call_ready ? '#166534' : '#991b1b') + ';">' +
        (discovery.call_ready ? 'Call this lead' : esc(discovery.call_blocked_reason || 'Do not call yet.')) + '</b>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px;margin-top:8px;">' +
        '<section><h3 style="font-size:11px;margin:0 0 5px;">WHAT WE KNOW</h3>' +
          (known.length ? '<ul style="padding-left:17px;margin:0;">' + known.map(fact).join('') + '</ul>' : '<p>Nothing confirmed from a record yet.</p>') +
          (openRecords.length ? '<p style="margin:7px 0 2px;"><b>Record checks still open</b></p><ul style="padding-left:17px;margin:0;">' +
            openRecords.map(function (entry) { return '<li>' + esc(entry.label) + ': ' + esc(entry.resolution && entry.resolution.action || 'Check the source.') +
              (entry.resolution && entry.resolution.source_url ? ' ' + sourceLink('Source', entry.resolution.source_url) : '') + '</li>'; }).join('') + '</ul>' : '') +
        '</section>' +
        '<section><h3 style="font-size:11px;margin:0 0 5px;">WHAT WE\'RE GUESSING</h3>' +
          (clues.length ? '<ul style="padding-left:17px;margin:0;">' + clues.map(function (entry) { return fact(entry).replace('<li>', '<li>Clue only: '); }).join('') + '</ul>' : '<p>No recorded clues yet.</p>') +
          (discovery.equity_clue ? '<p>Possible equity clue: ' + esc(Number(discovery.equity_clue.amount).toLocaleString()) +
            '. Seller-stated balance is unverified; this is not an offer.</p>' : '<p>Current balance and usable equity are not established.</p>') +
        '</section>' +
        '<section><h3 style="font-size:11px;margin:0 0 5px;">WHAT TO ASK THEM</h3>' +
          (questions.length ? '<ol style="padding-left:17px;margin:0;">' + questions.map(function (item) {
            return '<li><b>' + esc(item.wording) + '</b>' + (item.field === 'condition_detail' ? (sourceLink('Check Street View', discovery.street_view_url) || ' <span>No verified property address yet.</span>') : '') + '<br>' + esc(item.why) +
              '<br><span style="color:#4b5563;">Listen for: ' + esc(item.useful_answer) + ' Follow up: ' + esc(item.follow_up) + '</span></li>';
          }).join('') + '</ol>' : '<p>No unanswered seller questions on this row.</p>') +
          (questions.length ? '<div style="margin-top:8px;display:grid;gap:5px;">' +
            '<label>Question answered <select class="wos-discovery-field">' + questions.map(function (item) {
              return '<option value="' + esc(item.field) + '">' + esc(item.wording) + '</option>';
            }).join('') + '</select></label>' +
            '<label>Seller answer <textarea class="wos-discovery-value" rows="2" maxlength="500" style="width:100%;"></textarea></label>' +
            '<label>Channel <select class="wos-discovery-channel"><option value="call">Call</option><option value="sms">Text</option><option value="email">Email</option></select></label>' +
            '<label>Verbatim note <textarea class="wos-discovery-note" rows="2" maxlength="2000" style="width:100%;"></textarea></label>' +
            '<button type="button" class="wos-discovery-save">Save stated answer</button><span class="wos-discovery-message"></span></div>' : '') +
        '</section></div></section>';
  }

  function manualEvidenceCard(item) {
    var packet = item.packet || {};
    var evaluation = packet.evaluation || {};
    var readiness = evaluation.readiness || {};
    var unconfirmedEllisDate = item.source_event_date && item.official_notice &&
      item.official_notice.sale_assessment && item.official_notice.sale_assessment.sale_status !== 'SCHEDULED' &&
      !safeArray(item.official_notice.confirmations).some(function (entry) { return entry.field === 'sale_date' && entry.confirmed === true; });
    var noticeSaleStatus = item.official_notice && item.official_notice.sale_assessment &&
      item.official_notice.sale_assessment.sale_status;
    var noticeEventText = noticeSaleStatus === 'UNKNOWN' ? 'Unknown until the notice date is confirmed.' :
      noticeSaleStatus === 'DATE_PASSED' ? 'The confirmed sale date passed; the outcome is not verified.' :
      noticeSaleStatus === 'SUPERSEDED_BY_NEWER_NOTICE' ? 'A newer dated notice exists for this property.' :
      noticeSaleStatus === 'NOT_FOUND_IN_CURRENT_ARCHIVE' ? 'The current archive does not list this document; cancellation is not proven.' : '';
    var axes = [['can_contact', 'Can contact'], ['can_value', 'Can value'], ['ready_to_offer', 'Ready to offer']].map(function (axis) {
      var result = readiness[axis[0]] || {};
      return '<div><b>' + esc(axis[1]) + ': ' + esc(result.status || 'UNKNOWN') + '</b><br>' + esc(result.reason || 'Evidence has not been evaluated.') + '</div>';
    }).join('');
    var addressLinks = item.subject_address_verified_for_research ? addressSearchLinks(item.address) : [];
    var otherLinks = safeArray(item.research_links).filter(function (entry) {
      return !/zillow|redfin|realtor|google maps|street view|cyberbackgroundchecks address/i.test(String(entry && entry.label || ''));
    });
    var links = addressLinks.concat(otherLinks).map(function (entry) {
      return '<a href="' + esc(entry.url || '') + '" target="_blank" rel="noopener" title="' + esc(entry.warning || '') + '" style="display:inline-block;padding:5px 8px;margin:3px 4px 0 0;border:1px solid #93c5fd;border-radius:6px;background:#eff6ff;color:#1d4ed8;font-size:10px;text-decoration:none;font-weight:600;">' + esc(entry.label || 'Open source') + '</a>';
    }).join('');
    var missing = safeArray(item.missing_evidence);
    var proposals = safeArray(packet.evidence_items);
    var arv = evaluation.arv_range;
    var researchUrls = safeArray(item.research_links).map(function (entry) { return entry && entry.url; }).filter(Boolean);
    var helperEligible = item.address_state === 'complete_source_address';
    var gridSummary = safeArray(evaluation.comp_grid_comps).map(function (comp) {
      var criteria = safeArray(comp && comp.comp_grid && comp.comp_grid.criteria);
      return '<div style="font-size:10px;color:#374151;margin-top:3px;"><b>' + esc(comp.comp_address || comp.parcel_id || 'comp') + ':</b> ' +
        criteria.map(function (entry) { return esc(entry.criterion + ' ' + entry.status + (entry.reason ? ' (' + entry.reason + ')' : '')); }).join(' | ') +
        (comp.rejected_reason ? ' <span style="color:#991b1b;">Rejected: ' + esc(comp.rejected_reason) + '</span>' : '') +
        (comp.rural_comp_warning ? ' <span style="color:#9a3412;">' + esc(comp.rural_comp_warning) + '</span>' : '') + '</div>';
    }).join('');
    var arvCompDetails = safeArray(evaluation.verified_screenshot_comps).slice(0, 3).map(function (comp) {
      return '<div style="font-size:10px;margin-top:3px;"><b>' + esc(comp.comp_address || comp.parcel_id || 'comp') + '</b> - $' + esc(Number(comp.sold_price || 0).toLocaleString()) + ', sold ' + esc(comp.sold_date || 'date unavailable') + ', ' + esc(comp.distance_miles || 'distance unavailable') + ' miles. ' + esc(comp.similarity_basis || 'Similarity basis unavailable.') + '</div>';
    }).join('');
    return '<details class="wos-manual-evidence-card" data-queue-key="' + esc(item.queue_key || '') + '" open style="border:1px solid #93c5fd;border-radius:8px;padding:9px 10px;margin-top:8px;background:#fff;">' +
      '<summary style="cursor:pointer;font-weight:700;font-size:13px;color:#111827;">' + esc(item.address || item.headline || item.queue_key) + ' <span style="font-size:10px;padding:2px 7px;border-radius:9px;background:#dbeafe;">' + esc(item.lead_origin || 'public record') + '</span></summary>' +
      dealFitHtml(item.deal_fit_explanation) +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px;margin-top:7px;font-size:11px;color:#374151;">' +
        '<div><b>Why it may be a deal:</b> ' + esc(item.why_worth_checking || '') + '<br><b>Contact status:</b> ' + esc(item.contact_state || 'LOCKED') + ' - ' + esc(item.contact_state_reason || 'No contact route is ready.') + '<br><b>Property status:</b> ' + esc(item.property_state || 'LOCKED') + ' - ' + esc(item.property_state_reason || 'Property work is not ready.') + '<br><span style="font-size:10px;color:#6b7280;">Legacy combined state: ' + esc(item.row_state || 'review') + '</span><br><b>Source-supported address check:</b> ' + esc(item.address_state || '') + '<br><b>Stored address status:</b> ' + esc(item.stored_address_state_display || 'not recorded') + '</div>' +
        '<div><b>Still missing:</b> ' + esc(missing.length ? missing.join(', ') : 'nothing currently listed') + '<br>' + link('Open county source proof', item.source_proof_url) + '</div>' +
      '</div>' +
      (item.subject_address_recovery ? '<div style="font-size:11px;margin-top:6px;color:#166534;"><b>Heading corrected from the source document:</b> sale venue was shown as the property' + (item.subject_address_recovery.skipped_date_prefix ? '; a date fragment appeared between the property label and address' : '') + '</div>' : '') +
      (item.sale_venue_address ? '<div style="font-size:11px;margin-top:6px;"><b>Sale location:</b> ' + esc(item.sale_venue_address) + ' <span style="color:#92400e;">(not the subject property)</span> ' + link('venue source', item.sale_venue_source_url) + '</div>' : '') +
      '<div class="wos-packet-readiness" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px;margin-top:8px;font-size:11px;overflow-wrap:anywhere;">' + axes + '</div>' +
      discoveryHtml(item.discovery, item.queue_key || '') +
      officialNoticeDossierHtml(item.official_notice, readiness, item) +
      '<div class="wos-distress-facts" style="margin-top:7px;padding:7px 8px;border:1px solid #fca5a5;border-radius:7px;background:#fff7ed;font-size:11px;"><b>Official distress facts</b><br><b>Source:</b> ' + esc(item.lead_origin || 'official county source') + '<br><b>' + (unconfirmedEllisDate ? 'Date in source excerpt (unconfirmed):' : 'Sale/event date:') + '</b> ' + esc(item.source_event_date || 'Not published in this evidence') + '<br>' + link('Open official source document', item.source_proof_url) + '<br><b>Last checked:</b> ' + esc(item.source_last_checked_at || 'Unknown') + '<br><b>Event status:</b> ' + esc(noticeEventText || readiness.event_status && readiness.event_status.reason_text || 'Current status has not been confirmed.') + '</div>' +
      '<div style="margin-top:5px;"><b style="font-size:11px;">Open research pages:</b><br>' + (item.subject_address_verified_for_research ? links || '<span style="font-size:10px;color:#6b7280;">No safe direct link can be built yet.</span>' : '<span style="font-size:10px;color:#6b7280;">No verified property address yet.</span>' + links) +
        (researchUrls.length ? '<div style="margin-top:5px;"><button type="button" class="wos-open-research-set" data-research-urls="' + esc(encodeURIComponent(JSON.stringify(researchUrls))) + '" style="padding:6px 10px;border-radius:6px;border:1px solid #1d4ed8;background:#1d4ed8;color:#fff;font-size:11px;font-weight:700;cursor:pointer;">Open research set</button> <span class="wos-open-research-message" style="font-size:10px;color:#6b7280;">Opens the existing human research links. No server scraping.</span></div>' : '') + '</div>' +
      '<div class="wos-local-helper-row" style="margin-top:7px;padding:7px 8px;border:1px solid #c4b5fd;border-radius:7px;background:#faf5ff;font-size:11px;">' +
        '<b>Local comp helper:</b> <span class="wos-helper-inline-status">' + esc(localHelperStatusText()) + '</span> <span class="wos-helper-build" style="display:none;color:#6b7280;"></span><br>' +
        (helperEligible
          ? '<span style="display:inline-block;margin-top:5px;margin-right:6px;color:#4c1d95;">Zillow, then Redfin, then Realtor.com</span><button type="button" class="wos-helper-capture" data-capture-mode="subject_facts" disabled title="Helper status is being checked." style="padding:5px 9px;margin-right:5px;border-radius:6px;border:1px solid #047857;background:#047857;color:#fff;font-size:11px;font-weight:700;cursor:pointer;opacity:.5;">Capture subject facts</button><button type="button" class="wos-helper-capture" data-capture-mode="sold_comps" disabled title="Helper status is being checked." style="padding:5px 9px;border-radius:6px;border:1px solid #7c3aed;background:#7c3aed;color:#fff;font-size:11px;font-weight:700;cursor:pointer;opacity:.5;">Capture sold comps for this row</button><div class="wos-helper-start-instruction" style="margin-top:5px;color:#92400e;">Start the local helper, leave its window open, then <button type="button" class="wos-helper-retry" style="padding:3px 7px;border:1px solid #92400e;border-radius:5px;background:#fff;color:#92400e;font-size:10px;cursor:pointer;">Retry connection</button></div><div class="wos-helper-outdated-instruction" style="display:none;margin-top:5px;color:#92400e;">Restart the local helper from the current checkout, then <button type="button" class="wos-helper-retry" style="padding:3px 7px;border:1px solid #92400e;border-radius:5px;background:#fff;color:#92400e;font-size:10px;cursor:pointer;">Retry connection</button></div><button type="button" class="wos-helper-pair wos-helper-inline-pair" style="display:none;margin-top:5px;padding:4px 8px;border-radius:5px;border:1px solid #1d4ed8;background:#1d4ed8;color:#fff;font-size:10px;font-weight:700;cursor:pointer;">Pair helper</button>'
          : '<span style="color:#92400e;">Capture is disabled until the county source establishes a complete property address.</span>') +
        '<div class="wos-helper-row-message" style="font-size:10px;color:#6b7280;margin-top:4px;">Nothing is captured until you click. Every result remains an unconfirmed proposal.</div>' + captureResultsMarkup(item.queue_key || '') + '</div>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:6px;margin-top:8px;">' + MANUAL_EVIDENCE_SLOTS.map(manualUploadSlot).join('') + '</div>' +
      subjectFactsPanel(proposals, evaluation) +
      '<div style="margin-top:8px;padding:7px 8px;border:1px solid #e5e7eb;border-radius:7px;background:#f9fafb;font-size:11px;">' +
        '<b>Evidence status:</b> ' + esc(evaluation.confirmed_evidence_count || 0) + ' confirmed; ' + esc(evaluation.verified_sold_comp_count || 0) + '/3 verified sold comps; ARV ' + esc(String(evaluation.arv_status || 'LOCKED').replace(/_/g, ' ')) + '; projected work state ' + esc(evaluation.projected_row_state || item.row_state || 'review') + '.' +
        safeArray(item.paid_comp_sources).map(function (comp) {
          return '<br><b>Paid recorded comp:</b> ' + esc(comp.comp_address || comp.parcel_id || 'parcel only') +
            ' - $' + esc(Number(comp.sold_price || 0).toLocaleString()) + ', sold ' + esc(comp.sold_date || 'date unavailable') +
            ' | ' + esc(comp.provider_name) + ' | ' + esc(comp.price_basis) + ' ' + link('provider record', comp.source_url);
        }).join('') +
        (arv ? '<br><b>Preliminary screenshot ARV range:</b> $' + esc(Number(arv.low || 0).toLocaleString()) + ' - $' + esc(Number(arv.high || 0).toLocaleString()) + ' (median $' + esc(Number(arv.median || 0).toLocaleString()) + '). This is separate from county/API comp evidence.' + arvCompDetails : '') +
        (safeArray(evaluation.clue_values_not_arv).length ? '<br><b>Clues only, not ARV:</b> ' + safeArray(evaluation.clue_values_not_arv).map(function (clue) { return esc((clue.field === 'public_estimate' ? 'Site estimate (not a sold comp)' : clue.field) + ' ' + clue.value); }).join(', ') : '') +
        (gridSummary ? '<details style="margin-top:5px;"><summary style="cursor:pointer;color:#1d4ed8;">Strict comp grid evidence</summary><div style="font-size:10px;color:#6b7280;">NOT_APPLIED means a required fact was missing; it never silently passes the comp.</div>' + gridSummary + '</details>' : '') +
      '</div>' +
      (proposals.length ? '<div style="margin-top:7px;"><b style="font-size:11px;">Review OCR proposals:</b>' + proposals.map(function (proposal) { return manualEvidenceItem(proposal, evaluation); }).join('') + '</div>' : '') +
      '</details>';
  }

  function manualEvidencePanel(data) {
    var packet = data && data.manual_evidence_packet || {};
    var discovery = data && data.discovery_summary || {};
    var allDiscovery = data && data.full_snapshot_discovery_summary || {};
    var rankedGaps = function (values) {
      return Object.keys(values || {}).sort(function (a, b) { return Number(values[b]) - Number(values[a]) || a.localeCompare(b); })
        .slice(0, 5).map(function (key) { return esc(key.replace(/_/g, ' ')) + ': ' + esc(values[key]); }).join(' | ') || 'None';
    };
    var blockedReasons = Object.keys(allDiscovery.call_blocked_reasons || {}).sort(function (a, b) {
      return Number(allDiscovery.call_blocked_reasons[b]) - Number(allDiscovery.call_blocked_reasons[a]);
    }).map(function (reason) { return esc(reason) + ' ' + esc(allDiscovery.call_blocked_reasons[reason]); }).join(' | ') || 'None';
    var items = safeArray(packet.items);
    var confirmed = items.reduce(function (sum, item) { return sum + Number(item.packet && item.packet.evaluation && item.packet.evaluation.confirmed_evidence_count || 0); }, 0);
    var pendingCompCaptures = items.reduce(function (sum, item) {
      return sum + safeArray(item.packet && item.packet.evidence_items).filter(function (evidence) { return evidence.evidence_type === 'sold_comp' && evidence.operator_confirmed !== true; }).length;
    }, 0);
    var rowsWithThreeConfirmedComps = items.filter(function (item) {
      return Number(item.packet && item.packet.evaluation && item.packet.evaluation.verified_sold_comp_count || 0) >= 3;
    }).length;
    return panelBox('Manual Evidence Packet <span style="font-weight:600;font-size:11px;padding:2px 8px;border-radius:10px;background:#dbeafe;">' + esc(String(packet.selected_count || 0)) + ' sample leads</span> <span style="font-weight:600;font-size:11px;padding:2px 8px;border-radius:10px;background:#bbf7d0;">' + esc(String(confirmed)) + ' confirmed evidence</span>',
      'Open the prepared research links, take screenshots, upload them to the matching slot, then review and confirm. OCR proposals count toward nothing until you confirm them.',
      '<div class="wos-discovery-count" style="font-size:12px;margin:7px 0;"><b>Leads with a sourced reason and a seller question:</b> ' + esc(discovery.call_ready || 0) + ' of ' + esc(discovery.total_rows || 0) + '. A contact route is tracked separately.</div>' +
      '<div class="wos-discovery-all-market" style="font-size:11px;margin:7px 0;"><b>All-market discovery:</b> ' + esc(allDiscovery.call_ready || 0) + ' of ' + esc(allDiscovery.total_rows || 0) + ' rows have a sourced reason and an unanswered seller question.<br>' +
        '<b>Why the other rows are held:</b> ' + blockedReasons + '<br>' +
        '<b>Records to check:</b> ' + rankedGaps(allDiscovery.on_record_gaps) + '<br>' +
        '<b>Questions still unanswered:</b> ' + rankedGaps(allDiscovery.seller_only_gaps) + '</div>' +
      '<div style="font-size:11px;color:#374151;padding:6px 8px;border:1px solid #fde68a;border-radius:7px;background:#fffbeb;"><b>Safety:</b> screenshot evidence never overwrites official evidence. Conflicts stay side by side. Images are temporary; confirmed extracted fields and their provenance remain in the packet store.</div>' +
      '<div class="wos-comp-capture-counts" style="font-size:11px;margin-top:7px;"><b>Comp captures awaiting your confirmation:</b> ' + esc(pendingCompCaptures) + '<br><b>Rows with 3 confirmed comps in this sample:</b> ' + esc(rowsWithThreeConfirmedComps) + '</div>' +
      '<div class="wos-local-helper-panel" style="margin-top:7px;padding:7px 8px;border:1px solid #c4b5fd;border-radius:7px;background:#faf5ff;font-size:11px;"><b>Computer helper:</b> <span class="wos-helper-status">' + esc(localHelperStatusText()) + '</span> <span class="wos-helper-build" style="display:none;color:#6b7280;"></span> <button type="button" class="wos-helper-pair" style="margin-left:6px;padding:4px 8px;border-radius:6px;border:1px solid #7c3aed;background:#fff;color:#6d28d9;font-size:10px;font-weight:700;cursor:pointer;">Pair helper</button><div class="wos-helper-message" style="font-size:10px;color:#6b7280;margin-top:4px;">The helper runs only on your computer and opens a listing page only after you click Capture on a row.</div><div class="wos-helper-outdated-instruction" style="display:none;margin-top:5px;color:#92400e;">Restart the local helper from the current checkout, then <button type="button" class="wos-helper-retry" style="padding:3px 7px;border:1px solid #92400e;border-radius:5px;background:#fff;color:#92400e;font-size:10px;cursor:pointer;">Retry connection</button></div></div>' +
      (items.length ? items.map(manualEvidenceCard).join('') : '<div style="font-size:12px;color:#6b7280;margin-top:8px;">' + esc(packet.empty_reason || 'No eligible stored rows for this market yet.') + '</div>'), '#60a5fa');
  }

  function loadManualEvidenceImages(container) {
    manualEvidenceObjectUrls.forEach(function (objectUrl) { try { URL.revokeObjectURL(objectUrl); } catch (_) { /* browser unavailable */ } });
    manualEvidenceObjectUrls = [];
    safeArray(container && container.querySelectorAll ? Array.prototype.slice.call(container.querySelectorAll('.wos-evidence-image[data-screenshot-url]')) : []).forEach(function (image) {
      var source = image.getAttribute('data-screenshot-url');
      if (!source) return;
      fetch(source, { headers: authHeaders(), cache: 'no-store' }).then(function (response) {
        if (!response.ok) throw new Error('screenshot_unavailable');
        return response.blob();
      }).then(function (blob) {
        if (!/^image\/(png|jpeg|webp)$/i.test(blob.type || '')) throw new Error('screenshot_type_invalid');
        var objectUrl = URL.createObjectURL(blob);
        manualEvidenceObjectUrls.push(objectUrl);
        image.src = objectUrl;
        image.onload = function () { try { URL.revokeObjectURL(objectUrl); } catch (_) { /* browser unavailable */ } };
      }).catch(function () {
        image.alt = 'Captured evidence image unavailable';
        image.style.display = 'none';
      });
    });
  }

  function manualEvidenceSummary(data) {
    var packet = data && data.manual_evidence_packet || {};
    var items = safeArray(packet.items);
    var confirmed = items.reduce(function (sum, item) { return sum + Number(item.packet && item.packet.evaluation && item.packet.evaluation.confirmed_evidence_count || 0); }, 0);
    return panelBox('Manual Evidence Packet',
      'A small, deterministic set of the best current rows is prepared for screenshot research.',
      '<div>' + chip('Prepared leads', packet.selected_count || 0, '#dbeafe') + chip('Confirmed evidence', confirmed, '#bbf7d0') + '</div>' +
      '<div style="font-size:11px;color:#6b7280;margin-top:5px;">Open Deal Finder to use the Zillow, Redfin, Realtor.com, Maps, county, auction, and background-check links.</div>', '#93c5fd');
  }

  function demandValue(component, format) {
    if (!component || component.status !== 'KNOWN') return 'UNKNOWN';
    if (format === 'number') return Number(component.value || 0).toLocaleString();
    if (format === 'percent') return Number(component.value || 0).toFixed(1) + '%';
    return component.value;
  }

  function marketDemandPanel() {
    if (!marketDemandData) {
      return panelBox('County Demand Index', 'Demand is separate from lead evidence and never unlocks ARV.', '<div style="font-size:12px;color:#6b7280;">Loading the reproducible county ranking...</div>', '#a7f3d0');
    }
    if (!safeArray(marketDemandData.counties).length) {
      return panelBox('County Demand Index', 'Demand is separate from lead evidence and never unlocks ARV.', '<div style="font-size:12px;color:#991b1b;">Index unavailable: ' + esc(marketDemandData.unavailable_reason || 'no counties') + '</div>', '#a7f3d0');
    }
    var rows = safeArray(marketDemandData.counties).slice(0, 400).map(function (county) {
      var components = county.components || {};
      var city = components.nearest_major_city && components.nearest_major_city.value;
      var evidence = Object.keys(components).map(function (key) {
        var component = components[key] || {};
        return '<div><b>' + esc(key.replace(/_/g, ' ')) + ':</b> ' + esc(component.status || 'UNKNOWN') +
          ' - ' + esc(component.source || 'source unavailable') + ' (' + esc(component.evidence_date || 'date unavailable') + ')' +
          (component.unknown_reason ? ' - ' + esc(component.unknown_reason) : '') + '</div>';
      }).join('');
      return '<tr>' +
        '<td style="padding:4px 6px;border-bottom:1px solid #e5e7eb;font-weight:700;">' + esc(county.rank) + '</td>' +
        '<td style="padding:4px 6px;border-bottom:1px solid #e5e7eb;">' + esc(county.county + ', ' + county.state) + '<details style="font-size:9px;color:#6b7280;"><summary style="cursor:pointer;">sources and dates</summary>' + evidence + '</details></td>' +
        '<td style="padding:4px 6px;border-bottom:1px solid #e5e7eb;text-align:right;">' + esc(county.demand_score) + '</td>' +
        '<td style="padding:4px 6px;border-bottom:1px solid #e5e7eb;text-align:right;">' + esc(county.confidence_score) + '%</td>' +
        '<td style="padding:4px 6px;border-bottom:1px solid #e5e7eb;text-align:right;">' + esc(demandValue(components.population, 'number')) + '</td>' +
        '<td style="padding:4px 6px;border-bottom:1px solid #e5e7eb;text-align:right;">' + esc(demandValue(components.growth_rate, 'percent')) + '</td>' +
        '<td style="padding:4px 6px;border-bottom:1px solid #e5e7eb;">' + esc(city ? city.name + ' (' + city.distance_miles + ' mi)' : 'UNKNOWN') + '</td>' +
        '<td style="padding:4px 6px;border-bottom:1px solid #e5e7eb;">' + esc(demandValue(components.source_readiness)) + '</td>' +
        '<td style="padding:4px 6px;border-bottom:1px solid #e5e7eb;">' + esc(demandValue(components.comp_readiness)) + '</td>' +
        '<td style="padding:4px 6px;border-bottom:1px solid #e5e7eb;text-align:right;">' + esc(county.unknown_component_count) + '</td>' +
      '</tr>';
    }).join('');
    return panelBox('County Demand Index <span style="font-weight:600;font-size:11px;padding:2px 8px;border-radius:10px;background:#d1fae5;">' + esc(marketDemandData.county_count || 0) + ' counties ranked</span>',
      'Population, growth, density, metro proximity, rural class, source readiness, and comp readiness. This score never changes a lead or unlocks ARV.',
      '<div style="font-size:10px;color:#6b7280;margin-bottom:5px;">Top ' + esc(Math.min(400, marketDemandData.returned_count || 0)) + ' shown. UNKNOWN values are omitted from scoring and reduce confidence. Expand a county to see every source and evidence date.</div>' +
      '<div style="overflow:auto;max-height:340px;"><table style="width:100%;border-collapse:collapse;font-size:10px;"><thead><tr><th>#</th><th>County</th><th>Score</th><th>Confidence</th><th>Population</th><th>Growth</th><th>Nearest major city</th><th>Lead source</th><th>Public comps</th><th>Unknown</th></tr></thead><tbody>' + rows + '</tbody></table></div>', '#6ee7b7');
  }

  function fetchMarketDemand(container) {
    if (marketDemandData || marketDemandFetchInFlight) return;
    marketDemandFetchInFlight = true;
    fetch(API_MARKET_DEMAND_INDEX, { headers: headers() })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        marketDemandData = data || { counties: [], unavailable_reason: 'empty_response' };
        if (currentPage() === 'dashboard' && lastData) render(container, lastData, lastNote);
      })
      .catch(function (error) {
        marketDemandData = { counties: [], unavailable_reason: error.message || 'request_failed' };
        if (currentPage() === 'dashboard' && lastData) render(container, lastData, lastNote);
      })
      .finally(function () { marketDemandFetchInFlight = false; });
  }

  function distressMoneyHtml(row) {
    var distress = row && row.distress_evidence || {};
    var facts = safeArray(distress.money_facts);
    if (!facts.length) {
      return '<div style="font-size:12px;">Published amount: <b>Not published in source</b></div>';
    }
    return facts.map(function (fact) {
      return '<div style="font-size:12px;margin-top:2px;"><b>' + esc(fact.operator_label || 'Published amount') + ':</b> ' +
        '<span style="font-weight:700;">' + esc(fact.exact_amount || fact.amount || 'Not published in source') + '</span>' +
        '<div style="font-size:11px;color:#6b7280;margin-left:10px;">Meaning: ' + esc(fact.plain_english_meaning || 'Verify the meaning in the official source.') +
        (fact.evidence_text ? ' Evidence: ' + esc(fact.evidence_text) : '') + '</div></div>';
    }).join('');
  }

  function researchLinksHtml(row) {
    var verified = !!(row && row.subject_address_verified_for_research);
    var generated = verified ? addressSearchLinks(row.normalized_address) : [];
    var other = safeArray(row && row.research_links).filter(function (entry) {
      return entry && entry.url && !/zillow|redfin|realtor|google maps|street view|cyberbackgroundchecks address/i.test(entry.label || '') &&
        /county appraisal|county assessor|county source proof|auction or sale status/i.test(entry.label || '');
    });
    return (verified ? '' : '<span>No verified property address yet.</span> ') +
      generated.concat(other).map(function (entry) { return link(entry.label, entry.url); }).join('');
  }

  function dossierValue(value) {
    if (value === null || value === undefined || value === '') return 'Unknown';
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (typeof value === 'number') return value.toLocaleString('en-US');
    if (Array.isArray(value)) return value.map(function (item) {
      if (item && typeof item === 'object') return item.amount || item.exact_amount || item.value || JSON.stringify(item);
      return String(item);
    }).join(', ');
    if (typeof value === 'object') return value.amount || value.address || value.price || JSON.stringify(value);
    return String(value);
  }

  function dossierFact(label, entry, options) {
    options = options || {};
    var propertyNumber = options.property_number === true;
    var numeric = Number(String(entry && entry.value == null ? '' : entry && entry.value).replace(/[^0-9.-]/g, ''));
    var impossible = propertyNumber && (!Number.isFinite(numeric) || numeric <= 0);
    var known = entry && entry.status && entry.status !== 'UNKNOWN' && entry.value !== null && entry.value !== undefined && entry.value !== '' && !impossible;
    if (!known) return '<div><b>' + esc(label) + ':</b> Unknown <span style="color:#6b7280;">(' + esc(options.unknown_reason || 'source-backed evidence is missing') + ')</span></div>';
    var provenance = entry.provenance || {};
    var value = dossierValue(entry.value);
    if (options.money && typeof entry.value === 'number') value = '$' + Number(entry.value).toLocaleString('en-US');
    return '<div><b>' + esc(label) + ':</b> ' + esc(value) + ' <span style="font-size:10px;color:' + (entry.status === 'CLUE' ? '#92400e' : '#166534') + ';">' + esc(entry.status) + '</span> ' +
      (provenance.source_url ? link('evidence', provenance.source_url) : '<span style="font-size:10px;color:#6b7280;">No provenance link</span>') + '</div>';
  }

  function debtFactsHtml(debt) {
    debt = debt || {};
    return [
      dossierFact('Original loan amount - not the current payoff.', debt.original_loan_amount),
      dossierFact('Recorded lien amount', debt.lien_amounts),
      dossierFact('Property tax due', debt.tax_due),
      dossierFact('Judgment amount', debt.judgment_amount),
      dossierFact('Published minimum bid', debt.minimum_bid),
      dossierFact('Unlabelled amount from source — type unknown', debt.unknown_source_amount)
    ].join('');
  }

  function leverageDossierHtml(row) {
    var dossier = row && row.leverage_dossier || {};
    var identity = dossier.identity || {};
    var ownership = dossier.ownership || {};
    var distressOverlay = dossier.distress_overlay || {};
    var equity = row && row.equity_estimate || {};
    var valueBasis = equity.equity_basis === 'verified_arv' ? 'Verified ARV from strict confirmed sold comps' : equity.equity_basis === 'list_price_proxy' ? 'List price proxy (CLUE only)' : 'None';
    var equityText = equity.status === 'UNKNOWN' || equity.equity_estimate === null || equity.equity_estimate === undefined
      ? 'Unknown (both a supported debt figure and a value reference are required)'
      : '$' + Number(equity.equity_estimate).toLocaleString('en-US') + ' - CLUE only; basis ' + valueBasis + '; confidence ' + String(equity.equity_confidence || 'unknown');
    var room = String(row && row.room_to_offer || equity.room_to_offer || 'UNKNOWN');
    var roomReason = room === 'LIKELY' ? 'The clue-level value reference exceeds the supported debt estimate by at least 30%.' : room === 'TIGHT' ? 'The clue-level spread is positive but below 30%.' : room === 'NONE' ? 'The supported debt estimate is at or above the clue-level value reference.' : 'Debt or value evidence is incomplete, so room cannot be calculated.';
    var missing = [];
    [['address', identity.normalized_address], ['parcel number', identity.parcel_id], ['beds', identity.beds], ['baths', identity.baths], ['square footage', identity.sqft], ['year built', identity.year_built], ['lot size', identity.lot_size], ['property type', identity.property_type], ['owner of record', ownership.owner_of_record]].forEach(function (pair) {
      var value = pair[1] && pair[1].value;
      var propertyNumber = ['beds', 'baths', 'square footage', 'year built', 'lot size'].indexOf(pair[0]) !== -1;
      if (!pair[1] || pair[1].status === 'UNKNOWN' || (propertyNumber && (!Number.isFinite(Number(String(value == null ? '' : value).replace(/[^0-9.-]/g, ''))) || Number(String(value == null ? '' : value).replace(/[^0-9.-]/g, '')) <= 0))) missing.push(pair[0]);
    });
    safeArray(row && row.subject_grid_readiness && row.subject_grid_readiness.missing).forEach(function (name) { missing.push('subject ' + String(name).replace(/_/g, ' ')); });
    safeArray(row && row.manual_comp_grid_rejection_reasons).forEach(function (reason) { missing.push('comp rejected: ' + String(reason).replace(/_/g, ' ')); });
    var distressFacts = Object.keys(distressOverlay).map(function (key) { return dossierFact(key.replace(/_/g, ' '), distressOverlay[key]); }).join('');
    return '<details class="wos-leverage-dossier" style="margin-top:7px;border:1px solid #cbd5e1;border-radius:7px;padding:7px 8px;background:#f8fafc;font-size:11px;"><summary style="cursor:pointer;font-weight:700;color:#111827;">Property leverage dossier</summary>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:8px;margin-top:7px;">' +
      '<section><b>Property facts</b>' + dossierFact('Address', identity.normalized_address) + dossierFact('Parcel', identity.parcel_id) + dossierFact('Beds', identity.beds, { property_number: true }) + dossierFact('Baths', identity.baths, { property_number: true }) + dossierFact('Square feet', identity.sqft, { property_number: true }) + dossierFact('Year built', identity.year_built, { property_number: true }) + dossierFact('Lot size', identity.lot_size, { property_number: true }) + dossierFact('Property type', identity.property_type) + '</section>' +
      '<section><b>Ownership</b>' + dossierFact('Owner of record', ownership.owner_of_record) + dossierFact('Role', ownership.owner_role) + dossierFact('Prior sale price', ownership.prior_sale_price) + dossierFact('Prior sale date', ownership.prior_sale_date) + dossierFact('Years held', ownership.years_held) + '</section>' +
      '<section><b>Debt</b>' + debtFactsHtml(dossier.debt) + '</section>' +
      '<section><b>Distress reason</b>' + (distressFacts || '<div>Unknown (no sourced distress overlay)</div>') + '</section>' +
      '<section><b>Value reference</b><div>' + esc(valueBasis) + '</div><b>Equity clue</b><div>' + esc(equityText) + '</div><b>Room to offer</b><div>' + esc(room) + ' - ' + esc(roomReason) + '</div></section>' +
      '<section><b>Missing evidence</b><div>' + esc(missing.length ? Array.from(new Set(missing)).join(', ') : 'No dossier field gaps are currently listed.') + '</div><div style="margin-top:4px;">Confirmed strict comps: ' + esc(row.confirmed_strict_comp_count || 0) + '; confirmed but rejected: ' + esc(row.confirmed_but_grid_rejected_count || 0) + '; unconfirmed candidates: ' + esc(row.unconfirmed_candidate_count || 0) + '.</div></section>' +
      '</div></details>';
  }

  function countyAppraisalHtml(row) {
    var record = row && row.county_appraisal_record;
    if (!record || String(row.county || '').toLowerCase() !== 'ellis' ||
        String(record.county || '').toLowerCase() !== 'ellis' || record.source_kind !== 'official_public_record') return '';
    var field = function (label, value) {
      return '<div><b>' + esc(label) + ':</b> ' + esc(value === null || value === undefined || value === '' ? 'Not published in this file' : value) + '</div>';
    };
    var answer = function (value) { return value === true ? 'Yes' : value === false ? 'No' : 'Not published in this file'; };
    var conflicts = safeArray(row.appraisal_conflicts).map(function (item) {
      return '<div><b>' + esc(item.field) + ':</b> prior ' + esc(item.prior_value) + '; county ' + esc(item.official_value) +
        '; winner ' + esc(item.source_won || 'official_public_record') + '. ' + esc(item.reason || '') + '</div>';
    }).join('');
    return '<details class="wos-county-appraisal" style="margin-top:7px;border:1px solid #a7b9aa;border-radius:7px;padding:7px 8px;background:#f4f8f4;font-size:11px;">' +
      '<summary style="cursor:pointer;font-weight:700;">County appraisal record (Ellis CAD, official public record)</summary>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:7px;margin-top:7px;">' +
      '<section>' + field('Owner of record', record.owner_of_record) + field('Mailing address', record.mailing_address) +
      field('Owner occupied', answer(record.owner_occupied)) + field('Homestead', answer(record.homestead_exemption)) + '</section>' +
      '<section>' + field('Legal description', record.legal_description) + field('Acreage', record.lot_size_acres) +
      field('Parcel ID', record.parcel_id) + field('Latest deed date', record.latest_deed_date) + '</section>' +
      '</div>' + field('Year built', record.year_built) + field('Lot size (approx. square feet from recorded acreage)', record.lot_size_sqft_approx) +
      field('Property type', record.property_type) +
      (record.coordinate_source === 'official_county_parcel_polygon_centroid'
        ? field('Parcel centroid (derived, not the building location)', [record.latitude, record.longitude].join(', ')) : '') +
      (record.source_reference_url ? '<div>' + link('County extract source', record.source_reference_url) + ' | Extract date: ' + esc(record.source_date || 'not published') + '</div>' : '') +
      (record.source_reference_url ? '<div style="color:#92400e;margin-top:4px;">Living area, bedrooms and bathrooms are not published by Ellis County. They must be confirmed from the county record by the operator.</div>' : '') +
      field('County appraised value (clue only - not an ARV, not a sold comp, not an amount owed)', record.assessed_value == null ? null : '$' + Number(record.assessed_value).toLocaleString('en-US')) +
      (conflicts ? '<div style="margin-top:5px;"><b>Conflicting evidence (prior value retained for audit)</b>' + conflicts + '</div>' : '') +
      '<div>' + link('Open Ellis CAD source', record.source_url || record.bulk_source_url) + '</div></details>';
  }

  function dealFitHtml(explanation) {
    var summary = explanation && explanation.priority || {};
    var best = summary.best_fit || {};
    var fits = safeArray(explanation && explanation.fits);
    if (!summary.band) return '';
    return '<div class="wos-deal-fit" style="font-size:11px;line-height:1.5;margin:6px 0;padding:6px 0;border-top:1px solid #e5e7eb;border-bottom:1px solid #e5e7eb;">' +
      '<div><b>Priority: ' + esc(summary.band.replace(/_/g, ' ')) + '</b> - ' + esc(summary.why) + '</div>' +
      '<div><b>Best fit: ' + esc(best.path || 'Unknown') + ' (' + esc(best.verdict || 'UNKNOWN') + ')</b> - ' + esc(best.why || 'Not established.') + '</div>' +
      '<div><b>Next step:</b> ' + esc(summary.next_step || 'Review the official source.') + '</div>' +
      '<details><summary style="cursor:pointer;color:#2563eb;">Other deal paths</summary>' +
        fits.map(function (item) {
          return '<div style="margin:4px 0;"><b>' + esc(item.path) + ': ' + esc(item.verdict) + '</b> - ' + esc(item.why) +
            '<br>What you need from the seller: ' + esc(item.seller_question) + '</div>';
        }).join('') + '</details>' +
      '<details><summary style="cursor:pointer;color:#2563eb;">What is this?</summary>' +
        dealGlossary.map(function (entry) {
          return '<div style="margin:4px 0;"><b>' + esc(entry.term) + ':</b> ' + esc(entry.definition) + '</div>';
        }).join('') + '</details></div>';
  }

  var sourceStateLabels = {
      LOCKED: 'Needs verification', CALL_READY: 'Phone route recorded', OUTREACH_READY: 'Contact route recorded',
      MAIL_READY: 'Mailing route recorded', NEEDS_CONTACT_SEARCH: 'Contact search needed', NEEDS_SKIP_TRACE: 'Contact lookup needed',
      NEEDS_COMPS: 'Comparable sales needed', TITLE_NEEDED: 'Title review needed', CLOSED_NOT_INTERESTED: 'Closed: not interested',
      CONTACT_COMPLETE: 'Contact recorded', PROPERTY_READY: 'Property research ready', NEEDS_PROPERTY_FACTS: 'Property facts needed',
      NEEDS_VALUE_SOURCE: 'Value evidence needed', INSPECT_NOW: 'Review now', NEEDS_ZIP_REVIEW: 'Postal code needs review',
      SOURCE_PROOF_ONLY: 'Source reference only', REJECTED_GENERIC: 'Not a property lead', NEEDS_IDENTITY: 'Identity needs verification'
  };
  var sourceStateKinds = {
    row: ['LOCKED','CALL_READY','OUTREACH_READY','MAIL_READY','NEEDS_CONTACT_SEARCH','NEEDS_SKIP_TRACE','NEEDS_COMPS','TITLE_NEEDED','CLOSED_NOT_INTERESTED'],
    contact: ['LOCKED','CALL_READY','OUTREACH_READY','MAIL_READY','NEEDS_CONTACT_SEARCH','NEEDS_SKIP_TRACE','CONTACT_COMPLETE'],
    property: ['LOCKED','PROPERTY_READY','NEEDS_COMPS','NEEDS_PROPERTY_FACTS','NEEDS_VALUE_SOURCE'],
    quality: ['INSPECT_NOW','NEEDS_ZIP_REVIEW','SOURCE_PROOF_ONLY','REJECTED_GENERIC','NEEDS_IDENTITY']
  };
  function sourceStateLabel(value, kind) {
    return typeof value === 'string' && typeof kind === 'string' && Object.prototype.hasOwnProperty.call(sourceStateKinds, kind) && sourceStateKinds[kind].indexOf(value) !== -1 ? sourceStateLabels[value] : 'Status not confirmed';
  }

  function enhancedSourceContact(row) {
    return row.contact_summary_authorized === true && window.WOSLeadContact && window.WOSLeadContact.canEnhance(row);
  }

  function rowCard(row, embedded) {
    var callFirst = enhancedSourceContact(row);
    var zipReview = row.quality_bucket === 'NEEDS_ZIP_REVIEW';
    var title = row.normalized_address || row.partial_address || row.headline || 'Source proof row';
    var lines = [];
    lines.push('<div style="font-weight:700;font-size:14px;margin-bottom:4px;">' + esc(title) +
      (zipReview ? ' <span style="font-weight:600;font-size:11px;padding:2px 8px;border-radius:10px;background:#fed7aa;">ZIP MISSING - verify in document</span>' : '') +
      (row.county ? ' <span style="font-weight:500;font-size:11px;color:#6b7280;">(' + esc(row.county) + ' County)</span>' : '') +
      ' <span class="wos-source-state-label" style="display:inline-block;max-width:100%;box-sizing:border-box;vertical-align:middle;font-weight:500;font-size:11px;padding:2px 8px;border-radius:10px;background:' + rowStateColor(row.row_state) + ';">' + esc(row.row_state ? sourceStateLabel(row.row_state, 'row') : sourceStateLabel(row.quality_bucket, 'quality')) + '</span>' + lifecycleChip(row) + saleDateBadge(row) + '</div>');
    lines.push(dealFitHtml(row.deal_fit_explanation));
    if (zipReview && row.subject_address_verified_for_research && row.maps_search_url_review_needed) {
      lines.push('<div style="font-size:12px;">' + link('Maps search (zip unverified - review)', row.maps_search_url_review_needed) + '</div>');
    } else if (!row.subject_address_verified_for_research) {
      lines.push('<div style="font-size:12px;">No verified property address yet.</div>');
    }
    lines.push('<div style="font-size:12px;"><b>Contact status:</b> ' + esc(sourceStateLabel(row.contact_state, 'contact')) + ' - <span style="color:#6b7280;">' + esc(row.contact_state_reason || 'No contact route is ready.') + '</span></div>');
    lines.push('<div style="font-size:12px;"><b>Property status:</b> ' + esc(sourceStateLabel(row.property_state, 'property')) + ' - <span style="color:#6b7280;">' + esc(row.property_state_reason || 'Property work is not ready.') + '</span></div>');
    lines.push('<div style="font-size:12px;"><b>Stored address status:</b> ' + esc(row.address_state_display || row.address_state || 'not recorded') +
      (row.address_state_reason_code && row.address_state_reason_code !== 'stored_state' ? ' (' + esc(row.address_state_reason_code.replace(/_/g, ' ')) + ')' : '') + '</div>');
    lines.push(discoveryHtml(row.discovery, row.queue_key || ''));
    if (row.queue_key_address_mismatch) {
      lines.push('<div style="font-size:12px;color:#92400e;margin-top:4px;"><b>Internal ID warning:</b> ' +
        esc(row.queue_key_contaminated_by === 'sale_venue'
          ? "This lead's internal ID was built from the courthouse address, not the house. The property address above is the sourced one."
          : "This lead's internal ID contains a different address from the sourced property address above.") +
        ' Embedded address: ' + esc(row.queue_key_embedded_address || '') + '. The ID has not been changed.</div>');
    }
    if (row.row_state || row.contact_state || row.property_state) lines.push('<details class="wos-source-status-details" style="font-size:12px;color:#6b7280;"><summary style="min-height:44px;line-height:44px;cursor:pointer;">Source status details</summary><div>Legacy combined state: ' + esc(row.row_state || 'Not recorded') + (row.row_state_reason ? ' - ' + esc(row.row_state_reason) : '') + '</div><div>Contact state: ' + esc(row.contact_state || 'Not recorded') + '</div><div>Property state: ' + esc(row.property_state || 'Not recorded') + '</div></details>');
    var distress = row.distress_evidence || {};
    lines.push('<div style="font-size:12px;margin-top:4px;"><b>Why this lead exists:</b> ' + esc(distress.distress_reason || row.why_this_might_be_a_deal || row.motivation_evidence_text || 'Official source evidence requires review.') + '</div>');
    lines.push('<div style="font-size:12px;"><b>Official event/status:</b> ' + esc(distress.official_event_status || row.status_evidence_text || 'Not published in source') + '</div>');
    lines.push('<div style="margin-top:4px;"><b style="font-size:12px;">Verified money facts</b>' + distressMoneyHtml(row) + '</div>');
    lines.push('<div style="font-size:12px;margin-top:4px;"><b>Source date:</b> ' + esc(distress.source_date || row.source_date || row.sale_date_or_event_date || 'Not published in source') + '</div>');
    lines.push('<div style="font-size:12px;"><b>Last checked:</b> ' + esc(distress.last_checked_at || row.last_checked_at || 'Not recorded') + '</div>');
    lines.push('<div style="font-size:12px;"><b>Freshness:</b> ' + esc(row.lifecycle_status && row.lifecycle_status.status || 'DATE_UNKNOWN_REVERIFY') +
      (row.lifecycle_status && row.lifecycle_status.reason_text ? ' <span style="color:#6b7280;">' + esc(row.lifecycle_status.reason_text) + '</span>' : '') + '</div>');
    if (row.lifecycle_status && row.lifecycle_status.quarantined) {
      lines.push('<div style="font-size:12px;color:#991b1b;"><b>Why quarantined:</b> ' + esc(row.quarantine_reason_code || 'rule not recorded') +
        ' - ' + esc(row.quarantine_reason_text || 'The lifecycle rule requires review.') +
        '<br><b>Quarantined at:</b> ' + esc(row.quarantined_at || 'not recorded') +
        ' | <b>Rule:</b> ' + esc(row.quarantined_by_rule || 'not recorded') +
        '<br><b>What would clear it:</b> ' + esc(row.what_would_clear_it || 'Review official source evidence.') + '</div>');
    }
    lines.push('<div style="font-size:12px;margin-top:3px;"><b>Official proof:</b> ' + link('Open official source', distress.official_source_url || row.source_document_url || row.source_url) + '</div>');
    if (String(row.county || '').toLowerCase() === 'ellis' && String(row.state || '').toUpperCase() === 'TX') {
      lines.push(officialNoticeDossierHtml({
        proposals: row.notice_proposals,
        confirmations: row.notice_confirmations,
        sale_assessment: row.notice_sale_assessment,
        county_appraised_value: row.county_appraisal_record && row.county_appraisal_record.assessed_value,
        document_url: row.notice_scan && row.notice_scan.document_url || row.source_document_url
      }, null, row));
    }
    if (row.sale_venue_address) {
      lines.push('<div style="font-size:12px;margin-top:3px;"><b>Sale location:</b> ' + esc(row.sale_venue_address) + ' <span style="color:#92400e;">(not the subject property)</span>' +
        (row.sale_venue_source_url ? ' ' + link('venue source', row.sale_venue_source_url) : '') + '</div>');
    }
    if (row.subject_address_recovery) {
      lines.push('<div style="font-size:12px;margin-top:3px;color:#166534;"><b>Heading corrected from the source document:</b> sale venue was shown as the property' + (row.subject_address_recovery.skipped_date_prefix ? '; a date fragment appeared between the property label and address' : '') + '</div>');
    }
    var researchLinks = researchLinksHtml(row);
    if (researchLinks) lines.push('<div style="font-size:12px;"><b>Property research:</b> ' + researchLinks + '</div>');
    lines.push('<div style="font-size:11px;color:#374151;margin-top:3px;"><b>Value status:</b> Comps ' + esc(row.screenshot_comp_status || row.comp_status || 'not run') +
      (row.verified_sold_comp_count ? ' (' + esc(row.verified_sold_comp_count) + ' verified)' : '') +
      ' | ARV ' + esc(row.ARV_lock_state || 'ARV_LOCKED_NO_VERIFIED_COMPS') + ' | MAO ' + esc(row.MAO_lock_state || 'unknown') +
      (row.appraisal_clue ? ' | County appraisal clue ' + esc(row.appraisal_clue) + ' (not ARV)' : '') + '</div>');
    lines.push('<div style="font-size:11px;color:#6b7280;margin-top:2px;"><b>ARV lock reason:</b> ' + esc(row.arv_lock_reason || 'ARV stays locked until 3 verified qualifying sold comps pass the strict comp grid.') + '</div>');
    lines.push(leverageDossierHtml(row));
    lines.push(countyAppraisalHtml(row));
    if (row.owner_clue) lines.push('<div style="font-size:12px;">Owner clue: <b>' + esc(row.owner_clue) + '</b>' + (row.official_lookup_status ? ' <span style="color:#6b7280;">(' + esc(row.official_lookup_status) + ')</span>' : '') + '</div>');
    var recordName = row.owner_record && (row.owner_record.owner_name || row.owner_record.taxpayer_name);
    var recordLabel = row.owner_record && row.owner_record.owner_role === 'taxpayer_of_record' ? 'Taxpayer of record' : 'Owner of record';
    if (recordName) {
      lines.push('<div style="font-size:12px;">' + esc(recordLabel) + ': <b>' + esc(recordName) + '</b>' +
        (row.owner_record.is_entity ? ' <span style="font-weight:600;font-size:11px;padding:2px 8px;border-radius:10px;background:#ddd6fe;">ENTITY</span>' : '') +
        (row.owner_record.parcel_id ? ' <span style="color:#6b7280;">Parcel/APN ' + esc(row.owner_record.parcel_id) + '</span>' : '') +
        ' ' + link('owner proof', row.owner_record.source_url) + '</div>');
    }
    if (row.mailing_route && row.mailing_route.value) {
      var taxpayerMail = row.owner_record && row.owner_record.owner_role === 'taxpayer_of_record';
      lines.push('<div style="font-size:12px;">Mailing route: <b>' + esc(row.mailing_route.value) + '</b> ' +
        '<span style="color:#991b1b;">' + esc(taxpayerMail ? 'taxpayer may be a servicer or escrow company, not the owner' : 'mail only - owner of record may differ from occupant') + '</span> ' +
        link('mail proof', row.mailing_route.source_url) + '</div>');
    }
    if (row.business_entity_resolution && (row.business_entity_resolution.status || row.business_entity_resolution.registered_agent_name)) {
      lines.push('<div style="font-size:12px;">Entity lookup: <b>' + esc(row.business_entity_resolution.status || 'review') + '</b>' +
        (row.business_entity_resolution.registered_agent_name ? ' Agent: <b>' + esc(row.business_entity_resolution.registered_agent_name) + '</b>' : '') +
        (row.business_entity_resolution.registered_agent_address ? ' - ' + esc(row.business_entity_resolution.registered_agent_address) : '') +
        ' <span style="color:#991b1b;">registered agent is not the seller</span> ' + link('entity proof', row.business_entity_resolution.source_url) + '</div>');
    }
    var links = link('Best click', row.best_link_to_click_first_safe) + link('Auction', row.auction_url);
    if (links) lines.push('<div style="font-size:12px;margin:3px 0;">' + links + '</div>');
    var contactRoutes = contactRoutesHtml(row);
    if (contactRoutes) lines.push(contactRoutes);
    lines.push(phoneReadinessHtml(row));
    if (row.foreclosure_type || row.source_row_reference || row.filing_period) {
      lines.push('<div style="font-size:12px;color:#374151;">' +
        (row.foreclosure_type ? 'Type: <b>' + esc(row.foreclosure_type) + '</b> ' : '') +
        (row.source_row_reference ? 'Doc #<b>' + esc(row.source_row_reference) + '</b> ' : '') +
        (row.filing_period ? 'Filing period <b>' + esc(row.filing_period) + '</b> <span style="color:#991b1b;">(not a sale date)</span>' : '') +
        '</div>');
    }
    if (safeArray(row.verified_comps).length) {
      lines.push('<div style="font-size:11px;color:#065f46;margin-top:2px;">Verified comps: ' +
        safeArray(row.verified_comps).map(function (c) {
          var compLabel = c.comp_address || (c.comp_identity_kind === 'parcel_id_only' ? 'parcel only - no street address on the public record' : '');
          return esc(compLabel) + ' $' + esc(String(c.sold_price)) + ' (' + esc(c.sold_date) + ') ' +
            (c.source_kind === 'paid_api' ? esc(c.provider_name || '') + ' - ' + esc(c.price_basis || '') + ' ' : '') +
            link(c.source_kind === 'paid_api' ? 'provider record' : 'public record', c.source_url);
        }).join(' | ') + '</div>');
    }
    if (row.next_comp_action) lines.push('<div style="font-size:11px;color:#374151;">Comp action: ' + esc(row.next_comp_action) + '</div>');
    lines.push('<div style="font-size:12px;margin-top:3px;">Next action: <b>' + esc(row.next_best_action || 'review') + '</b>' +
      (row.missing_fields && row.missing_fields.length ? ' <span style="color:#6b7280;">Missing: ' + esc(row.missing_fields.join(', ')) + '</span>' : '') + '</div>');
    if (row.row_state_next_action) {
      lines.push('<div style="font-size:12px;color:#1f2937;margin-top:2px;">Work-queue action: <b>' + esc(row.row_state_next_action) + '</b></div>');
    }
    if (!callFirst) lines.push(contactWorkflowControl(row));
    lines.push(ledgerList(row));
    if (safeArray(row.seller_questions).length) {
      lines.push('<details style="margin-top:4px;font-size:12px;"><summary style="cursor:pointer;color:#2563eb;">Seller questions (' + row.seller_questions.length + ')</summary><ul style="margin:4px 0 0 18px;padding:0;">' +
        safeArray(row.seller_questions).map(function (q) { return '<li>' + esc(q) + '</li>'; }).join('') + '</ul></details>');
    }
    if (safeArray(row.blocked_sources).length) {
      lines.push('<div style="font-size:11px;color:#991b1b;margin-top:3px;">Blocked: ' + esc(safeArray(row.blocked_sources).map(function (b) { return b.source + ' (' + b.reason + ')'; }).join('; ')) + '</div>');
    }
    var content = lines.join('');
    if (callFirst) {
      var contactMarket = selectedMarket();
      var dateField = row.sale_date_source_field;
      var saleFields = ['sale_date', 'auction_date', 'date_of_sale', 'trustee_sale_date', 'foreclosure_sale_date'];
      var dateOrigin = dateField === 'event_date' ? row.event_date_origin : row.sale_date_or_event_date_origin;
      var saleOrigin = saleFields.indexOf(dateField) !== -1 ||
        ['event_date', 'sale_date_or_event_date'].indexOf(dateField) !== -1 && saleFields.indexOf(dateOrigin) !== -1;
      var sourceDateKnown = saleOrigin && row[dateField] && row.sale_date_parse_status === 'parsed' && row.sale_date_iso;
      var dateLabel = sourceDateKnown
        ? 'Sale date from source: ' + row[dateField] : 'Sale date not confirmed - ask on the call.';
      var debt = row.leverage_dossier && row.leverage_dossier.debt || {};
      var debtClues = [['Original loan amount - not the current payoff.', debt.original_loan_amount], ['Recorded lien amount', debt.lien_amounts],
        ['Property tax due', debt.tax_due], ['Judgment amount', debt.judgment_amount]]
        .filter(function (item) {
          var fact = item[1], proof = fact && fact.provenance || {};
          return fact && ['VERIFIED', 'CLUE'].indexOf(fact.status) !== -1 && fact.value != null &&
            typeof proof.source_kind === 'string' && proof.source_kind.trim() && typeof proof.evidence_text === 'string' && proof.evidence_text.trim() &&
            /^https?:\/\/[^@\s/]+(?:\/|$)/i.test(String(proof.source_url || ''));
        })
        .map(function (item) { return dossierFact(item[0], item[1]); }).join('') || '<p>Debt not verified.</p>';
      content = '<div class="lc-source-address">' + esc(window.WOSLeadContact.addressLine(row) || title) + '</div>' +
        window.WOSLeadContact.markup(row, { city: contactMarket.city, county: contactMarket.county, state: contactMarket.state }) +
        '<p><b>Why they may sell:</b> ' + esc(distress.distress_reason || row.why_this_might_be_a_deal || row.motivation_evidence_text || 'Motivation not confirmed - review the source.') + '</p>' +
        '<p>' + esc(dateLabel) + '</p>' +
        (sourceDateKnown && saleDateInfo(row).passed ? '<p>Sale date passed - confirm ownership first.</p>' : '') +
        '<div><b>Debt clues</b>' + debtClues + '</div>' +
        '<p><b>Equity band:</b> Unknown - value and current debt need verification.</p>' +
        '<p><b>Next step:</b> ' + esc(row.row_state_next_action || row.next_best_action || 'Review the source before contacting anyone.') + '</p>' +
        '<details class="lc-source-details"><summary>Source details</summary><div class="lc-source-technical">' + lines.slice(1).join('') + '</div></details>' + contactWorkflowControl(row);
    }
    return '<div class="wos-public-deal-row' + (callFirst ? ' lc-source-card' : '') + '" data-queue-key="' + esc(row.queue_key || '') + '" style="' +
      (callFirst ? '' : embedded ? 'padding:8px 0;background:#fff;' : 'border:1px solid #e5e7eb;border-radius:8px;padding:10px 12px;margin-bottom:8px;background:#fff;') + '">' + content + '</div>';
  }

  function propertyGroupCard(group, rowsByKey) {
    var members = safeArray(group.member_queue_keys).map(function (key) { return rowsByKey[key]; }).filter(Boolean);
    var primary = rowsByKey[group.primary_member] || members[0];
    if (!primary) return '';
    var ordered = [primary].concat(members.filter(function (row) { return row.queue_key !== primary.queue_key; }));
    var title = primary.normalized_address || primary.partial_address || primary.headline || 'Unresolved property identity';
    var memberList = ordered.map(function (row, index) {
      return '<details class="wos-property-member"' + (index === 0 ? ' open' : '') +
        ' style="border-top:1px solid #e5e7eb;margin-top:5px;padding-top:5px;">' +
        '<summary style="cursor:pointer;font-size:11px;color:#374151;">' + esc(row.source_family || 'Source row') +
        ' | ' + esc(row.queue_key || '') + ' | ' + esc(row.row_state || 'status unknown') + '</summary>' +
        rowCard(row, true) + '</details>';
    }).join('');
    return '<div class="wos-property-group" data-property-group="' + esc(group.group_id || '') +
      '" style="border:1px solid #cbd5e1;border-radius:8px;padding:9px 11px;margin-bottom:8px;background:#fff;">' +
      '<div style="font-weight:700;font-size:13px;">' + esc(title) + ' <span style="font-size:11px;font-weight:600;color:#475569;">' +
      esc(group.member_count || 1) + ' source' + (Number(group.member_count || 1) === 1 ? '' : 's') + '</span></div>' +
      '<div style="font-size:11px;color:#64748b;">' + esc(group.primary_selection_reason || '') +
      (group.soonest_sale_or_event_date ? ' | Soonest event: ' + esc(group.soonest_sale_or_event_date) : '') + '</div>' +
      memberList + '</div>';
  }

  var BLOCKED_SUBREASON_ORDER = [
    'SALE_PASSED',
    'SUPERSEDED_DUPLICATE',
    'UNVERIFIABLE',
    'LOCKED_NO_COMPLETE_ADDRESS',
    'LOCKED_NO_SOURCED_IDENTITY',
    'RESEARCH_REFERENCE_BAD_SKIPPED',
    'LOCKED_OTHER'
  ];

  var BLOCKED_SUBREASON_LABELS = {
    SALE_PASSED: 'Sale Passed',
    SUPERSEDED_DUPLICATE: 'Superseded Duplicate',
    UNVERIFIABLE: 'Unverifiable',
    LOCKED_NO_COMPLETE_ADDRESS: 'Missing Complete Address',
    LOCKED_NO_SOURCED_IDENTITY: 'Missing Sourced Identity',
    RESEARCH_REFERENCE_BAD_SKIPPED: 'Research / Reference and Bad / Skipped',
    LOCKED_OTHER: 'Locked Other'
  };

  var BLOCKED_SUBREASON_ACTIONS = {
    LOCKED_NO_COMPLETE_ADDRESS: 'Verify the complete address from the source document.',
    LOCKED_NO_SOURCED_IDENTITY: 'Run or await the public owner/taxpayer record lookup.',
    SALE_PASSED: 'Verify a repost only if a newer source document exists.',
    SUPERSEDED_DUPLICATE: 'Confirm the richer duplicate row is the one to work.',
    UNVERIFIABLE: 'No usable address or source document; leave parked.',
    RESEARCH_REFERENCE_BAD_SKIPPED: 'Reference only; not a callable lead.',
    LOCKED_OTHER: 'Unclassified; report the reason to engineering.'
  };

  function rowIsResearchReferenceBadSkipped(row) {
    return row.quality_bucket === 'SOURCE_PROOF_ONLY' ||
      row.quality_bucket === 'REJECTED_GENERIC';
  }

  function blockedSubreasonForLoadedRow(row) {
    var status = row.lifecycle_status && row.lifecycle_status.status;
    if (rowIsResearchReferenceBadSkipped(row)) return 'RESEARCH_REFERENCE_BAD_SKIPPED';
    if (status === 'SUPERSEDED_DUPLICATE') return 'SUPERSEDED_DUPLICATE';
    if (status === 'UNVERIFIABLE') return 'UNVERIFIABLE';
    if (status === 'SALE_PASSED') return 'SALE_PASSED';
    if (!row.normalized_address) return 'LOCKED_NO_COMPLETE_ADDRESS';
    if (/owner|taxpayer|identity/i.test(row.row_state_reason || '')) return 'LOCKED_NO_SOURCED_IDENTITY';
    return 'LOCKED_OTHER';
  }

  function selectedMarketBreakdown(data) {
    var breakdown = data && data.blocked_inventory_breakdown || {};
    var key = selectedMarketStoreKey();
    var markets = safeArray(breakdown.markets);
    return markets.find(function (entry) { return entry && entry.market_key === key; }) || null;
  }

  function blockedInventoryGroups(data, segment, rows, color, renderRows) {
    var breakdown = selectedMarketBreakdown(data);
    if (!breakdown) {
      return '<details style="margin-top:8px;">' +
        '<summary style="cursor:pointer;font-size:13px;font-weight:700;color:#111827;padding:6px 8px;border-radius:7px;background:' + (color || '#fecaca') + ';">Blocked / Quarantined (' + esc(String(segment && segment.count || 0)) + ')</summary>' +
        (rows.length ? '<div style="margin-top:7px;">' + renderRows(rows) + '</div>' : '<div style="font-size:12px;color:#6b7280;padding:7px 4px;">No loaded blocked row details.</div>') +
        '</details>';
    }
    var byReason = {};
    rows.forEach(function (row) {
      var reason = blockedSubreasonForLoadedRow(row);
      if (!byReason[reason]) byReason[reason] = [];
      byReason[reason].push(row);
    });
    var order = safeArray(data && data.blocked_inventory_breakdown && data.blocked_inventory_breakdown.subreason_order).length
      ? safeArray(data.blocked_inventory_breakdown.subreason_order)
      : BLOCKED_SUBREASON_ORDER;
    var counts = breakdown.counts || {};
    var groups = order.map(function (reason) {
      var count = Number(counts[reason] || 0);
      var loadedRows = safeArray(byReason[reason]);
      if (!count && !loadedRows.length) return '';
      var samples = reason === 'LOCKED_OTHER' && safeArray(breakdown.locked_other_reason_samples).length
        ? '<div style="font-size:11px;color:#991b1b;margin-top:4px;">Reason samples: ' + esc(breakdown.locked_other_reason_samples.join(' | ')) + '</div>'
        : '';
      if (reason === 'RESEARCH_REFERENCE_BAD_SKIPPED' && breakdown.research_reference_bad_skipped) {
        var split = breakdown.research_reference_bad_skipped.rejected_reason_distribution || {};
        var splitText = Object.keys(split).sort(function (a, b) {
          return Number(split[b] || 0) - Number(split[a] || 0) || a.localeCompare(b);
        }).slice(0, 6).map(function (key) {
          return key + ': ' + split[key];
        }).join(' | ');
        if (splitText) {
          samples += '<div style="font-size:11px;color:#7c2d12;margin-top:4px;">Rejected/source-proof split: ' + esc(splitText) + '</div>';
        }
      }
      var unloaded = loadedRows.length < count
        ? '<div style="font-size:12px;color:#6b7280;padding:7px 4px;">' + esc(String(count - loadedRows.length)) + ' row detail' + (count - loadedRows.length === 1 ? ' is' : 's are') + ' outside the first 100 loaded rows; count and next action are still shown.</div>'
        : '';
      return '<details style="margin-top:7px;">' +
        '<summary style="cursor:pointer;font-size:12px;font-weight:700;color:#111827;padding:6px 8px;border-radius:7px;background:#fee2e2;">' +
        esc(BLOCKED_SUBREASON_LABELS[reason] || reason) + ' (' + esc(String(count)) + ')</summary>' +
        '<div style="font-size:12px;color:#374151;margin-top:6px;">Next action: <b>' + esc(BLOCKED_SUBREASON_ACTIONS[reason] || BLOCKED_SUBREASON_ACTIONS.LOCKED_OTHER) + '</b></div>' +
        samples +
        (loadedRows.length ? '<div style="margin-top:7px;">' + renderRows(loadedRows) + '</div>' : '') +
        unloaded +
        (!loadedRows.length && !unloaded ? '<div style="font-size:12px;color:#6b7280;padding:7px 4px;">No rows in this blocked subreason.</div>' : '') +
        '</details>';
    }).join('');
    if (!groups) groups = '<div style="font-size:12px;color:#6b7280;padding:7px 4px;">No blocked inventory in this market.</div>';
    return '<details style="margin-top:8px;">' +
      '<summary style="cursor:pointer;font-size:13px;font-weight:700;color:#111827;padding:6px 8px;border-radius:7px;background:' + (color || '#fecaca') + ';">Blocked / Quarantined (' + esc(String(segment && segment.count || breakdown.total_inventory || 0)) + ') - grouped by reason</summary>' +
      '<div style="font-size:11px;color:#6b7280;margin-top:5px;">blocked_inventory_breakdown returns counts and queue keys only; row details appear only when already loaded in this snapshot response.</div>' +
      groups +
      '</details>';
  }

  function panelBox(title, subtitle, bodyHtml, accent) {
    return '<div style="border:1px solid ' + (accent || '#d1d5db') + ';border-radius:10px;padding:10px 12px;margin-bottom:10px;background:#fff;">' +
      '<div style="font-weight:700;font-size:14px;margin-bottom:2px;">' + title + '</div>' +
      (subtitle ? '<div style="font-size:11px;color:#6b7280;margin-bottom:6px;">' + subtitle + '</div>' : '') +
      bodyHtml + '</div>';
  }

  function isActionableRow(row) {
    return row.quality_bucket === 'INSPECT_NOW' || row.quality_bucket === 'NEEDS_ZIP_REVIEW' ||
      row.row_state === 'CALL_READY' || row.row_state === 'OUTREACH_READY' || row.row_state === 'MAIL_READY';
  }

  function minutesUntil(iso) {
    if (!iso) return null;
    var diff = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
    return isNaN(diff) ? null : diff;
  }

  function upcomingSaleRow(rows) {
    var upcoming = rows.map(function (row) {
      return { row: row, info: saleDateInfo(row) };
    }).filter(function (item) {
      if (String(item.row.county || '').toLowerCase() === 'ellis' && item.row.notice_sale_assessment &&
          item.row.notice_sale_assessment.sale_status !== 'SCHEDULED') return false;
      return item.info.iso && !item.info.passed;
    }).sort(function (a, b) {
      if (a.info.iso !== b.info.iso) return a.info.iso.localeCompare(b.info.iso);
      return String(a.row.normalized_address || a.row.partial_address || a.row.headline || '')
        .localeCompare(String(b.row.normalized_address || b.row.partial_address || b.row.headline || ''));
    });
    return upcoming.length ? upcoming[0] : null;
  }

  function topUrgentAddresses(rows) {
    return rows.filter(function (row) {
      var riskFlags = Array.isArray(row.risk_flags) ? row.risk_flags : [];
      var excluded = row.row_state === 'LOCKED' ||
        riskFlags.indexOf('ADDRESS_PREFIX_SUSPECTED_VERIFY_DOCUMENT') !== -1 ||
        riskFlags.indexOf('SALE_DATE_PASSED_VERIFY_STATUS') !== -1;
      var sale = saleDateInfo(row);
      var eligible = row.row_state === 'CALL_READY' ||
        row.row_state === 'MAIL_READY' ||
        (sale.iso && !sale.passed) ||
        row.quality_bucket === 'INSPECT_NOW' ||
        row.quality_bucket === 'NEEDS_ZIP_REVIEW';
      return !excluded && eligible && Boolean(row.normalized_address || row.partial_address);
    }).sort(function (a, b) {
      var aSale = saleDateInfo(a);
      var bSale = saleDateInfo(b);
      function rank(row, sale) {
        if (row.row_state === 'CALL_READY') return 0;
        if (row.row_state === 'MAIL_READY') return 1;
        if (sale.iso && !sale.passed) return 2;
        if (row.quality_bucket === 'INSPECT_NOW') return 3;
        return 4;
      }
      var aRank = rank(a, aSale);
      var bRank = rank(b, bSale);
      if (aRank !== bRank) return aRank - bRank;
      if (aRank === 2 && aSale.iso !== bSale.iso) return aSale.iso.localeCompare(bSale.iso);
      return String(a.normalized_address || a.partial_address).localeCompare(
        String(b.normalized_address || b.partial_address)
      );
    }).slice(0, 3);
  }

  function urgentContextLabel(row) {
    if (row.row_state === 'CALL_READY') return 'CALL_READY';
    if (row.row_state === 'MAIL_READY') return 'MAIL_READY';
    var sale = saleDateInfo(row);
    if (sale.iso && !sale.passed) return 'Sale in ' + sale.days + ' days';
    return row.quality_bucket || 'REVIEW';
  }

  function dailyMachinePanel(data, rows) {
    var c = data.counts || {};
    var batch = data.batch;
    var daily = data.daily || {};
    var autoRun = data.auto_run || {};
    var today = new Date().toISOString().slice(0, 10);
    var actionableToday = rows.filter(function (r) {
      return isActionableRow(r) && String(r.first_seen_at || '').slice(0, 10) === today;
    }).length;
    var eta = minutesUntil(autoRun.next_run_at);
    var statusChip = autoRun.enabled
      ? chip('AUTO-RUN', 'ON every ' + (autoRun.interval_minutes || 20) + ' min', '#bbf7d0') +
        (eta != null ? chip('Next run', eta <= 0 ? 'due now' : 'in ~' + eta + ' min', '#bfdbfe') : '') +
        chip('Runs today', (autoRun.runs_today || 0) + '/' + (autoRun.daily_cap || 24))
      : chip('AUTO-RUN', 'OFF - flip the switch above to collect deals all day', '#fecaca');
    var statChips = [
      chip('Batches today', daily.batches_today || 0),
      chip('New rows today', c.today_rows || 0, '#ddd6fe'),
      chip('Address rows today', daily.address_rows_today || 0, '#ddd6fe'),
      chip('Actionable today', actionableToday, '#fde68a'),
      chip('OCR rows today', daily.ocr_address_rows_today || 0),
      chip('CALL_READY', c.call_ready || 0, '#bbf7d0'),
      chip('MAIL_READY', c.mail_ready || 0, '#ccfbf1'),
      chip('Needs contact search', c.needs_contact_search || 0, '#e0f2fe'),
      chip('Needs skip trace', c.needs_skip_trace || 0, '#fed7aa'),
      chip('ZIP review', c.needs_zip_review || 0, '#fed7aa'),
      chip('INSPECT_NOW', c.inspect_now || 0, '#fde68a'),
      chip('Quarantined', c.quarantined || 0, '#fecaca'),
      chip('Source rows', c.rows_total || c.total_rows || 0) +
      chip('Distinct properties', c.properties_total || 0, '#dbeafe')
    ].join('');
    var meta = batch
      ? '<div style="font-size:12px;color:#4b5563;margin-top:6px;">Last batch ' + esc(String(batch.run_at).replace('T', ' ').slice(0, 16)) + ' - ' + esc(batch.new_rows) + ' new, ' + esc(batch.refreshed_rows) + ' refreshed, ' + esc(batch.rejected_generic_count || 0) + ' generic rejected' + (batch.board_blocker_summary ? ' - blocker: ' + esc(batch.board_blocker_summary) : '') + '</div>'
      : '<div style="font-size:12px;color:#4b5563;margin-top:6px;">No batch yet - click "Run next free batch" or turn auto-run on.</div>';
    var ocrLine = '';
    if (batch && batch.ocr) {
      ocrLine = '<div style="font-size:11px;color:#4b5563;margin-top:4px;">OCR: ' +
        esc(batch.ocr.ocr_documents_attempted) + ' scanned docs attempted, ' +
        esc(batch.ocr.ocr_documents_succeeded) + ' read, ' +
        esc(batch.ocr.ocr_rows_with_address) + ' address rows (review recommended), ' +
        (batch.ocr.ocr_retry_documents ? esc(batch.ocr.ocr_retry_documents) + ' retried at higher scale, ' : '') +
        'quality ' + esc(batch.ocr.ocr_text_quality_score || 0) + '/100, ' +
        esc(batch.ocr.ocr_skipped_oversize) + ' oversize skipped, ' +
        esc(batch.ocr.ocr_failures) + ' failed.</div>';
    }
    var reextractionLine = '';
    if (batch && batch.document_reextraction) {
      var doc = batch.document_reextraction;
      reextractionLine = '<div style="font-size:11px;color:#4b5563;margin-top:4px;">Document re-extraction: ' +
        esc(doc.selected_count || 0) + ' stored rows selected, ' +
        esc(doc.complete_address_recovered_count || 0) + ' complete addresses recovered, ' +
        esc(doc.needs_zip_review_recovered_count || 0) + ' moved to ZIP/address review, ' +
        esc(doc.no_recovery_count || 0) + ' no recovery, ' +
        esc(doc.blocked_count || 0) + ' blocked, ' +
        esc(doc.failed_count || 0) + ' failed.</div>';
    }
    var phoneEvidenceLine = '';
    if (batch && Number(batch.date_unknown_contact_evidence_selected_count || 0) > 0) {
      phoneEvidenceLine = '<div style="font-size:11px;color:#4b5563;margin-top:4px;">Phone evidence: ' +
        esc(batch.date_unknown_contact_evidence_selected_count) +
        ' unknown-date rows searched for source-backed phone clues. Any phone remains locked until the current lead status is verified.</div>';
    }
    var errLine = autoRun.last_error
      ? '<div style="font-size:11px;color:#991b1b;margin-top:4px;">Last auto-run error: ' + esc(autoRun.last_error) + '</div>' : '';
    var blockers = '';
    var coverage = batch && batch.source_coverage;
    if (coverage && coverage.length) {
      var blocked = coverage.filter(function (item) { return item.blocked_reason; });
      if (blocked.length) {
        blockers = '<div style="font-size:11px;color:#991b1b;margin-top:4px;">Source blockers: ' +
          blocked.map(function (item) { return esc((item.county || item.source_id) + ' (' + item.blocked_reason + ')'); }).join(', ') + '</div>';
      }
    }
    return panelBox('Daily Deal Machine',
      selectedMarketLabel() + ' - free public sources only - Preview: not saved yet.',
      '<div style="margin-bottom:4px;">' + statusChip + '</div><div>' + statChips + fullIdentityCountChips(data) + '</div>' + meta + ocrLine + reextractionLine + phoneEvidenceLine + errLine + blockers + coverageTable(batch),
      autoRun.enabled ? '#86efac' : '#fca5a5');
  }

  function zipReviewCard(row) {
    return '<div style="border:1px solid #fed7aa;border-radius:10px;padding:8px 12px;margin-bottom:6px;background:#fff;">' +
      '<div style="font-weight:700;font-size:13px;">' + esc(row.partial_address || row.headline || '') +
      ' <span style="font-weight:600;font-size:11px;padding:2px 8px;border-radius:10px;background:#fed7aa;">ZIP MISSING</span>' +
      (row.county ? ' <span style="font-weight:500;font-size:11px;color:#6b7280;">(' + esc(row.county) + ' County)</span>' : '') + '</div>' +
      '<div style="font-size:12px;margin-top:3px;">' +
      link('Open official document (find the zip here)', row.source_document_url || row.source_url) +
      (row.subject_address_verified_for_research
        ? link('Maps search (property address)', addressSearchLinks(row.normalized_address).filter(function (entry) { return entry.label === 'Google Maps'; })[0].url)
        : '<span>No verified property address yet.</span>') + '</div>' +
      (row.census_zip_suggestion
        ? '<div style="font-size:12px;margin-top:3px;color:#065f46;">US Census geocoder suggests zip <b>' + esc(row.census_zip_suggestion) + '</b>' +
          (row.census_matched_address ? ' (' + esc(row.census_matched_address) + ')' : '') + ' - confirm it in the document.</div>'
        : '') +
      '<div style="font-size:12px;margin-top:3px;">Next action: <b>' + esc(row.next_best_action || 'VERIFY_ZIP_FROM_SOURCE_DOCUMENT') + '</b></div>' +
      '</div>';
  }

  function zipReviewPanel(rows) {
    var zipRows = rows.filter(function (r) { return r.quality_bucket === 'NEEDS_ZIP_REVIEW'; });
    var body = zipRows.length
      ? zipRows.map(zipReviewCard).join('')
      : '<div style="font-size:12px;color:#6b7280;">No zip-review rows right now. New ones appear when OCR reads a street + city but the zip is unreadable.</div>';
    return panelBox('ZIP Review <span style="font-weight:600;font-size:11px;padding:2px 8px;border-radius:10px;background:#fed7aa;">' + zipRows.length + '</span>',
      'Real addresses from official documents with an unreadable zip. Open the document, read the zip yourself, then search. Never guess or fake a zip.',
      body, '#fdba74');
  }

  function dealDeskMetrics(data) {
    var c = data && data.counts || {};
    var queueCounts = data && data.lead_operations_queue && data.lead_operations_queue.counts || {};
    var callReady = Number(queueCounts.CALL_READY || 0);
    var outreachReady = Number(queueCounts.OUTREACH_READY || 0);
    var mailReady = Number(queueCounts.MAIL_READY || 0);
    return {
      call_ready: callReady,
      outreach_ready: outreachReady,
      mail_ready: mailReady,
      actionable_now: callReady + outreachReady + mailReady,
      actionable_today: Number(c.actionable_today || 0)
    };
  }

  function lifecycleAggregateHtml(data) {
    var aggregate = data && data.lifecycle_aggregate || {};
    var counts = aggregate.counts || {};
    var statuses = ['FRESH', 'AGING', 'SALE_PASSED', 'REPOSTED_OR_REPLACED', 'SOURCE_NO_LONGER_LISTED', 'DATE_UNKNOWN_REVERIFY', 'UNVERIFIABLE'];
    var normalization = data && data.full_snapshot_date_normalization_summary || {};
    var linkAudit = normalization.address_link_audit || {};
    return '<div style="margin-top:6px;padding-top:6px;border-top:1px solid #e5e7eb;">' +
      '<div style="font-size:11px;font-weight:700;color:#374151;margin-bottom:3px;">Full-market freshness (' + esc(aggregate.population_total || 0) + ' rows)</div>' +
      statuses.map(function (status) { return chip(status, Number(counts[status] || 0), '#f3f4f6'); }).join('') +
      '<div style="font-size:10px;color:#4b5563;margin-top:4px;">Full snapshot date formats: ' +
      Object.keys(normalization.sale_date_parse_status_counts || {}).map(function (key) { return esc(key) + ' ' + esc(normalization.sale_date_parse_status_counts[key]); }).join(' | ') +
      ' | parsed date fields newly available: ' + esc(normalization.newly_parsed_sale_date_count || 0) +
      ' | rows leaving quarantine: ' + esc(Object.keys(normalization.moved_out_of_quarantine_by_prior_reason || {}).reduce(function (sum, key) { return sum + Number(normalization.moved_out_of_quarantine_by_prior_reason[key] || 0); }, 0)) +
      ' | mismatched address-link rows: ' + esc(linkAudit.rows_with_mismatched_address_links || 0) + '</div>' +
      (normalization.top_failed_verbatim_values ? '<div style="font-size:10px;color:#6b7280;margin-top:2px;">Top ambiguous date text: ' +
        esc(safeArray(normalization.top_failed_verbatim_values.ambiguous).map(function (item) { return item.value + ' (' + item.count + ')'; }).join(' | ') || 'none') +
        '<br>Top unparsed date text: ' + esc(safeArray(normalization.top_failed_verbatim_values.unparsed).map(function (item) { return item.value + ' (' + item.count + ')'; }).join(' | ') || 'none') + '</div>' : '') +
      '</div>';
  }

  function dealDeskCard(data, rows) {
    var c = data.counts || {};
    var daily = data.daily || {};
    var autoRun = data.auto_run || {};
    var metrics = dealDeskMetrics(data);
    var soonest = upcomingSaleRow(rows);
    var urgent = topUrgentAddresses(rows);
    var summary = [
      chip('Source rows', c.rows_total || c.total_rows || 0),
      chip('Distinct properties', c.properties_total || 0, '#dbeafe'),
      chip('CALL_READY', metrics.call_ready, '#bbf7d0'),
      chip('OUTREACH_READY', metrics.outreach_ready, '#dbeafe'),
      chip('MAIL_READY', metrics.mail_ready, '#ccfbf1'),
      chip('INSPECT_NOW', c.inspect_now || 0, '#fde68a'),
      chip('ZIP review', c.needs_zip_review || 0, '#fed7aa'),
      chip('New today', c.today_rows || 0, '#ddd6fe'),
      fullIdentityCountChips(data)
    ].join('');
    var nextAuction = soonest
      ? '<div style="font-size:12px;color:#374151;margin-top:6px;">Next auction: <b>' + esc(soonest.row.normalized_address || soonest.row.partial_address || soonest.row.headline || 'source row') + '</b> - ' +
        esc(soonest.row.sale_date_or_event_date || soonest.info.iso) + ' (in ' + esc(soonest.info.days) + ' days)</div>'
      : '';
    var urgentText = urgent.length
      ? '<div style="font-size:12px;color:#374151;margin-top:6px;">Top urgent: ' + urgent.map(function (row) {
        return '<span style="display:inline-block;margin-right:8px;"><b>' + esc(row.normalized_address || row.partial_address) + '</b> ' +
          '<span style="display:inline-block;padding:1px 6px;border-radius:8px;background:#e5e7eb;font-size:10px;font-weight:700;">' + esc(urgentContextLabel(row)) + '</span></span>';
      }).join('') + '</div>'
      : '<div style="font-size:12px;color:#6b7280;margin-top:6px;">No clean actionable rows yet. Review Deal Finder or wait for the next batch.</div>';
    var finder = (typeof navigate === 'function')
      ? '<button type="button" onclick="navigate(\'findme_scout\', this)" style="padding:7px 12px;border-radius:8px;border:1px solid #2563eb;background:#2563eb;color:#fff;font-size:12px;cursor:pointer;">Open Deal Finder</button>'
      : '<a href="#" style="color:#2563eb;text-decoration:underline;font-size:12px;">Open Deal Finder</a>';
    return panelBox('Today\'s Deal Desk',
      selectedMarketLabel() + ' - Dashboard summary for what is urgent now.',
      '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">' +
        (autoRun.enabled ? chip('AUTO-RUN', 'ON every ' + (autoRun.interval_minutes || 20) + ' min', '#bbf7d0') : chip('AUTO-RUN', 'OFF', '#fecaca')) +
        chip('Batches today', daily.batches_today || 0) +
        chip('Actionable now', metrics.actionable_now, '#bbf7d0') +
        chip('Actionable today', metrics.actionable_today, '#fde68a') +
      '</div>' +
      '<div style="margin-top:4px;">' + summary + '</div>' +
      lifecycleAggregateHtml(data) +
      nextAuction +
      urgentText +
      '<div style="margin-top:8px;">' + finder + '</div>',
      autoRun.enabled ? '#86efac' : '#fca5a5');
  }

  function countyOnboardingPanel(data) {
    var onboarding = data.county_onboarding || {};
    var counts = onboarding.readiness_counts || {};
    var plan = onboarding.throughput_plan || onboarding.market_plan || {};
    var counties = Array.isArray(onboarding.counties) ? onboarding.counties : [];
    var allocations = Array.isArray(plan.allocations) ? plan.allocations : [];
    var countyRows = counties.length
      ? counties.slice(0, 8).map(function (county) {
        return '<tr>' +
          '<td style="padding:2px 8px;border-bottom:1px solid #eef2ff;">' + esc(county.county || '') + '</td>' +
          '<td style="padding:2px 8px;border-bottom:1px solid #eef2ff;">' + esc(county.state || '') + '</td>' +
          '<td style="padding:2px 8px;border-bottom:1px solid #eef2ff;">' + esc(county.metro || '') + '</td>' +
          '<td style="padding:2px 8px;border-bottom:1px solid #eef2ff;">' + esc(county.tier || '') + '</td>' +
          '<td style="padding:2px 8px;border-bottom:1px solid #eef2ff;">' + esc(county.status || '') + '</td>' +
          '<td style="padding:2px 8px;border-bottom:1px solid #eef2ff;">' + esc((county.open_legs || []).join(', ')) + '</td>' +
          '<td style="padding:2px 8px;border-bottom:1px solid #eef2ff;color:#991b1b;">' + esc(county.blocked_reason || '') + '</td>' +
          '<td style="padding:2px 8px;border-bottom:1px solid #eef2ff;color:#6b7280;">' + esc(county.hypothesis || '') + '</td>' +
          '</tr>';
      }).join('')
      : '<tr><td colspan="8" style="padding:4px 8px;color:#6b7280;">No county onboarding registry entries yet.</td></tr>';
    var allocationList = allocations.length
      ? '<div style="font-size:11px;color:#374151;margin-top:6px;">Throughput plan: ' + allocations.slice(0, 10).map(function (entry) {
        return esc(entry.county || entry.market_key || '') + ' ' + esc(entry.allocated_slots || 0) + ' (' + esc(entry.budget_class || '') + ')';
      }).join(' | ') + '</div>'
      : '';
    return panelBox('County Onboarding',
      'Candidate counties, probe artifacts, and throughput snapshots for the next markets.',
      '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">' +
        chip('Counties', counts.total_counties || counties.length || 0) +
        chip('Open legs', counts.open_leg_count || 0, '#ddd6fe') +
        chip('Blocked', counts.blocked_count || 0, '#fecaca') +
        chip('Active markets', plan.active_market_count || 0, '#bbf7d0') +
        chip('Piloting markets', plan.piloting_market_count || 0, '#bfdbfe') +
        chip('Candidate markets', plan.candidate_market_count || 0, '#fed7aa') +
      '</div>' +
      (onboarding.generated_at ? '<div style="font-size:11px;color:#6b7280;margin-top:4px;">Generated ' + esc(onboarding.generated_at) + '</div>' : '') +
      (onboarding.artifact_path ? '<div style="font-size:11px;color:#6b7280;margin-top:2px;">Artifact: ' + esc(onboarding.artifact_path) + '</div>' : '') +
      allocationList +
      '<div style="margin-top:6px;overflow:auto;">' +
      '<table style="width:100%;font-size:11px;border-collapse:collapse;">' +
      '<tr><th style="text-align:left;padding:2px 8px;">County</th><th style="text-align:left;padding:2px 8px;">State</th><th style="text-align:left;padding:2px 8px;">Metro</th><th style="text-align:left;padding:2px 8px;">Tier</th><th style="text-align:left;padding:2px 8px;">Status</th><th style="text-align:left;padding:2px 8px;">Open legs</th><th style="text-align:left;padding:2px 8px;">Blocked reason</th><th style="text-align:left;padding:2px 8px;">Hypothesis</th></tr>' +
      countyRows + '</table></div>' +
      '<div style="font-size:11px;color:#6b7280;margin-top:4px;">county_onboarding / readiness_counts / throughput_plan remain preview metadata only.</div>',
      '#c7d2fe');
  }

  function countyCoverageHtml(preview, marketKey) {
    if (!preview) return '<div style="font-size:12px;color:#6b7280;">Open the read-only preview to see the counties behind this market.</div>';
    var market = preview.markets && preview.markets[marketKey];
    if (!market) return '<div style="font-size:12px;color:#991b1b;">No stored rows found for this selected market.</div>';
    var marketPreset = MARKET_PRESETS.find(function (entry) {
      return [entry.city, entry.county, entry.state].map(function (value) { return String(value).toLowerCase(); }).join('|') === marketKey;
    });
    var counties = market.county_distribution || {};
    var selectedEllis = Number(counties['Ellis County, TX'] || 0);
    var names = Object.keys(counties).sort(function (a, b) { return a.localeCompare(b); });
    var counted = names.reduce(function (total, name) { return total + Number(counties[name] || 0); }, 0);
    var rows = names.map(function (name) {
      return '<tr><td style="padding:3px 8px;border-bottom:1px solid #e5e7eb;">' + esc(name) + '</td>' +
        '<td style="padding:3px 8px;border-bottom:1px solid #e5e7eb;text-align:right;">' + esc(counties[name]) + '</td></tr>';
    }).join('');
    var ellis = preview.ellis || {};
    var measured = preview.state === 'ready_for_explicit_apply';
    var yieldCounts = ellis.yield || {};
    var equity = ellis.equity_clue_distribution || {};
    var provenance = preview.ingest_provenance || {};
    var ranked = safeArray(ellis.ranked_candidates);
    return '<div style="font-size:12px;margin-bottom:6px;"><b>' + esc(marketPreset ? marketPreset.label : marketKey) + ':</b> ' +
      esc(market.rows_total) + ' stored rows across ' + esc(names.length) + ' county buckets; ' + esc(selectedEllis) + ' in Ellis County.</div>' +
      (counted === Number(market.rows_total) ? '' : '<div style="font-size:12px;color:#991b1b;">County counts do not reconcile with the stored row total.</div>') +
      '<table style="border-collapse:collapse;font-size:12px;max-width:440px;width:100%;">' +
      '<tr><th style="text-align:left;padding:3px 8px;">Source county</th><th style="text-align:right;padding:3px 8px;">Rows</th></tr>' + rows + '</table>' +
      '<div style="font-size:12px;margin-top:8px;"><b>Ellis across all stored markets:</b> ' + esc(ellis.rows_total || 0) + ' rows. ' +
      (measured
        ? 'Exact matches: ' + esc(ellis.exact_match || 0) + '; ambiguous: ' + esc(ellis.ambiguous_match || 0) +
          '; no match: ' + esc(ellis.no_match || 0) + '. Owner gain: ' + esc(yieldCounts.owner_of_record || 0) +
          '; mailing gain: ' + esc(yieldCounts.mailing_address || 0) + '; MAIL_READY gain: ' + esc(yieldCounts.mail_ready || 0) + '.'
        : 'Ownership and mailing yield not measured. ' + esc(preview.state || 'No current county file.')) + '</div>' +
      (measured ? '<div style="font-size:11px;color:#374151;margin-top:5px;">Equity clues only, not ARV or debt: ' +
        ['LIKELY_EQUITY', 'LIKELY_THIN', 'LIKELY_NONE', 'UNKNOWN'].map(function (key) { return esc(key) + ' ' + esc(equity[key] || 0); }).join(' | ') +
        '. Qualifying ranked candidates: ' + esc(ellis.qualifying_candidate_count || 0) + '. Conflicts: ' + esc(safeArray(ellis.conflicts).length) + '.</div>' : '') +
      (measured ? '<div style="font-size:11px;color:#6b7280;margin-top:5px;">Staged file: ' + esc(provenance.file_name || '') +
        ' | source records: ' + esc(provenance.record_count || 0) + ' | SHA-256: ' + esc(String(provenance.file_hash || '').slice(0, 12)) + '...</div>' : '') +
      (measured && ranked.length ? '<details style="margin-top:7px;"><summary style="cursor:pointer;font-size:12px;">Ranked Ellis candidates (' + esc(ranked.length) + ' shown)</summary>' +
        ranked.map(function (row) {
          return '<div style="font-size:11px;margin-top:7px;padding-top:5px;border-top:1px solid #e5e7eb;"><b>' + esc(row.address || row.queue_key || '') + '</b> | ' +
            esc(row.equity_signal || '') + ' | built ' + esc(row.year_built || 'unknown') + ' | held ' + esc(row.years_held || 'unknown') +
            ' years | sale/event ' + esc(row.source_event_date || 'unknown') + ' | county value clue ' + esc(row.assessed_value_clue || 'unknown') +
            (typeof row.source_url === 'string' && /^https?:\/\//i.test(row.source_url) ? ' | ' + link('Official source', row.source_url) : '') + '</div>';
        }).join('') + '</details>' : '') +
      '<div style="font-size:11px;color:#6b7280;margin-top:5px;">Read-only preview. No county evidence has been applied by this action.</div>';
  }

  function countyCoveragePanel() {
    return panelBox('County coverage', 'Stored snapshot rows, not just the first cards on screen.',
      '<button type="button" class="wos-county-coverage-load" style="padding:6px 10px;border:1px solid #2563eb;background:#fff;color:#1d4ed8;cursor:pointer;">Refresh county coverage</button>' +
      '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:7px;">' +
      '<button type="button" class="wos-county-parcel-sync" title="Read the official Ellis County parcel GIS and apply only exact parcel or address matches to snapshot evidence." style="padding:6px 10px;border:1px solid #047857;background:#fff;color:#047857;cursor:pointer;">Refresh Ellis parcel facts</button>' +
      '<span class="wos-county-parcel-message" style="font-size:11px;color:#374151;">Admin action. No listing sites, batch, saved leads, or comp confirmation.</span></div>' +
      '<div class="wos-county-stage" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:7px;">' +
      '<input type="file" class="wos-county-stage-file" accept=".dbf,.csv" aria-label="Ellis public ownership DBF or CSV" style="font-size:12px;max-width:270px;">' +
      '<button type="button" class="wos-county-stage-submit" style="padding:6px 10px;border:1px solid #047857;background:#fff;color:#047857;cursor:pointer;">Stage Ellis file for preview</button>' +
      '<span class="wos-county-stage-message" style="font-size:11px;color:#374151;">Admin only. Staging does not apply evidence to leads.</span></div>' +
      '<div class="wos-county-coverage-result" style="margin-top:8px;">' +
      (countyCoverageError ? '<div style="font-size:12px;color:#991b1b;">' + esc(countyCoverageError) + '</div>' : countyCoverageHtml(countyCoverageData, selectedMarketStoreKey())) +
      '</div>', '#cbd5e1');
  }

  function countyAuditPanel() {
    return panelBox('Ellis county match audit', 'Read-only preview. County ownership has not been applied.',
      '<button type="button" class="wos-county-audit-load" style="padding:6px 10px;border:1px solid #2563eb;background:#fff;color:#1d4ed8;cursor:pointer;">Refresh audit</button>' +
      '<div class="wos-county-audit-result" style="margin-top:8px;max-height:460px;overflow:auto;">' + countyAuditHtml() + '</div>', '#cbd5e1');
  }

  function countyAuditHtml() {
    if (countyAuditError) return '<div style="color:#991b1b;font-size:12px;">' + esc(countyAuditError) + '</div>';
    if (!countyAuditData) return '<div style="font-size:12px;color:#6b7280;">Reading staged Ellis match results...</div>';
    var rows = safeArray(countyAuditData.rows);
    var table = rows.map(function (row) {
      return '<tr><td style="padding:4px;border-bottom:1px solid #e5e7eb;"><button type="button" class="wos-county-audit-detail" data-queue-key="' + esc(row.queue_key) + '" style="border:0;background:none;color:#1d4ed8;text-align:left;cursor:pointer;">' + esc(row.row_address_canonical || row.queue_key) + '</button></td>' +
        '<td style="padding:4px;">' + esc(row.match_verdict) + '</td><td style="padding:4px;">' + esc(row.match_reason_text) + '</td>' +
        '<td style="padding:4px;">' + esc(row.mail_ready_would_change ? 'Yes' : row.mail_ready_block_reason_code) + '</td>' +
        '<td style="padding:4px;">' + esc(row.equity_clue) + ' (' + esc(row.equity_clue_reason_code) + ')</td>' +
        '<td style="padding:4px;">' + esc(row.quarantine_reason_code || 'not quarantined') + '</td></tr>';
    }).join('');
    var identityCounts = countyAuditData.identity_counts || {};
    return '<div style="font-size:12px;margin-bottom:6px;">' + esc(rows.length) + ' source rows, ' +
      esc(identityCounts.properties_total == null ? 'not measured' : identityCounts.properties_total) +
      ' distinct properties in Ellis. No ownership evidence applied.</div>' +
      '<table style="font-size:11px;border-collapse:collapse;width:100%;min-width:720px;"><thead><tr><th>Property</th><th>Match</th><th>Why</th><th>MAIL_READY change</th><th>Equity clue</th><th>Quarantine rule</th></tr></thead><tbody>' + table + '</tbody></table>' +
      '<div class="wos-county-audit-detail-result" style="margin-top:10px;">' + countyAuditDetailHtml() + '</div>';
  }

  function countyAuditDetailHtml() {
    var row = countyAuditDetail && countyAuditDetail.detail;
    if (!row) return '';
    var county = row.county_side || {};
    var comparison = safeArray(row.comparison).map(function (part) {
      return '<tr><td>' + esc(part.component) + '</td><td>' + esc(part.row_value) + '</td><td>' + esc(part.county_value) + '</td><td>' + esc(part.result) + '</td></tr>';
    }).join('');
    var raw = Object.keys(row.raw_field_echo || {}).map(function (key) {
      var field = row.raw_field_echo[key];
      return '<tr><td>' + esc(key) + ' (' + esc(field.field_name) + ')</td><td>' + esc(field.raw) + '</td><td>' + esc(field.parsed) + '</td><td>' + esc(field.parse_status) + '</td></tr>';
    }).join('');
    var near = safeArray(row.near_misses).map(function (item) {
      return '<div>' + esc(item.parcel_id) + ' | ' + esc(item.canonical && item.canonical.canonical_string) + ' | ' + esc(item.differing_component) + '</div>';
    }).join('');
    var conflicts = safeArray(row.conflicts).map(function (item) {
      return '<div>' + esc(item.field) + ': stored ' + esc(item.prior_value) + ' | county ' + esc(item.official_value) + ' | ' + esc(item.reason) + '</div>';
    }).join('');
    var changes = safeArray(row.would_apply_preview && row.would_apply_preview.fields).map(function (item) {
      return '<div>' + esc(item.field) + ': ' + esc(JSON.stringify(item.stored_value)) + ' -> ' + esc(JSON.stringify(item.would_be)) + '</div>';
    }).join('');
    return '<div style="border-top:1px solid #cbd5e1;padding-top:8px;font-size:11px;">' +
      '<b>' + esc(row.row_side && row.row_side.sourced_address) + '</b> | ' + esc(row.match_verdict) + ' | ' + esc(row.match_reason_code) + '<br>' +
      'Subject source: ' + link('Document', row.row_side && row.row_side.source_document_url) + ' | Stored address status: ' +
      esc(row.row_side && row.row_side.address_state_display || 'not recorded') +
      ' (' + esc(row.row_side && row.row_side.address_state_reason_code || 'prior_state_history_unknown') + ')<br>' +
      (row.queue_key_address_mismatch ? '<div style="color:#92400e;">Internal ID address differs from the sourced property: ' +
        esc(row.queue_key_embedded_address || '') + (row.queue_key_contaminated_by === 'sale_venue' ? ' (sale venue)' : '') + '. The ID is unchanged.</div>' : '') +
      (row.quarantine_reason_code ? '<div style="color:#991b1b;"><b>Quarantine:</b> ' + esc(row.quarantine_reason_code) +
        ' - ' + esc(row.quarantine_reason_text) + ' | Recorded at: ' + esc(row.quarantined_at || 'not recorded') +
        ' | Rule: ' + esc(row.quarantined_by_rule) + ' | To clear: ' + esc(row.what_would_clear_it) + '</div>' : '') +
      'County parcel: ' + esc(county.parcel_id) + ' | Geographic ID: ' + esc(county.geo_id) + ' | Legal: ' + esc(county.legal_description) +
      ' | Acres: ' + esc(county.acreage) + ' | State code: ' + esc(county.state_code) + ' | Type: ' + esc(county.property_type) + '<br>' +
      'Owner of record: ' + esc(row.owner_of_record) + ' | Mailing: ' + esc(row.mailing_address) + '<br>' +
      'County source: ' + link('Official parcel', row.provenance && row.provenance.source_url) +
      ' | File: ' + esc(row.provenance && row.provenance.bulk_file_name) + ' | SHA-256: ' + esc(row.provenance && row.provenance.file_hash) +
      ' | Records: ' + esc(row.provenance && row.provenance.record_count) + ' | Ingested: ' + esc(row.provenance && row.provenance.ingested_at) +
      ' | Supplied by: ' + esc(row.provenance && row.provenance.operator_id) +
      '<div style="margin-top:6px;"><b>Address comparison</b><table style="width:100%;"><tr><th>Component</th><th>Subject</th><th>County</th><th>Result</th></tr>' + comparison + '</table></div>' +
      '<div style="margin-top:6px;"><b>Raw mapped fields</b><table style="width:100%;"><tr><th>Field</th><th>Raw DBF</th><th>Parsed</th><th>Status</th></tr>' + raw + '</table></div>' +
      '<div><b>Near misses:</b> ' + (near || 'None') + '</div><div><b>Conflicts:</b> ' + (conflicts || 'None') + '</div>' +
      '<div><b>Would apply, not applied:</b> ' + (changes || 'No field changes') + '</div></div>';
  }

  function loadCountyAudit(container) {
    return fetch(API_COUNTY_APPRAISAL_AUDIT, { headers: authHeaders(), cache: 'no-store' })
      .then(function (response) { return response.json().then(function (body) { return { response: response, body: body }; }); })
      .then(function (result) {
        if (!result.response.ok || !result.body.ok) throw new Error(result.body.code || 'county_appraisal_audit_failed');
        countyAuditData = result.body;
        countyAuditError = '';
      }).catch(function (caught) { countyAuditError = caught.message || 'County audit unavailable.'; })
      .finally(function () {
        var result = container.querySelector('.wos-county-audit-result');
        if (result) result.innerHTML = countyAuditHtml();
      });
  }

  function loadCountyAuditDetail(container, queueKey) {
    return fetch(API_COUNTY_APPRAISAL_AUDIT + '&queue_key=' + encodeURIComponent(queueKey),
      { headers: authHeaders(), cache: 'no-store' })
      .then(function (response) { return response.json().then(function (body) { return { response: response, body: body }; }); })
      .then(function (result) {
        if (!result.response.ok || !result.body.ok) throw new Error(result.body.code || 'county_appraisal_audit_detail_failed');
        countyAuditDetail = result.body;
        var target = container.querySelector('.wos-county-audit-detail-result');
        if (target) target.innerHTML = countyAuditDetailHtml();
      }).catch(function (caught) {
        var target = container.querySelector('.wos-county-audit-detail-result');
        if (target) target.textContent = caught.message || 'County audit detail unavailable.';
      });
  }

  function loadCountyCoverage(container, button) {
    var requestMarket = selectedMarketStoreKey();
    button.disabled = true;
    button.textContent = 'Reading stored rows...';
    return fetchCountyCoverage()
      .catch(function (error) { countyCoverageError = error.message || 'County coverage preview was unavailable.'; })
      .finally(function () {
        if (requestMarket !== selectedMarketStoreKey() || currentPage() !== 'dashboard') return;
        renderCountyCoverageResult(container, requestMarket);
        button.disabled = false;
        button.textContent = 'Refresh county coverage';
      });
  }

  function syncEllisParcel(container, button) {
    var message = container.querySelector('.wos-county-parcel-message');
    button.disabled = true;
    button.textContent = 'Reading Ellis parcels...';
    if (message) message.textContent = 'Reading the public county GIS; only exact matches may be applied.';
    return fetch(API_COUNTY_PARCEL_SYNC, { method: 'POST', headers: authHeaders(), cache: 'no-store' })
      .then(function (response) { return response.json().then(function (body) { return { response: response, body: body }; }); })
      .then(function (result) {
        if (!result.response.ok || !result.body.ok) throw new Error(result.body.reason || result.body.code || 'county_parcel_sync_failed');
        var body = result.body;
        var summary = 'Matched ' + body.matched + ' Ellis rows; applied ' + body.records_applied +
          ' parcel records in ' + body.request_count + ' public request(s). Grid ready: ' + body.after.ready_count +
          '/' + body.after.rows_total + '. Missing: ' + Object.keys(body.after.missing || {}).map(function (key) {
            return key + ' ' + body.after.missing[key];
          }).join(', ') + '.';
        if (message) message.textContent = summary;
        return fetchLatest(container, summary);
      }).catch(function (error) { if (message) message.textContent = error.message || 'Ellis parcel refresh failed.'; })
      .finally(function () { button.disabled = false; button.textContent = 'Refresh Ellis parcel facts'; });
  }

  function fetchCountyCoverage() {
    return fetch(API_COUNTY_APPRAISAL_PREVIEW, { headers: authHeaders(), cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ? 'Sign in as an administrator to view county coverage.' : 'County coverage request failed (HTTP ' + response.status + ').');
        return response.json();
      })
      .then(function (data) {
        if (!data || !data.ok) throw new Error('County coverage preview was unavailable.');
        countyCoverageData = data;
        countyCoverageError = '';
      });
  }

  function renderCountyCoverageResult(container, marketKey) {
    var result = container.querySelector('.wos-county-coverage-result');
    if (result) result.innerHTML = countyCoverageError
      ? '<div style="font-size:12px;color:#991b1b;">' + esc(countyCoverageError) + '</div>'
      : countyCoverageHtml(countyCoverageData, marketKey);
  }

  function stageEllisCountyFile(container, button) {
    var formHost = button.closest && button.closest('.wos-county-stage');
    var input = formHost && formHost.querySelector('.wos-county-stage-file');
    var message = formHost && formHost.querySelector('.wos-county-stage-message');
    var file = input && input.files && input.files[0];
    if (!file || !/\.(dbf|csv)$/i.test(file.name || '')) {
      if (message) message.textContent = 'Choose the official Ellis .dbf or .csv file first.';
      return Promise.resolve(false);
    }
    if (file.size > 350 * 1024 * 1024) {
      if (message) message.textContent = 'File exceeds the 350 MB upload limit.';
      return Promise.resolve(false);
    }
    var form = new FormData();
    form.append('county', 'Ellis');
    form.append('state', 'TX');
    form.append('county_file', file, file.name);
    button.disabled = true;
    button.textContent = 'Staging Ellis file...';
    if (message) message.textContent = 'Uploading public ownership data for preview only. No lead evidence is being applied.';
    return fetch(API_COUNTY_APPRAISAL_STAGE, { method: 'POST', headers: authHeaders(), body: form })
      .then(function (response) {
        if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ? 'Sign in as an administrator to stage the file.' : 'File staging failed (HTTP ' + response.status + ').');
        return response.json();
      })
      .then(function (data) {
        if (!data || !data.ok) throw new Error('File staging failed; no preview was produced.');
        if (message) message.textContent = 'File staged; ' + String(data.indexed_snapshot_records || 0) + ' matching source records indexed. Reading preview...';
        return fetchCountyCoverage().then(function () {
          renderCountyCoverageResult(container, selectedMarketStoreKey());
          if (message) message.textContent = 'Preview updated. No ownership evidence was applied to a lead.';
          return true;
        });
      })
      .catch(function (error) {
        if (message) message.textContent = error.message || 'File staging failed.';
        return false;
      })
      .finally(function () {
        button.disabled = false;
        button.textContent = 'Stage Ellis file for preview';
      });
  }

  // Retained for the compact Dashboard summary and its deterministic tests.
  function sortTopDealsRows(rows) {
    return safeArray(rows).slice().sort(function (a, b) {
      var aSale = saleDateInfo(a);
      var bSale = saleDateInfo(b);
      function rank(row, sale) {
        if (sale.passed) return 4;
        if (row.row_state === 'CALL_READY') return 0;
        if (row.row_state === 'MAIL_READY') return 1;
        if (sale.iso) return 2;
        return 3;
      }
      var aRank = rank(a, aSale);
      var bRank = rank(b, bSale);
      if (aRank !== bRank) return aRank - bRank;
      if (aSale.iso && bSale.iso && aSale.iso !== bSale.iso) return aSale.iso.localeCompare(bSale.iso);
      return String(a.normalized_address || a.partial_address || a.headline || '').localeCompare(
        String(b.normalized_address || b.partial_address || b.headline || '')
      );
    });
  }

  function leadOperationsQueuePanel(data, allRows) {
    var queue = data && data.lead_operations_queue || {};
    var segments = safeArray(queue.segments);
    var counts = queue.counts || {};
    var rowsByKey = {};
    safeArray(allRows).forEach(function (row) {
      if (row && row.queue_key) rowsByKey[row.queue_key] = row;
    });
    var groupByMember = {};
    safeArray(data && data.property_groups).forEach(function (group) {
      safeArray(group.member_queue_keys).forEach(function (key) { groupByMember[key] = group; });
    });
    var shownGroups = {};
    function renderPropertyRows(rows) {
      return rows.map(function (row) {
        var group = groupByMember[row.queue_key];
        if (!group) return rowCard(row);
        if (shownGroups[group.group_id]) return '';
        shownGroups[group.group_id] = true;
        return propertyGroupCard(group, rowsByKey);
      }).join('');
    }
    var labels = {
      CALL_READY: 'Call Ready', OUTREACH_READY: 'Outreach Ready', MAIL_READY: 'Mail Ready',
      NEEDS_CONTACT_SEARCH: 'Needs Contact Search', NEEDS_SKIP_TRACE: 'Needs Skip Trace',
      NEEDS_COMPS: 'Needs Comps', TITLE_NEEDED: 'Title Needed',
      CLOSED_NOT_INTERESTED: 'Closed - Not Interested',
      BLOCKED: 'Blocked / Quarantined'
    };
    var colors = {
      CALL_READY: '#bbf7d0', OUTREACH_READY: '#bfdbfe', MAIL_READY: '#ccfbf1',
      NEEDS_CONTACT_SEARCH: '#e0f2fe', NEEDS_SKIP_TRACE: '#fed7aa',
      NEEDS_COMPS: '#fde68a', TITLE_NEEDED: '#ddd6fe',
      CLOSED_NOT_INTERESTED: '#e5e7eb', BLOCKED: '#fecaca'
    };
    var summary = ['CALL_READY', 'OUTREACH_READY', 'MAIL_READY', 'NEEDS_CONTACT_SEARCH', 'NEEDS_SKIP_TRACE', 'NEEDS_COMPS', 'TITLE_NEEDED', 'CLOSED_NOT_INTERESTED', 'BLOCKED']
      .map(function (key) { return chip(key.replace(/_/g, ' '), counts[key] || 0, colors[key]); }).join('');
    var body = segments.map(function (segment) {
      var rows = safeArray(segment && segment.row_keys).map(function (key) { return rowsByKey[key]; }).filter(Boolean);
      var key = segment && segment.key || 'BLOCKED';
      var titleNote = key === 'TITLE_NEEDED' ? ' - no verified public title workflow source yet' : '';
      if (key === 'BLOCKED') return blockedInventoryGroups(data, segment, rows, colors[key], renderPropertyRows);
      return '<details style="margin-top:8px;"' + (key === 'CALL_READY' || key === 'OUTREACH_READY' || key === 'MAIL_READY' ? ' open' : '') + '>' +
        '<summary style="cursor:pointer;font-size:13px;font-weight:700;color:#111827;padding:6px 8px;border-radius:7px;background:' + (colors[key] || '#e5e7eb') + ';">' +
        esc(labels[key] || segment && segment.label || key) + ' (' + esc(String(segment && segment.count || 0)) + ')' + esc(titleNote) +
        (rows.length < Number(segment && segment.count || 0) ? ' - showing ' + esc(String(rows.length)) + ' loaded rows' : '') + '</summary>' +
        (rows.length ? '<div style="margin-top:7px;">' + renderPropertyRows(rows) + '</div>' : '<div style="font-size:12px;color:#6b7280;padding:7px 4px;">No rows in this work state.</div>') +
        '</details>';
    }).join('');
    if (!segments.length) body = '<div style="font-size:12px;color:#6b7280;">No lead-operations queue is available yet. Run a batch or wait for auto-run.</div>';
    return panelBox('Lead Operations Queue <span style="font-weight:600;font-size:11px;padding:2px 8px;border-radius:10px;background:#fde68a;">' + esc(String(queue.total_rows || 0)) + '</span>',
      'Segment counts are source rows. Each property appears once, with every source row available inside it.',
      '<div style="margin-bottom:6px;">' + summary + '</div>' + body, '#fcd34d');
  }

  function coverageTable(batch) {
    var coverage = batch && batch.source_coverage;
    if (!coverage || !coverage.length) return '';
    function sampleText(item) {
      var samples = item && item.rejected_url_samples;
      if (!samples || !samples.length) return '';
      return samples.slice(0, 2).map(function (sample) {
        return (sample.reason || 'rejected') + ': ' + (sample.source_url || '');
      }).join(' | ');
    }
    var rows = coverage.map(function (item) {
      var ok = item.candidate_count > 0;
      var sample = sampleText(item);
      var docsLabel = item.docs_discovered || item.docs_processed
        ? '<div style="font-size:10px;color:#6b7280;margin-top:2px;">docs read ' + esc(item.docs_processed || 0) + '/' + esc(item.docs_discovered || 0) + '</div>'
        : '';
      return '<tr>' +
        '<td style="padding:2px 8px;border-bottom:1px solid #f3f4f6;">' + esc(item.county || '') + '</td>' +
        '<td style="padding:2px 8px;border-bottom:1px solid #f3f4f6;">' + esc(item.source_name || item.source_id) + '</td>' +
        '<td style="padding:2px 8px;border-bottom:1px solid #f3f4f6;">' + esc(item.status || 'unknown') + '</td>' +
        '<td style="padding:2px 8px;border-bottom:1px solid #f3f4f6;text-align:right;' + (ok ? 'color:#065f46;font-weight:600;' : '') + '">' + esc(item.candidate_count) + docsLabel + '</td>' +
        '<td style="padding:2px 8px;border-bottom:1px solid #f3f4f6;color:#991b1b;">' + esc(item.blocked_reason || '') + '</td>' +
        '<td style="padding:2px 8px;border-bottom:1px solid #f3f4f6;color:#6b7280;max-width:360px;">' + esc(sample) + '</td>' +
        '</tr>';
    }).join('');
    return '<details style="margin-bottom:8px;"><summary style="cursor:pointer;font-size:12px;color:#2563eb;">Source coverage (' + coverage.length + ' lanes)</summary>' +
      '<table style="font-size:11px;border-collapse:collapse;margin-top:4px;"><tr>' +
      '<th style="text-align:left;padding:2px 8px;">County</th><th style="text-align:left;padding:2px 8px;">Source</th><th style="text-align:left;padding:2px 8px;">Status</th><th style="text-align:right;padding:2px 8px;">Rows / docs</th><th style="text-align:left;padding:2px 8px;">Blocked reason</th><th style="text-align:left;padding:2px 8px;">Rejected sample</th></tr>' +
      rows + '</table></details>';
  }

  function render(container, data, note) {
    lastData = data;
    lastNote = note || '';
    dataByMarket[selectedMarketKey] = { data: data, note: lastNote };
    var body = container.querySelector('.wos-public-deals-body');
    if (!body) return;
    clearSnapshotWatchdog(container);
    syncMarketControls(container);
    if (reviewOnlyMarket()) {
      body.innerHTML = sourceProfileReviewHtml(data);
      container._wosRenderedData = data;
      container._wosRenderedNote = lastNote;
      return;
    }
    var rows = Array.isArray(data.rows) ? data.rows : [];
    var page = currentPage();
    body.innerHTML = panelsForPage(page, data, rows, note);
    container._wosRenderedData = data;
    container._wosRenderedNote = lastNote;
    loadManualEvidenceImages(body);
    refreshLocalHelperStatus(container);
    if (page === 'dashboard') {
      fetchMarketDemand(container);
      loadCountyAudit(container);
      return;
    }
  }

  function panelsForPage(page, data, rows, note) {
    dealGlossary = safeArray(data && data.deal_glossary);
    if (page === 'dashboard') {
      return (note ? '<div style="font-size:12px;color:#6b7280;margin-bottom:6px;">' + esc(note) + '</div>' : '') +
        dealDeskCard(data, rows) +
        afterSalePanel(data) +
        manualEvidencePanel(data) +
        countyCoveragePanel() +
        countyAuditPanel() +
        documentReviewPanel(data) +
        countyOnboardingPanel(data) +
        marketDemandPanel();
    }
    return (note ? '<div style="font-size:12px;color:#6b7280;margin-bottom:6px;">' + esc(note) + '</div>' : '') +
      dailyMachinePanel(data, rows) +
      zipReviewPanel(rows) +
      manualEvidencePanel(data) +
      leadOperationsQueuePanel(data, rows);
  }

  function snapshotErrorMarkup(error) {
    var status = error && Number(error.status);
    var sessionExpired = status === 401;
    var summary = error && error.summary ? error.summary : sessionExpired
      ? 'Your dashboard session expired. Sign in again, then retry.'
      : 'Could not load the property queue (request blocked or timed out).';
    var cause = sessionExpired
      ? 'The property queue remains private and no snapshot data was returned.'
      : 'A browser privacy or ad-blocking extension may be blocking this request. Try disabling it for this site, or use a different browser.';
    var detail = status ? 'HTTP ' + status : 'blocked';
    return '<div class="wos-snapshot-error" style="border:1px solid #fecaca;background:#fff7f7;padding:12px;color:#7f1d1d;font-size:13px;">' +
      '<div style="font-weight:700;margin-bottom:5px;">' + esc(summary) + '</div>' +
      '<div style="margin-bottom:7px;">' + esc(cause) + '</div>' +
      '<div style="font-size:12px;margin-bottom:9px;">Status: ' + esc(detail) + '</div>' +
      '<button type="button" class="wos-snapshot-retry" style="padding:7px 12px;border:1px solid #991b1b;background:#fff;color:#991b1b;cursor:pointer;">Retry</button>' +
      '</div>';
  }

  function liveSection() {
    return document.getElementById('wos-public-deals');
  }

  function clearSnapshotWatchdog(section) {
    if (!section || section !== liveSection()) return;
    if (snapshotWatchdogTimer) clearTimeout(snapshotWatchdogTimer);
    snapshotWatchdogTimer = null;
    section._wosSnapshotWatchdogArmed = false;
  }

  function armSnapshotWatchdog(section) {
    if (!snapshotWatchdogEnabled || !section || section._wosSnapshotWatchdogArmed) return;
    if (snapshotWatchdogTimer) clearTimeout(snapshotWatchdogTimer);
    var mountId = ++snapshotMountId;
    section._wosSnapshotMountId = mountId;
    section._wosSnapshotWatchdogArmed = true;
    snapshotWatchdogTimer = setTimeout(function () {
      var current = liveSection();
      if (!current || current._wosSnapshotMountId !== mountId) return;
      var body = current.querySelector('.wos-public-deals-body');
      if (!body || body.textContent.indexOf('Loading public deals...') === -1) return;
      renderSnapshotError({ watchdog: true });
    }, SNAPSHOT_TIMEOUT_MS + 5000);
  }

  function renderSnapshotError(error) {
    var container = liveSection();
    if (!container) return;
    var body = container.querySelector && container.querySelector('.wos-public-deals-body');
    clearSnapshotWatchdog(container);
    if (error && error.watchdog) {
      var watchdogError = new Error('snapshot_watchdog_elapsed');
      watchdogError.summary = 'The property queue did not load.';
      error = watchdogError;
    }
    if (body) body.innerHTML = snapshotErrorMarkup(error);
  }

  function requestLatestSnapshot() {
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    if (controller) snapshotControllers.add(controller);
    var timeout = setTimeout(function () {
      if (controller) controller.abort();
    }, SNAPSHOT_TIMEOUT_MS);
    var options = { headers: headers() };
    if (controller) options.signal = controller.signal;
    return fetch(latestUrl(), options)
      .then(function (res) {
        if (!res.ok) {
          var httpError = new Error('snapshot_request_failed');
          httpError.status = res.status;
          throw httpError;
        }
        return res.json();
      })
      .catch(function (error) {
        if (error && error.name === 'AbortError') {
          var timeoutError = new Error('snapshot_request_timed_out');
          timeoutError.blocked = true;
          throw timeoutError;
        }
        throw error;
      })
      .finally(function () { clearTimeout(timeout); if (controller) snapshotControllers.delete(controller); });
  }

  function fetchLatest(container, note) {
    var requestMarketKey = selectedMarketKey;
    var requestId = ++pendingRequestId;
    activeRequestId = requestId;
    var requestSection = liveSection() || container;
    if (requestSection) requestSection._wosSnapshotRequestId = requestId;
    return requestLatestSnapshot()
      .then(function (data) {
        if (requestMarketKey !== selectedMarketKey) return;
        if (requestId !== activeRequestId) return;
        var current = liveSection();
        if (!current) return;
        var autoBox = document.getElementById('wos-public-deals-auto');
        if (currentPage() === 'findme_scout' && autoBox) autoBox.checked = !!(data && data.auto_run && data.auto_run.enabled);
        render(current, data || {}, note || (data && data.has_snapshot ? '' : 'Preview: not saved yet.'));
      })
      .catch(function (err) {
        if (requestMarketKey !== selectedMarketKey) return;
        if (requestId !== activeRequestId) return;
        renderSnapshotError(err);
      })
      .finally(function () {
        var current = liveSection();
        if (current && current._wosSnapshotRequestId === requestId) current._wosSnapshotRequestId = 0;
      });
  }

  function fetchLatestWithNote(container, note) {
    return fetchLatest(container, note);
  }

  function runBatch(container, button) {
    if (reviewOnlyMarket()) return;
    var batchMarketKey = selectedMarketKey;
    var batchMarket = selectedMarket();
    button.disabled = true;
    button.textContent = 'Starting background batch...';
    var pollCount = 0;
    function finish(note) {
      button.disabled = false;
      button.textContent = 'Run next free batch';
      if (batchMarketKey !== selectedMarketKey) return;
      if (note) fetchLatestWithNote(container, note);
      else fetchLatest(container);
    }
    function fail(message) {
      if (batchMarketKey !== selectedMarketKey) return;
      container.querySelector('.wos-public-deals-body').innerHTML = '<div style="color:#991b1b;font-size:13px;">Batch failed: ' + esc(message) + '</div>';
      button.disabled = false;
      button.textContent = 'Run next free batch';
    }
    function poll(jobId) {
      pollCount += 1;
      if (pollCount > 100) return finish('Batch still running in the background - refresh later.');
      fetch(API_RUN.replace('/run', '/job/') + jobId, { headers: headers() })
        .then(function (res) { return res.json(); })
        .then(function (data) {
          var job = data && data.job;
          if (!job) return fail((data && data.error) || 'job lost');
          if (job.status === 'running') {
            button.textContent = 'Batch running (' + esc(job.stage || 'working') + ')... ' + pollCount * 6 + 's';
            setTimeout(function () { poll(jobId); }, 6000);
            return;
          }
          if (job.status === 'failed') return fail(job.error || 'batch failed');
          var summary = job.result_summary && job.result_summary.batch;
          finish('Batch complete - ' + (summary ? summary.new_rows + ' new rows' : 'done') + '.');
        })
        .catch(function (err) { fail(err.message); });
    }
    fetch(API_RUN, { method: 'POST', headers: headers(), body: JSON.stringify({ market: batchMarket, limit: 25 }) })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (!data || data.ok === false || !data.job) throw new Error((data && data.error) || 'could not start batch');
        button.textContent = data.already_running ? 'Joining running batch...' : 'Batch running in background...';
        poll(data.job.job_id);
      })
      .catch(function (err) { fail(err.message); });
  }

  function saveContactWorkflow(container, button) {
    var card = button.closest && button.closest('.wos-public-deal-row');
    var select = card && card.querySelector('.wos-contact-outcome');
    var message = card && card.querySelector('.wos-contact-message');
    var queueKey = card && card.dataset && card.dataset.queueKey;
    var outcome = select && select.value;
    if (!queueKey || !outcome) {
      if (message) message.textContent = 'Choose an outcome first.';
      return;
    }
    var requestMarketKey = selectedMarketKey;
    button.disabled = true;
    button.textContent = 'Saving...';
    fetch(API_CONTACT_WORKFLOW, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ market: selectedMarket(), queue_key: queueKey, outcome: outcome })
    })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (!data || data.ok === false) throw new Error((data && data.error) || 'contact outcome update failed');
        if (requestMarketKey !== selectedMarketKey) return;
        render(container, data, 'Contact outcome saved from explicit operator input.');
      })
      .catch(function (err) {
        button.disabled = false;
        button.textContent = 'Mark contacted';
        if (message) message.textContent = 'Could not save: ' + err.message;
      });
  }

  function saveDiscoveryAnswer(container, button) {
    var panel = button.closest && button.closest('.wos-discovery');
    var field = panel && panel.querySelector('.wos-discovery-field');
    var value = panel && panel.querySelector('.wos-discovery-value');
    var channel = panel && panel.querySelector('.wos-discovery-channel');
    var note = panel && panel.querySelector('.wos-discovery-note');
    var message = panel && panel.querySelector('.wos-discovery-message');
    if (!value || !value.value.trim()) {
      if (message) message.textContent = 'Enter only what the seller actually stated.';
      return;
    }
    var requestMarketKey = selectedMarketKey;
    button.disabled = true;
    fetch(API_DISCOVERY_ANSWER, { method: 'POST', headers: headers(), body: JSON.stringify({
      market: selectedMarket(), queue_key: panel.dataset.queueKey, field: field.value,
      value: value.value, channel: channel.value, verbatim_note: note.value
    }) }).then(function (res) { return res.json(); }).then(function (data) {
      if (!data || data.ok === false) throw new Error(data && data.error || 'Could not save the seller answer.');
      if (requestMarketKey === selectedMarketKey) render(container, data, 'Seller-stated answer saved; record evidence and offer gates did not change.');
    }).catch(function (error) {
      button.disabled = false;
      if (message) message.textContent = error.message;
    });
  }

  function clearDocumentReview(container, button) {
    var card = button.closest && button.closest('.wos-document-review-item');
    var queueKey = card && card.dataset && card.dataset.queueKey;
    var documentUrl = card && card.dataset && card.dataset.documentUrl;
    var message = card && card.querySelector('.wos-document-review-message');
    if (!queueKey || !documentUrl) {
      if (message) message.textContent = 'Missing queue key or document URL.';
      return;
    }
    var requestMarketKey = selectedMarketKey;
    button.disabled = true;
    button.textContent = 'Clearing...';
    fetch(API_DOCUMENT_REVIEW_CLEAR, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ market: selectedMarket(), queue_key: queueKey, document_url: documentUrl })
    })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (!data || data.ok === false) throw new Error((data && data.error) || 'document review clear failed');
        if (requestMarketKey !== selectedMarketKey) return;
        render(container, data, 'Terminal document review cleared from explicit operator input.');
      })
      .catch(function (err) {
        button.disabled = false;
        button.textContent = 'Mark reviewed';
        if (message) message.textContent = 'Could not clear: ' + err.message;
      });
  }

  function copySellerNumber(button) {
    var value = button && button.dataset && button.dataset.contactValue;
    if (!value || !navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') return;
    navigator.clipboard.writeText(value).then(function () {
      button.textContent = 'Copied';
    }).catch(function () {
      button.textContent = 'Copy failed';
    });
  }

  function uploadManualEvidence(container, button) {
    var card = button.closest && button.closest('.wos-manual-evidence-card');
    var slot = button.closest && button.closest('.wos-manual-upload-slot');
    var fileInput = slot && slot.querySelector('.wos-manual-file');
    var sourceSelect = slot && slot.querySelector('.wos-manual-source');
    var sourceUrl = slot && slot.querySelector('.wos-manual-source-url');
    var message = slot && slot.querySelector('.wos-manual-upload-message');
    var file = fileInput && fileInput.files && fileInput.files[0];
    if (!file) {
      if (message) message.textContent = 'Choose a screenshot first.';
      return;
    }
    if (!sourceUrl || !/^https?:\/\//i.test(sourceUrl.value || '')) {
      if (message) message.textContent = 'Paste the exact page URL shown in the screenshot.';
      return;
    }
    var form = new FormData();
    form.append('market', JSON.stringify(selectedMarket()));
    form.append('queue_key', card && card.dataset && card.dataset.queueKey || '');
    form.append('evidence_type', slot && slot.dataset && slot.dataset.evidenceType || '');
    form.append('source_name', sourceSelect && sourceSelect.value || 'operator screenshot');
    form.append('source_url', sourceUrl.value);
    form.append('captured_at', new Date().toISOString());
    form.append('screenshot', file, file.name);
    button.disabled = true;
    button.textContent = 'Reading screenshot...';
    if (message) message.textContent = 'OCR is proposing fields. Nothing is confirmed yet.';
    fetch(API_MANUAL_EVIDENCE_UPLOAD, { method: 'POST', headers: authHeaders(), body: form })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (!data || data.ok === false) throw new Error((data && data.error) || 'screenshot upload failed');
        fetchLatestWithNote(container, 'Screenshot read. Review the OCR proposal and confirm only fields you can see in the image.');
      })
      .catch(function (err) {
        button.disabled = false;
        button.textContent = 'Upload screenshot';
        if (message) message.textContent = 'Could not upload: ' + err.message;
      });
  }

  function confirmManualEvidence(container, button) {
    var card = button.closest && button.closest('.wos-manual-evidence-card');
    var proposal = button.closest && button.closest('.wos-manual-proposal');
    var message = proposal && proposal.querySelector('.wos-manual-proposal-message');
    var fields = {};
    safeArray(proposal && proposal.querySelectorAll ? Array.prototype.slice.call(proposal.querySelectorAll('.wos-manual-field')) : []).forEach(function (field) {
      var key = field.dataset && field.dataset.field;
      if (!key) return;
      fields[key] = field.type === 'checkbox' ? field.checked : field.value;
    });
    button.disabled = true;
    button.textContent = 'Saving confirmation...';
    var isSoldComp = proposal && proposal.dataset && proposal.dataset.evidenceType === 'sold_comp';
    var isSubjectProperty = proposal && proposal.dataset && proposal.dataset.evidenceType === 'subject_property';
    var identity = {
      market: selectedMarket(),
      queue_key: card && card.dataset && card.dataset.queueKey || '',
      evidence_id: proposal && proposal.dataset && proposal.dataset.evidenceId || ''
    };
    fetch(API_MANUAL_EVIDENCE_PROPOSAL, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify(Object.assign({}, identity, {
        fields: fields,
        operator_confirmed: !isSoldComp && !isSubjectProperty
      }))
    })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (!data || data.ok === false) throw new Error((data && data.error) || 'evidence confirmation failed');
        if (!isSoldComp) return data;
        return fetch(API_MANUAL_COMP_CONFIRMATION, {
          method: 'POST', headers: headers(), body: JSON.stringify(Object.assign({}, identity, { confirmed: true }))
        }).then(function (res) { return res.json(); }).then(function (confirmation) {
          if (!confirmation || confirmation.ok === false) throw new Error((confirmation && confirmation.error) || 'comp confirmation failed');
          return confirmation;
        });
      })
      .then(function () {
        fetchLatestWithNote(container, 'Screenshot fields confirmed as explicit operator evidence. Official evidence remains unchanged.');
      })
      .catch(function (err) {
        button.disabled = false;
        button.textContent = 'Confirm these fields';
        if (message) message.textContent = 'Could not confirm: ' + err.message;
      });
  }

  function confirmSubjectField(container, button) {
    var card = button.closest && button.closest('.wos-manual-evidence-card');
    var confirmed = button.dataset && button.dataset.confirmed === 'true';
    button.disabled = true;
    button.textContent = confirmed ? 'Confirming...' : 'Removing...';
    fetch(API_MANUAL_SUBJECT_CONFIRMATION, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({
        market: selectedMarket(),
        queue_key: card && card.dataset && card.dataset.queueKey || '',
        evidence_id: button.dataset && button.dataset.evidenceId || '',
        field_name: button.dataset && button.dataset.fieldName || '',
        confirmed: confirmed
      })
    }).then(function (res) { return res.json(); }).then(function (data) {
      if (!data || data.ok === false) throw new Error((data && data.error) || 'subject field confirmation failed');
      fetchLatestWithNote(container, confirmed ? 'One subject fact was explicitly confirmed.' : 'One subject fact confirmation was removed.');
    }).catch(function (error) {
      button.disabled = false;
      button.textContent = confirmed ? 'Confirm' : 'Un-confirm';
      var proposal = button.closest && button.closest('.wos-manual-proposal');
      var message = proposal && proposal.querySelector('.wos-manual-proposal-message');
      if (message) message.textContent = 'Could not update subject fact: ' + error.message;
    });
  }

  function scanOfficialNotice(container, button) {
    var panel = button.closest('.wos-official-notice-dossier');
    var message = panel && panel.querySelector('.wos-notice-scan-message');
    var url = panel && panel.querySelector('.wos-notice-url');
    button.disabled = true;
    if (message) message.textContent = 'Reading up to three scanned pages. Nothing will be confirmed.';
    fetch(API_OFFICIAL_NOTICE_SCAN, { method: 'POST', headers: headers(), body: JSON.stringify({
      market: selectedMarket(), queue_key: panel && panel.dataset.queueKey || '', document_url: url && url.value || ''
    }) }).then(function (res) { return res.json(); }).then(function (data) {
      if (!data || data.ok === false) throw new Error(data && data.error || 'Official document could not be read.');
      fetchLatestWithNote(container, data.proposals.length + ' notice field proposals saved. Every field still needs your review.');
    }).catch(function (error) {
      button.disabled = false;
      if (message) message.textContent = error.message;
    });
  }

  function confirmOfficialNoticeField(container, button) {
    var panel = button.closest('.wos-official-notice-dossier');
    var proposal = button.closest('.wos-notice-proposal');
    var message = proposal && proposal.querySelector('.wos-notice-message');
    var reviewed = proposal && proposal.querySelector('.wos-notice-crop-viewed');
    if (reviewed && !reviewed.checked) {
      if (message) message.textContent = 'Open the crop and check the box before confirming this low-confidence reading.';
      return;
    }
    button.disabled = true;
    fetch(API_OFFICIAL_NOTICE_CONFIRM, { method: 'POST', headers: headers(), body: JSON.stringify({
      market: selectedMarket(), queue_key: panel && panel.dataset.queueKey || '',
      proposal_id: proposal && proposal.dataset.proposalId || '', crop_viewed: !!(reviewed && reviewed.checked)
    }) }).then(function (res) { return res.json(); }).then(function (data) {
      if (!data || data.ok === false) throw new Error(data && data.error || 'Field confirmation failed.');
      fetchLatestWithNote(container, 'One official notice field was confirmed by you; other proposals remain unconfirmed.');
    }).catch(function (error) {
      button.disabled = false;
      if (message) message.textContent = error.message;
    });
  }

  function unconfirmManualComp(container, button) {
    var card = button.closest && button.closest('.wos-manual-evidence-card');
    var proposal = button.closest && button.closest('.wos-manual-proposal');
    var message = proposal && proposal.querySelector('.wos-manual-proposal-message');
    button.disabled = true;
    button.textContent = 'Removing...';
    fetch(API_MANUAL_COMP_CONFIRMATION, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({
        market: selectedMarket(),
        queue_key: card && card.dataset && card.dataset.queueKey || '',
        evidence_id: proposal && proposal.dataset && proposal.dataset.evidenceId || '',
        confirmed: false
      })
    }).then(function (res) { return res.json(); }).then(function (data) {
      if (!data || data.ok === false) throw new Error((data && data.error) || 'comp unconfirm failed');
      fetchLatestWithNote(container, 'Comp confirmation removed. The screenshot proposal and history remain available.');
    }).catch(function (err) {
      button.disabled = false;
      button.textContent = 'Remove confirmation';
      if (message) message.textContent = 'Could not remove confirmation: ' + err.message;
    });
  }

  function openResearchSet(button) {
    var message = button.parentNode && button.parentNode.querySelector('.wos-open-research-message');
    var urls = [];
    try { urls = JSON.parse(decodeURIComponent(button.dataset.researchUrls || '[]')); } catch (_) { urls = []; }
    var opened = 0;
    urls.filter(function (url) { return /^https?:\/\//i.test(url || ''); }).forEach(function (url) {
      var tab = window.open(url, '_blank', 'noopener,noreferrer');
      if (tab) opened += 1;
    });
    if (message) message.textContent = opened + ' of ' + urls.length + ' research tabs opened. Allow pop-ups for this dashboard if some were blocked.';
  }

  function normalizedHelperBuild(value) {
    return String(value || '').trim();
  }

  function helperProtocolSupported(value) {
    return typeof value === 'number' && Number.isInteger(value) && SUPPORTED_HELPER_PROTOCOLS.indexOf(value) >= 0;
  }

  function helperModeSupported(mode) {
    if (mode === 'subject_facts') return localHelperState.subject_facts_supported === true;
    if (mode === 'sold_comps') return localHelperState.sold_comps_supported === true;
    return false;
  }

  function helperIsIncompatible() {
    return localHelperState.running && localHelperState.paired && !helperProtocolSupported(localHelperState.helper_protocol_version);
  }

  function localHelperStatusText() {
    if (!localHelperState.running) return 'Not running';
    if (!localHelperState.paired) return 'Running - click Pair helper';
    if (localHelperState.capture_running) return 'Connected - capture running';
    if (!helperProtocolSupported(localHelperState.helper_protocol_version)) {
      var protocol = typeof localHelperState.helper_protocol_version === 'number' ? localHelperState.helper_protocol_version : 'unknown';
      return 'Connected - INCOMPATIBLE helper (protocol ' + protocol + ', this dashboard supports ' + SUPPORTED_HELPER_PROTOCOLS.join(', ') + '). Restart it from the current checkout.';
    }
    return 'Connected - build ' + (normalizedHelperBuild(localHelperState.helper_build) || 'unknown');
  }

  function helperCaptureDisabledReason(mode) {
    if (!localHelperState.running) return 'Start the helper before capturing.';
    if (!localHelperState.paired) return 'Pair the helper before capturing.';
    if (localHelperState.capture_running) return 'A capture is already running.';
    if (!helperProtocolSupported(localHelperState.helper_protocol_version)) return 'Helper protocol is incompatible. Restart it from the current checkout.';
    if (mode === 'subject_facts' && !helperModeSupported(mode)) return 'This helper does not support subject-facts capture.';
    if (mode === 'sold_comps' && !helperModeSupported(mode)) return 'This helper does not support sold-comps capture.';
    if (!helperModeSupported(mode)) return 'Capture mode is unsupported.';
    return '';
  }

  function paintLocalHelperStatus(container) {
    var text = localHelperStatusText();
    safeArray(container && container.querySelectorAll ? Array.prototype.slice.call(container.querySelectorAll('.wos-helper-status, .wos-helper-inline-status')) : []).forEach(function (element) {
      element.textContent = text;
    });
    safeArray(container && container.querySelectorAll ? Array.prototype.slice.call(container.querySelectorAll('.wos-helper-build')) : []).forEach(function (element) {
      element.style.display = localHelperState.running && localHelperState.paired ? 'inline' : 'none';
      element.textContent = localHelperState.running && localHelperState.paired ? 'Build: ' + (normalizedHelperBuild(localHelperState.helper_build) || 'unknown') : '';
    });
    safeArray(container && container.querySelectorAll ? Array.prototype.slice.call(container.querySelectorAll('.wos-helper-capture')) : []).forEach(function (button) {
      var reason = helperCaptureDisabledReason(button.dataset && button.dataset.captureMode);
      button.disabled = !!reason;
      button.title = reason;
      button.style.opacity = button.disabled ? '.5' : '1';
    });
    safeArray(container && container.querySelectorAll ? Array.prototype.slice.call(container.querySelectorAll('.wos-helper-start-instruction')) : []).forEach(function (element) {
      element.style.display = localHelperState.running ? 'none' : 'block';
    });
    safeArray(container && container.querySelectorAll ? Array.prototype.slice.call(container.querySelectorAll('.wos-helper-inline-pair')) : []).forEach(function (element) {
      element.style.display = localHelperState.running && !localHelperState.paired ? 'inline-block' : 'none';
    });
    safeArray(container && container.querySelectorAll ? Array.prototype.slice.call(container.querySelectorAll('.wos-helper-outdated-instruction')) : []).forEach(function (element) {
      element.style.display = helperIsIncompatible() ? 'block' : 'none';
    });
    safeArray(container && container.querySelectorAll ? Array.prototype.slice.call(container.querySelectorAll('.wos-helper-message')) : []).forEach(function (element) {
      element.textContent = helperIsIncompatible()
        ? 'Restart the local helper from the current checkout, then Retry connection.'
        : 'The helper runs only on your computer and opens a listing page only after you click Capture on a row.';
    });
  }

  function refreshLocalHelperStatus(container) {
    if (typeof reviewOnlyMarket === 'function' && reviewOnlyMarket()) return;
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, 1200) : null;
    fetch(LOCAL_HELPER + '/helper/status', { mode: 'cors', cache: 'no-store', signal: controller && controller.signal })
      .then(function (response) { if (!response.ok) throw new Error('helper_status_failed'); return response.json(); })
      .then(function (data) {
        localHelperState = { running: data.running === true, paired: data.paired === true, capture_running: data.capture_running === true, checked: true,
          helper_build: normalizedHelperBuild(data.helper_build),
          helper_protocol_version: typeof data.helper_protocol_version === 'number' ? data.helper_protocol_version : null,
          subject_facts_supported: data.subject_facts_supported === true,
          sold_comps_supported: data.sold_comps_supported === true };
        paintLocalHelperStatus(container);
      })
      .catch(function () {
        localHelperState = { running: false, paired: false, capture_running: false, checked: true, helper_build: '', helper_protocol_version: null, subject_facts_supported: false, sold_comps_supported: false };
        paintLocalHelperStatus(container);
      })
      .finally(function () { if (timer) clearTimeout(timer); });
  }

  function pairLocalHelper(container, button) {
    var message = container.querySelector('.wos-helper-message');
    button.disabled = true;
    if (message) message.textContent = 'Creating a one-time pairing token...';
    fetch(API_PAIRING_TOKEN, { method: 'POST', headers: headers(), body: '{}' })
      .then(function (response) { return response.json().then(function (data) { return { response: response, data: data }; }); })
      .then(function (result) {
        if (!result.response.ok || !result.data.pairing_token) throw new Error(result.data.code || 'pairing_token_failed');
        return fetch(LOCAL_HELPER + '/helper/pair', {
          method: 'POST', mode: 'cors', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pairing_token: result.data.pairing_token })
        });
      })
      .then(function (response) { return response.json().then(function (data) { return { response: response, data: data }; }); })
      .then(function (result) {
        if (!result.response.ok || !result.data.ok) throw new Error(result.data.code || 'helper_pairing_failed');
        localHelperState = { running: true, paired: true, capture_running: false, checked: true,
          helper_build: normalizedHelperBuild(localHelperState.helper_build), helper_protocol_version: localHelperState.helper_protocol_version,
          subject_facts_supported: localHelperState.subject_facts_supported === true, sold_comps_supported: localHelperState.sold_comps_supported === true };
        paintLocalHelperStatus(container);
        if (message) message.textContent = 'Connected. Choose a source on a complete-address row, then click Capture.';
      })
      .catch(function (error) {
        if (message) message.textContent = 'Pairing stopped: ' + error.message + '. Start the helper, then try again.';
      })
      .finally(function () { button.disabled = false; });
  }

  function captureWithLocalHelper(container, button) {
    var card = button.closest && button.closest('.wos-manual-evidence-card');
    var rowBox = button.closest && button.closest('.wos-local-helper-row');
    var message = rowBox && rowBox.querySelector('.wos-helper-row-message');
    var mode = button.dataset && button.dataset.captureMode;
    if (mode !== 'subject_facts' && mode !== 'sold_comps') {
      if (message) message.textContent = 'Capture mode missing — nothing was opened.';
      return;
    }
    if (localHelperState.running && localHelperState.paired &&
        (!helperProtocolSupported(localHelperState.helper_protocol_version) || !helperModeSupported(mode))) {
      if (message) message.textContent = 'Helper is incompatible - nothing was opened.';
      return;
    }
    if (!localHelperState.running || !localHelperState.paired) {
      if (message) message.textContent = 'Start and pair the helper first. No page was opened.';
      return;
    }
    if (localHelperState.capture_running) {
      if (message) message.textContent = 'A capture is already running. Nothing was opened.';
      return;
    }
    button.disabled = true;
    button.textContent = 'Capturing...';
    if (message) message.textContent = mode === 'subject_facts'
      ? 'The helper is opening the subject property page and reading only visible property facts.'
      : 'The helper is opening one source page and looking only for visible sold cards.';
    return fetch(LOCAL_HELPER + '/helper/capture', {
      method: 'POST', mode: 'cors', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ market: selectedMarket(), queue_key: card && card.dataset.queueKey || '', mode: mode })
    })
      .then(function (response) { return response.json().then(function (data) { return { response: response, data: data }; }); })
      .then(function (result) {
        if (!result.response.ok || !result.data.ok) throw new Error(result.data.code || 'local_capture_failed');
        var run = result.data.run || {};
        if (card && card.dataset.queueKey) localCaptureResults[card.dataset.queueKey] = run;
        if (message) message.textContent = run.captures_submitted
          ? run.captures_submitted + ' capture(s) uploaded as unconfirmed proposals. Review them below.'
          : (mode === 'subject_facts' ? 'No subject facts captured. Reason: ' : 'No qualifying sold cards were captured. Reason: ') + (run.outcome || 'none found') + '.';
        fetchLatestWithNote(container, mode === 'subject_facts'
          ? (run.captures_submitted ? 'Subject capture finished. Confirm each visible fact separately; nothing counts automatically.' : 'Subject capture stopped without a proposal.')
          : 'Local capture finished. Nothing counts until you confirm the proposed comp fields.');
      })
      .catch(function (error) {
        if (message) message.textContent = 'Capture stopped: ' + error.message + '. Nothing was confirmed.';
      })
      .finally(function () {
        button.disabled = false;
        button.textContent = mode === 'subject_facts' ? 'Capture subject facts' : 'Capture sold comps for this row';
        refreshLocalHelperStatus(container);
      });
  }

  function ensureSection(page) {
    var host = document.getElementById('content') || document.getElementById('app') || document.body;
    var section = document.getElementById('wos-public-deals');
    var needsRebuild = !section || section.dataset.wosTarget !== page;
    if (!section) {
      section = document.createElement('section');
      section.id = 'wos-public-deals';
      section.style.cssText = 'margin:12px;padding:14px 16px;border:1px solid #d1d5db;border-radius:12px;background:#f9fafb;font-family:inherit;';
    }
    var today = page === 'dashboard' ? document.getElementById('wos-today-workspace') || document.getElementById('wos-todays-deals') : null;
    var anchor = today && today.parentNode === host ? today.nextSibling : host.firstChild;
    if (section.parentNode !== host || anchor !== section) {
      host.insertBefore(section, anchor);
    }
    if (needsRebuild && page === 'dashboard') {
      section.innerHTML =
        '<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-bottom:8px;gap:8px;">' +
        '<h2 style="margin:0;font-size:17px;">Today\'s Deal Desk <span style="font-size:11px;font-weight:500;color:#6b7280;">free sources - Preview: not saved yet</span></h2>' +
        marketSelectHtml() +
        '</div><div class="wos-public-deals-body" style="max-height:620px;overflow:auto;">Loading public deals...</div>';
    } else if (needsRebuild) {
      section.innerHTML =
        '<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-bottom:8px;gap:8px;">' +
        '<h2 style="margin:0;font-size:17px;">Best Public Deals <span style="font-size:11px;font-weight:500;color:#6b7280;">free sources - Preview: not saved yet</span></h2>' +
        '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;max-width:100%;">' +
        marketSelectHtml() +
        '<label style="font-size:12px;color:#374151;display:flex;align-items:center;gap:4px;cursor:pointer;">' +
        '<input type="checkbox" id="wos-public-deals-auto"> Auto-refresh every 20 min</label>' +
        '<button id="wos-public-deals-run" style="padding:7px 14px;border-radius:8px;border:1px solid #2563eb;background:#2563eb;color:#fff;font-size:13px;cursor:pointer;">Run next free batch</button>' +
        '</div>' +
        '</div><div class="wos-public-deals-body" style="max-height:520px;overflow:auto;">Loading public deals...</div>';
    }
    section.dataset.wosTarget = page;
    return section;
  }

  function removeSection() {
    var section = document.getElementById('wos-public-deals');
    if (section && section.parentNode) section.parentNode.removeChild(section);
  }

  function mountForCurrentPage() {
    var page = currentPage();
    if (reviewOnlyMarket() && (!window.APP || window.APP.unlocked !== true || !window.APP.currentUser || window.APP.isAdmin !== true)) {
      removeSection();
      return;
    }
    if (page !== 'dashboard' && page !== 'findme_scout') {
      removeSection();
      return;
    }

    var existing = liveSection();
    var section = ensureSection(page);
    var loadingBody = section.querySelector('.wos-public-deals-body');
    if (loadingBody && loadingBody.textContent.indexOf('Loading public deals...') !== -1) armSnapshotWatchdog(section);
    var autoBox = document.getElementById('wos-public-deals-auto');
    var runButton = document.getElementById('wos-public-deals-run');
    var marketSelect = document.getElementById('wos-public-deals-market');
    syncMarketControls(section);

    if (!section._wosContactBound) {
      section._wosContactBound = true;
      section.addEventListener('click', function (event) {
        if (reviewOnlyMarket() && !(event.target.closest && event.target.closest('.wos-snapshot-retry'))) return;
        var button = event.target && event.target.closest && event.target.closest('.wos-contact-save');
        if (button) saveContactWorkflow(section, button);
        var discoveryButton = event.target && event.target.closest && event.target.closest('.wos-discovery-save');
        if (discoveryButton) saveDiscoveryAnswer(section, discoveryButton);
        var reviewButton = event.target && event.target.closest && event.target.closest('.wos-document-review-clear');
        if (reviewButton) clearDocumentReview(section, reviewButton);
        var noticeScanButton = event.target && event.target.closest && event.target.closest('.wos-notice-scan');
        if (noticeScanButton) scanOfficialNotice(section, noticeScanButton);
        var noticeConfirmButton = event.target && event.target.closest && event.target.closest('.wos-notice-confirm');
        if (noticeConfirmButton) confirmOfficialNoticeField(section, noticeConfirmButton);
        var copyButton = event.target && event.target.closest && event.target.closest('.wos-copy-seller-number');
        if (copyButton) copySellerNumber(copyButton);
        var uploadButton = event.target && event.target.closest && event.target.closest('.wos-manual-upload');
        if (uploadButton) uploadManualEvidence(section, uploadButton);
        var confirmButton = event.target && event.target.closest && event.target.closest('.wos-manual-confirm');
        if (confirmButton) confirmManualEvidence(section, confirmButton);
        var subjectButton = event.target && event.target.closest && event.target.closest('.wos-subject-field-confirm');
        if (subjectButton) confirmSubjectField(section, subjectButton);
        var unconfirmButton = event.target && event.target.closest && event.target.closest('.wos-manual-unconfirm');
        if (unconfirmButton) unconfirmManualComp(section, unconfirmButton);
        var researchButton = event.target && event.target.closest && event.target.closest('.wos-open-research-set');
        if (researchButton) openResearchSet(researchButton);
        var pairButton = event.target && event.target.closest && event.target.closest('.wos-helper-pair');
        if (pairButton) pairLocalHelper(section, pairButton);
        var retryButton = event.target && event.target.closest && event.target.closest('.wos-helper-retry');
        if (retryButton) refreshLocalHelperStatus(section);
        var captureButton = event.target && event.target.closest && event.target.closest('.wos-helper-capture');
        if (captureButton) captureWithLocalHelper(section, captureButton);
        var snapshotRetryButton = event.target && event.target.closest && event.target.closest('.wos-snapshot-retry');
        if (snapshotRetryButton) {
          var body = section.querySelector('.wos-public-deals-body');
          if (body) body.innerHTML = '<div style="font-size:12px;color:#6b7280;">Loading ' + esc(selectedMarketLabel()) + ' public deals...</div>';
          fetchLatest(section);
        }
        var countyCoverageButton = event.target && event.target.closest && event.target.closest('.wos-county-coverage-load');
        if (countyCoverageButton) loadCountyCoverage(section, countyCoverageButton);
        var countyParcelButton = event.target && event.target.closest && event.target.closest('.wos-county-parcel-sync');
        if (countyParcelButton) syncEllisParcel(section, countyParcelButton);
        var countyStageButton = event.target && event.target.closest && event.target.closest('.wos-county-stage-submit');
        if (countyStageButton) stageEllisCountyFile(section, countyStageButton);
        var countyAuditButton = event.target && event.target.closest && event.target.closest('.wos-county-audit-load');
        if (countyAuditButton) loadCountyAudit(section);
        var countyAuditRowButton = event.target && event.target.closest && event.target.closest('.wos-county-audit-detail');
        if (countyAuditRowButton) loadCountyAuditDetail(section, countyAuditRowButton.dataset.queueKey);
      });
    }

    if (marketSelect && !marketSelect._wosBound) {
      marketSelect._wosBound = true;
      marketSelect.addEventListener('change', function () {
        snapshotControllers.forEach(function (controller) { controller.abort(); });
        snapshotControllers.clear();
        activeRequestId = ++pendingRequestId;
        storeSelectedMarket(this.value);
        syncMarketControls(section);
        var cached = dataByMarket[selectedMarketKey];
        lastData = cached ? cached.data : null;
        lastNote = cached ? cached.note : '';
        if (autoBox) autoBox.checked = !!(lastData && lastData.auto_run && lastData.auto_run.enabled);
        if (lastData) render(section, lastData, lastNote);
        else {
          var body = section.querySelector('.wos-public-deals-body');
          if (body) body.innerHTML = '<div style="font-size:12px;color:#6b7280;">Loading ' + esc(selectedMarketLabel()) + ' public deals...</div>';
          fetchLatest(section);
        }
      });
    }

    if (page === 'findme_scout') {
      if (runButton && !runButton._wosBound) {
        runButton._wosBound = true;
        runButton.addEventListener('click', function () { runBatch(section, this); });
      }
      if (autoBox && !autoBox._wosBound) {
        autoBox._wosBound = true;
        autoBox.addEventListener('change', function () {
          if (reviewOnlyMarket()) { this.checked = false; return; }
          var box = this;
          fetch(API_RUN.replace('/run', '/auto-run'), {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify({ market: selectedMarket(), enabled: box.checked, interval_minutes: 20 })
          })
            .then(function (res) { return res.json(); })
            .then(function (data) {
              if (!data || data.ok === false) throw new Error((data && data.error) || 'auto-run update failed');
              fetchLatestWithNote(section, 'Auto-run ' + (data.auto_run && data.auto_run.enabled ? 'enabled (every ' + data.auto_run.interval_minutes + ' min, capped daily).' : 'disabled.'));
            })
            .catch(function (err) {
              box.checked = !box.checked;
              fetchLatestWithNote(section, 'Auto-run change failed: ' + err.message);
            });
        });
      }
    } else {
      if (runButton) runButton.remove();
      if (autoBox) autoBox.remove();
    }

    if (lastData) {
      if (page === 'findme_scout' && autoBox) autoBox.checked = !!(lastData.auto_run && lastData.auto_run.enabled);
      if (section._wosRenderedData !== lastData || section._wosRenderedNote !== lastNote) render(section, lastData, lastNote);
      return;
    }

    if (section._wosSnapshotRequestId && section._wosSnapshotRequestId === activeRequestId) return;
    fetchLatest(section);
  }

  function keepMounted() {
    // The app does `content.innerHTML = ...` on every page render, destroying
    // anything mounted inside - watch for that and re-mount from cache.
    var observer = new MutationObserver(function () {
      mountForCurrentPage();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    setInterval(function () {
      mountForCurrentPage();
    }, 3000);
  }

  function boot() {
    mountForCurrentPage();
    keepMounted();
    setInterval(function () {
      var section = document.getElementById('wos-public-deals');
      if (section) refreshLocalHelperStatus(section);
    }, 15000);
  }

  if (typeof window.addEventListener === 'function') window.addEventListener('wos:session-ended', function () {
    activeRequestId = ++pendingRequestId;
    snapshotControllers.forEach(function (controller) { controller.abort(); });
    snapshotControllers.clear(); lastData = null; lastNote = ''; dataByMarket = {};
    var section = document.getElementById('wos-public-deals');
    if (section) {
      section._wosRenderedData = null; section._wosRenderedNote = '';
      clearSnapshotWatchdog(section);
      var body = section.querySelector('.wos-public-deals-body');
      if (body) body.innerHTML = '<p>Dashboard login required.</p>';
    }
  });

  window.__wosPublicDealsTestHooks = {
    sourceStateLabel: sourceStateLabel,
    panelsForPage: panelsForPage,
    countyCoverageHtml: countyCoverageHtml,
    stageEllisCountyFile: stageEllisCountyFile,
    dealDeskMetrics: dealDeskMetrics,
    lifecycleAggregateHtml: lifecycleAggregateHtml,
    manualEvidencePanel: manualEvidencePanel,
    manualEvidenceCard: manualEvidenceCard,
    discoveryHtml: discoveryHtml,
    upcomingSaleRow: upcomingSaleRow,
    leverageDossierHtml: leverageDossierHtml,
    officialNoticeDossierHtml: officialNoticeDossierHtml,
    fullIdentityCountChips: fullIdentityCountChips,
    debtFactsHtml: debtFactsHtml,
    dossierFact: dossierFact,
    researchLinksHtml: researchLinksHtml,
    addressSearchLinks: addressSearchLinks,
    manualFieldInput: manualFieldInput,
    rowCard: rowCard,
    sortTopDealsRows: sortTopDealsRows,
    topUrgentAddresses: topUrgentAddresses,
    urgentContextLabel: urgentContextLabel,
    contactRoutesHtml: contactRoutesHtml,
    phoneReadinessHtml: phoneReadinessHtml,
    routeInvalidated: routeInvalidated,
    selectedMarket: selectedMarket,
    sourceProfileReviewHtml: sourceProfileReviewHtml,
    storeSelectedMarket: storeSelectedMarket,
    latestUrl: latestUrl,
    snapshotErrorMarkup: snapshotErrorMarkup,
    requestLatestSnapshot: requestLatestSnapshot,
    liveSection: liveSection,
    mountForCurrentPage: mountForCurrentPage,
    fetchLatest: fetchLatest,
    snapshotRequestState: function () {
      return { pendingRequestId: pendingRequestId, activeRequestId: activeRequestId };
    },
    setSnapshotWatchdogEnabled: function (enabled) {
      snapshotWatchdogEnabled = enabled !== false;
      if (!snapshotWatchdogEnabled && snapshotWatchdogTimer) {
        clearTimeout(snapshotWatchdogTimer);
        snapshotWatchdogTimer = null;
      }
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
