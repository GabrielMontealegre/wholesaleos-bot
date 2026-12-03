'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const vm = require('vm');

const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === 'dotenv') return { config: () => ({ parsed: {} }) };
  return originalLoad.call(this, request, parent, isMain);
};

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wholesaleos-queue-'));
// Keep initial collection and the daily-progress assertion on one fixture day.
// A real UTC midnight between them otherwise correctly makes address_rows_today 0.
const ActualDate = Date;
// The active-row fixture's sourced sale date is 2026-12-01; keep this block before it.
const fixtureClock = new ActualDate('2026-11-30T12:00:00.000Z');
fixtureClock.setUTCHours(12, 0, 0, 0);
global.Date = class extends ActualDate {
  constructor(...args) { super(...(args.length ? args : [fixtureClock.getTime()])); }
  static now() { return fixtureClock.getTime(); }
};
const { installRefuseLiveNetwork } = require('./helpers/refuse-live-network');
// Hermetic: county documents and the geocoder are never fetched live (B-25).
const liveNetwork = installRefuseLiveNetwork();
process.env.DB_PATH = path.join(tmpDir, 'db.json');
process.env.DEAL_BOARD_SNAPSHOTS_PATH = path.join(tmpDir, 'deal-board-snapshots.json');
fs.writeFileSync(process.env.DB_PATH, JSON.stringify({ leads: [] }, null, 2));

const queueService = require('../modules/research/deal-board-queue-service');

function mockDeal(overrides) {
  return Object.assign({
    headline: '3723 Barnabus Rd, Dallas, TX 75241',
    normalized_address: '3723 Barnabus Rd, Dallas, TX 75241',
    city: 'Dallas',
    county: 'Dallas',
    state: 'TX',
    quality_bucket: 'INSPECT_NOW',
    source_family: 'preforeclosure_trustee_notice',
    source_url: 'https://www.dallascounty.org/government/county-clerk/recording/foreclosures.php',
    source_document_url: 'https://www.dallascounty.org/department/countyclerk/media/foreclosure/May/Dallas_1.pdf',
    sale_date_or_event_date: '2026-12-01',
    sale_date_or_event_date_origin: 'sale_date',
    source_date: '2026-12-01',
    last_checked_at: '2026-09-09T10:00:00.000Z',
    minimum_bid: '$50,000',
    minimum_bid_evidence_text: 'Minimum bid: $50,000',
    best_link_to_click_first: 'https://www.dallascounty.org/department/countyclerk/media/foreclosure/May/Dallas_1.pdf',
    maps_url: 'https://maps.example/q',
    free_contact_status: 'CALL_READY',
    free_contact_routes: [{ route_kind: 'phone', value: '(888) 313-1969', route_type: 'trustee_servicer_or_official', source_kind: 'public_source_document', source_url: 'https://www.dallascounty.org/department/countyclerk/media/foreclosure/May/Dallas_1.pdf', evidence_text: 'For Sale Information: (888) 313-1969' }],
    owner_record: { owner_name: 'KILLER CAPITAL CONSULTANTS LLC', land_use: 'Commercial', is_entity: true, source_kind: 'official_public_record', source_url: 'https://dcad.org/record', evidence_text: 'Owner: KILLER CAPITAL CONSULTANTS LLC | Land use: Commercial' },
    official_lookup_status: 'OWNER_CLUE_ONLY',
    appraisal_clues: [{ value: '$153,440' }],
    verified_sold_comp_count: 0,
    call_prep: {
      contact_status: 'VISIBLE_PUBLIC_CONTACT',
      ARV_lock_state: 'ARV_LOCKED_NO_VERIFIED_COMPS',
      MAO_lock_state: 'MAO_LOCKED_NO_ARV',
      seller_questions: ['Am I speaking with the owner of 3723 Barnabus Rd, Dallas, TX 75241?']
    },
    MAO_lock_state: 'MAO_LOCKED_NO_ARV',
    call_readiness: 'CALL_READY',
    next_best_action: 'RUN_COMP_RESEARCH',
    missing_fields: ['3 verified sold comps'],
    blocked_sources: []
  }, overrides || {});
}

(async () => {
  // 1) Run creates a snapshot file, not saved leads. Limit clamps enforced.
  let previewCalls = [];
  const previewImpl = async (input) => {
    previewCalls.push(input);
    return {
      free_public_deals: [
        mockDeal({}),
        mockDeal({
          headline: 'Dallas County Clerk Foreclosure Notices - source proof 1',
          normalized_address: '',
          quality_bucket: 'SOURCE_PROOF_ONLY',
          free_contact_status: '',
          free_contact_routes: [],
          owner_record: null,
          official_lookup_status: '',
          call_readiness: '',
          next_best_action: 'VERIFY_PROPERTY_IDENTITY',
          missing_fields: ['complete property address']
        })
      ],
      rejected_generic_count: 4,
      browser_runtime_available: false,
      official_lookup_blocked_count: 1,
      board_blocker_summary: '',
      diagnostics: {
        source_adapter: {
          suppressed_nav_chrome_by_source_id: {
            tx_dallas_county_clerk_foreclosure_notices: 3
          },
          suppressed_nav_chrome_samples: Array.from({ length: 6 }, (_, index) => ({
            source_url: `https://publicsearch.example.test/search/${index}/${'x'.repeat(140)}`,
            reason: 'bare_search_portal_root',
            source_id: 'tx_dallas_county_clerk_foreclosure_notices'
          })),
          source_adapter_results: [
            { source_id: 'tx_dallas_county_clerk_foreclosure_notices', source_name: 'Dallas County Clerk Foreclosure Notices', status: 'available', candidate_count: 2, blocked_reason: '', diagnostics: { docs_discovered: 10, docs_processed: 5 } },
            { source_id: 'tx_dallas_craigslist_owner_posts', source_name: 'Dallas Craigslist owner posts', status: 'needs_manual_review', candidate_count: 0, blocked_reason: 'no_recent_owner_posts_found', diagnostics: { docs_discovered: 0, docs_processed: 0 } }
          ]
        }
      }
    };
  };

  const run1 = await queueService.runDealBoardBatch({ market: { city: 'Dallas', county: 'Dallas', state: 'TX' }, limit: 99 }, { preview_impl: previewImpl });
  assert.strictEqual(previewCalls[0].limit, 25, 'limit must clamp to max 25');
  const countyProfiles = require('../modules/sources/tx-county-foreclosure-source-profiles');
  const dallasCountySourceIds = countyProfiles.PROFILES
    .filter((profile) => !profile.market_group || profile.market_group === 'dallas')
    .map((profile) => profile.source_id);
  assert.deepStrictEqual(previewCalls[0].source_ids, [
    'tx_dallas_county_clerk_foreclosure_notices',
    'tx_dallas_craigslist_owner_posts',
    'tx_dallas_fsbo_contact_first'
  ].concat(dallasCountySourceIds),
  'queue must explicitly request all default Dallas free lanes without non-Dallas TX metros');
  assert.ok(!previewCalls[0].source_ids.includes('tx_dallas_listing_radar'), 'Listing Radar is kept registered but mothballed from the default daily queue');
  assert.ok(!previewCalls[0].source_ids.includes('tx_bexar_county_foreclosure_notices'), 'Bexar must not run in Dallas batches');
  assert.ok(!previewCalls[0].source_ids.includes('tx_fort_bend_county_foreclosure_notices'), 'Fort Bend must not run in Dallas batches');
  assert.ok(previewCalls[0].source_ids.includes('tx_hunt_county_foreclosure_notices'));
  assert.ok(previewCalls[0].source_ids.includes('tx_navarro_county_foreclosure_notices'));
  assert.ok(previewCalls[0].source_ids.includes('tx_hill_county_foreclosure_notices'));
  assert.ok(previewCalls[0].source_ids.includes('tx_van_zandt_county_foreclosure_notices'));
  assert.ok(previewCalls[0].source_ids.includes('tx_bell_county_foreclosure_notices'));
  assert.ok(previewCalls[0].source_ids.includes('tx_ellis_county_foreclosure_notices'));
  assert.ok(previewCalls[0].source_ids.includes('tx_kaufman_county_foreclosure_notices'));
  assert.ok(previewCalls[0].source_ids.includes('tx_parker_county_foreclosure_notices'));
  assert.ok(previewCalls[0].source_ids.includes('tx_rockwall_county_foreclosure_notices'));
  assert.ok(previewCalls[0].source_ids.includes('tx_johnson_county_foreclosure_notices'));
  assert.deepStrictEqual(
    queueService.defaultQueueSourceIdsForMarket({ city: 'Cleveland', county: 'Cuyahoga', state: 'OH' }),
    [],
    'non-TX markets must not run Dallas/TX lanes until verified state profiles exist'
  );
  assert.deepStrictEqual(
    queueService.defaultQueueSourceIdsForMarket({ city: 'Detroit', county: 'Wayne', state: 'MI' }),
    ['mi_wayne_detroit_land_bank_listings'],
    'Detroit must run only its verified land-bank lane'
  );
  assert.deepStrictEqual(
    queueService.defaultQueueSourceIdsForMarket({ city: 'San Diego', county: 'San Diego', state: 'CA' }),
    ['ca_san_diego_tax_default_power_to_sell'],
    'San Diego must run only its verified tax-default lane'
  );
  assert.deepStrictEqual(
    queueService.defaultQueueSourceIdsForMarket({ city: 'Los Angeles', county: 'Los Angeles', state: 'CA' }),
    ['ca_los_angeles_tax_default_auction_book'],
    'Los Angeles must run only its verified auction-book lane'
  );
  assert.deepStrictEqual(
    queueService.defaultQueueSourceIdsForMarket({ city: 'Houston', county: 'Harris', state: 'TX' }),
    ['tx_fort_bend_county_foreclosure_notices'],
    'Houston must run only verified Houston-area TX lanes'
  );
  assert.deepStrictEqual(
    queueService.defaultQueueSourceIdsForMarket({ city: 'San Antonio', county: 'Bexar', state: 'TX' }),
    ['tx_bexar_county_foreclosure_notices'],
    'San Antonio must run only the Bexar lane'
  );
  assert.deepStrictEqual(
    queueService.defaultQueueSourceIdsForMarket({ city: 'Austin', county: 'Travis', state: 'TX' }),
    [],
    'Austin must short-circuit until a verified config-fit lane exists'
  );
  assert.deepStrictEqual(
    queueService.defaultQueueSourceIdsForMarket({ city: 'Lubbock', county: 'Lubbock', state: 'TX' }),
    [],
    'laneless TX markets must short-circuit instead of inheriting Dallas lanes'
  );
  assert.strictEqual(run1.ok, true);
  assert.strictEqual(run1.snapshot_kind, 'deal_board_snapshot_not_saved_leads');
  assert.ok(run1.county_onboarding, 'batch response must include county onboarding summary');
  assert.strictEqual(run1.county_onboarding.current_market.city, 'Dallas');
  assert.ok(run1.county_onboarding.readiness_counts.total_counties >= 16, 'county onboarding summary must include the candidate registry');
  assert.ok(run1.county_onboarding.throughput_plan.active_market_count >= 6, 'throughput plan must include active markets');
  assert.strictEqual(run1.batch.new_rows, 2);
  assert.strictEqual(run1.counts.total_rows, 2);
  assert.strictEqual(run1.counts.call_ready, 0, 'trustee sale-information phone must not count as a seller-callable route');
  assert.strictEqual(run1.counts.needs_contact_search, 1, 'the row must return to seller contact research');
  assert.strictEqual(run1.counts.inspect_now, 1);
  assert.strictEqual(run1.counts.needs_comps, 1);
  assert.strictEqual(queueService.queueCounts([
    { row_state: 'NEEDS_CONTACT_SEARCH' },
    { row_state: 'NEEDS_SKIP_TRACE' }
  ]).needs_contact_search, 1, 'unfinished free contact search must be counted separately');
  assert.strictEqual(queueService.queueCounts([
    { row_state: 'NEEDS_CONTACT_SEARCH' },
    { row_state: 'NEEDS_SKIP_TRACE' }
  ]).needs_skip_trace, 1, 'skip-trace count must include only genuinely exhausted rows');
  assert.strictEqual(run1.lead_operations_queue.counts.CALL_READY, 0);
  assert.deepStrictEqual(run1.lead_operations_queue.segments.find((segment) => segment.key === 'CALL_READY').row_keys.length, 0);
  assert.strictEqual(run1.lead_operations_queue.counts.NEEDS_CONTACT_SEARCH, 1);
  assert.ok(fs.existsSync(process.env.DEAL_BOARD_SNAPSHOTS_PATH), 'snapshot file must exist');
  assert.strictEqual(run1.counts.today_rows, 2, 'today count must track fresh rows');
  assert.strictEqual(run1.batch.source_coverage.length, 2, 'batch must carry per-source coverage');
  assert.strictEqual(run1.batch.source_coverage[0].candidate_count, 2);
  assert.strictEqual(run1.batch.source_coverage[0].docs_discovered, 10);
  assert.strictEqual(run1.batch.source_coverage[0].docs_processed, 5);
  assert.strictEqual(run1.batch.source_coverage[0].suppressed_nav_chrome_count, 3);
  assert.strictEqual(run1.batch.source_coverage[1].blocked_reason, 'no_recent_owner_posts_found');
  assert.strictEqual(run1.batch.suppressed_nav_chrome_samples.length, 5, 'stored suppression samples must stay bounded');
  assert.ok(run1.batch.suppressed_nav_chrome_samples.every((sample) => sample.source_url.length <= 120));
  assert.ok(run1.batch.suppressed_nav_chrome_samples.every((sample) => sample.reason === 'bare_search_portal_root'));

  // Volume caps: foreclosure adapter parses more PDFs per preview now.
  const foreclosureAdapter = require('../modules/sources/dallas-foreclosure-acquisition-adapter');
  assert.ok(foreclosureAdapter.LIVE_PREVIEW_MAX_FILES >= 5, 'PDF parse cap must be raised to at least 5');
  assert.ok(foreclosureAdapter.LIVE_PREVIEW_MAX_FILES <= 6, 'PDF parse cap must stay bounded');
  assert.ok(foreclosureAdapter.LIVE_PREVIEW_MAX_ROWS >= 25, 'row cap must allow a full batch');
  const stored = JSON.parse(fs.readFileSync(process.env.DEAL_BOARD_SNAPSHOTS_PATH, 'utf8'));
  assert.strictEqual(stored.store_kind, 'deal_board_snapshots_not_saved_leads');
  assert.strictEqual(stored.markets['dallas|dallas|tx'].batches[0].suppressed_nav_chrome_samples.length, 5, 'stored batch must retain bounded suppression samples');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(process.env.DB_PATH, 'utf8')).leads, [], 'no saved-lead mutation');
  assert.ok(run1.rows.every((row) => row.not_a_saved_lead === true && row.preview_only === true));
  assert.strictEqual(run1.rows.find((row) => row.normalized_address === '3723 Barnabus Rd, Dallas, TX 75241').land_use, 'Commercial');
  assert.strictEqual(run1.rows.find((row) => row.normalized_address === '3723 Barnabus Rd, Dallas, TX 75241').owner_record.land_use, 'Commercial');

  const parcelOnlyCompRun = await queueService.runDealBoardBatch({
    market: { city: 'Chicago', county: 'Cook', state: 'IL' },
    source_ids: ['il_cook_socrata_property_sales']
  }, {
    preview_impl: async () => ({
      free_public_deals: [
        mockDeal({
          city: 'Chicago',
          county: 'Cook',
          state: 'IL',
          verified_sold_comp_count: 1,
          verified_sold_comps: [{
            comp_address: '',
            comp_identity_kind: 'parcel_id_only',
            parcel_id: '14-01-100-002-0000',
            sold_price: 210000,
            sold_date: '2026-02-15',
            source_kind: 'official_public_record',
            source_url: 'https://datacatalog.example.gov/resource/sales.json',
            evidence_text: 'Parcel: 14-01-100-002-0000 | Recorded sale price: $210000'
          }]
        })
      ],
      diagnostics: { source_adapter: { source_adapter_results: [] } }
    })
  });
  assert.strictEqual(parcelOnlyCompRun.rows[0].verified_comps[0].comp_identity_kind, 'parcel_id_only', 'parcel-only comp identity must survive queue projection');

  const completedContactRun = await queueService.runDealBoardBatch(
    { market: { city: 'Dallas', county: 'Dallas', state: 'TX' }, limit: 25 },
    { preview_impl: async () => ({ free_public_deals: [mockDeal({
      contact_workflow_complete: true,
      contact_workflow_status: 'CONTACTED',
      free_contact_routes: [{
        route_kind: 'phone', value: '(214) 555-0111', route_type: 'unclassified_public_contact', source_kind: 'official_public_record',
        source_url: 'https://county.example.gov/owner/1', evidence_text: 'Owner of record phone is visible on the official public record.'
      }]
    })], rejected_generic_count: 0 }) }
  );
  const completedContactRow = completedContactRun.rows.find((row) => row.normalized_address === '3723 Barnabus Rd, Dallas, TX 75241');
  assert.strictEqual(completedContactRow.contact_workflow_complete, true);
  assert.strictEqual(completedContactRow.contact_workflow_status, 'CONTACTED');
  assert.strictEqual(completedContactRow.row_state, 'NEEDS_COMPS', 'completed contact workflow must advance to comp work');

  // Non-TX markets with no verified lanes should short-circuit before any preview work.
  const clevelandPreviewCalls = [];
  const clevelandRun = await queueService.runDealBoardBatch(
    { market: { city: 'Cleveland', county: 'Cuyahoga', state: 'OH' }, limit: 25 },
    {
      preview_impl: async (input) => {
        clevelandPreviewCalls.push(input);
        return { free_public_deals: [], rejected_generic_count: 0, diagnostics: {} };
      }
    }
  );
  assert.strictEqual(clevelandPreviewCalls.length, 0, 'no-preview market must not call the preview service');
  assert.strictEqual(clevelandRun.batch.batch_rows, 0);
  assert.strictEqual(clevelandRun.batch.new_rows, 0);
  assert.strictEqual(clevelandRun.batch.refreshed_rows, 0);
  assert.strictEqual(clevelandRun.batch.board_blocker_summary, 'no_verified_source_lanes_for_this_market');
  assert.deepStrictEqual(clevelandRun.batch.source_coverage, []);
  assert.strictEqual(clevelandRun.batch.ocr, null);
  assert.strictEqual(clevelandRun.counts.total_rows, 0);
  assert.ok(clevelandRun.county_onboarding, 'empty market response must still include county onboarding summary');
  assert.strictEqual(clevelandRun.county_onboarding.current_market.city, 'Cleveland');
  assert.ok(fs.existsSync(process.env.DEAL_BOARD_SNAPSHOTS_PATH), 'snapshot file still persisted for empty market');
  const storedAfterCleveland = JSON.parse(fs.readFileSync(process.env.DEAL_BOARD_SNAPSHOTS_PATH, 'utf8'));
  assert.ok(storedAfterCleveland.markets['cleveland|cuyahoga|oh'], 'empty market bucket must still be recorded');
  assert.strictEqual(storedAfterCleveland.markets['cleveland|cuyahoga|oh'].batches[0].board_blocker_summary, 'no_verified_source_lanes_for_this_market');

  const lubbockPreviewCalls = [];
  const lubbockRun = await queueService.runDealBoardBatch(
    { market: { city: 'Lubbock', county: 'Lubbock', state: 'TX' }, limit: 25 },
    {
      preview_impl: async (input) => {
        lubbockPreviewCalls.push(input);
        return { free_public_deals: [], rejected_generic_count: 0, diagnostics: {} };
      }
    }
  );
  assert.strictEqual(lubbockPreviewCalls.length, 0, 'laneless TX markets must not call preview or auto-select Dallas lanes');
  assert.strictEqual(lubbockRun.batch.board_blocker_summary, 'no_verified_source_lanes_for_this_market');
  assert.deepStrictEqual(lubbockRun.batch.source_coverage, []);

  // Detroit/Wayne has one verified lane and visible source price remains
  // explicitly separate from ARV/MAO through the snapshot projection.
  const detroitPreviewCalls = [];
  const detroitRun = await queueService.runDealBoardBatch(
    { market: { city: 'Detroit', county: 'Wayne', state: 'MI' }, limit: 25 },
    {
      preview_impl: async (input) => {
        detroitPreviewCalls.push(input);
        return {
          free_public_deals: [mockDeal({
            headline: '13905 Sussex, Detroit, MI 48227',
            normalized_address: '13905 Sussex, Detroit, MI 48227',
            city: 'Detroit', county: 'Wayne', state: 'MI',
            source_family: 'land_bank_public_sale',
            source_url: 'https://buildingdetroit.org/properties/',
            source_document_url: 'https://buildingdetroit.org/properties/13905-sussex',
            sale_date_or_event_date: '2026-07-16 00:15:05',
            listing_date_if_visible: '2026-07-13',
            offer_deadline_if_visible: '2026-07-15',
            auction_closing_at_if_visible: '2026-07-16 00:15:05',
            listed_price: '$1,000.00',
            listed_price_evidence_text: 'Displayed listing price: $1,000.00',
            program: 'Own It Now',
            property_kind_if_visible: 'structure',
            vacant_lot_if_visible: false,
            free_contact_status: '', free_contact_routes: [], owner_record: null,
            call_readiness: '', next_best_action: 'VERIFY_PROPERTY_SOURCE'
          })],
          rejected_generic_count: 0,
          diagnostics: { source_adapter: { source_adapter_results: [] } }
        };
      }
    }
  );
  assert.deepStrictEqual(detroitPreviewCalls[0].source_ids, ['mi_wayne_detroit_land_bank_listings']);
  assert.strictEqual(detroitRun.rows[0].listed_price, '$1,000.00');
  assert.strictEqual(detroitRun.rows[0].listed_price_evidence_text, 'Displayed listing price: $1,000.00');
  assert.strictEqual(detroitRun.rows[0].program, 'Own It Now');
  assert.strictEqual(detroitRun.rows[0].sale_date_or_event_date, '2026-07-16 00:15:05');
  assert.strictEqual(detroitRun.rows[0].listing_date_if_visible, '2026-07-13');
  assert.strictEqual(detroitRun.rows[0].offer_deadline_if_visible, '2026-07-15');
  assert.strictEqual(detroitRun.rows[0].auction_closing_at_if_visible, '2026-07-16 00:15:05');
  assert.strictEqual(detroitRun.rows[0].property_kind_if_visible, 'structure');
  assert.strictEqual(detroitRun.rows[0].vacant_lot_if_visible, false);
  assert.strictEqual(detroitRun.rows[0].ARV_lock_state, 'ARV_LOCKED_NO_VERIFIED_COMPS');
  assert.strictEqual(detroitRun.rows[0].MAO_lock_state, 'MAO_LOCKED_NO_ARV');

  const sanDiegoPreviewCalls = [];
  const sanDiegoRun = await queueService.runDealBoardBatch(
    { market: { city: 'San Diego', county: 'San Diego', state: 'CA' }, limit: 25 },
    {
      preview_impl: async (input) => {
        sanDiegoPreviewCalls.push(input);
        return {
          free_public_deals: [mockDeal({
            headline: '01639 HILLCREST LN, Fallbrook, CA',
            normalized_address: '',
            partial_address: '01639 HILLCREST LN, Fallbrook, CA',
            maps_url: null,
            maps_search_url_review_needed: 'https://maps.example/review',
            city: 'Fallbrook', county: 'San Diego', state: 'CA',
            quality_bucket: 'NEEDS_ZIP_REVIEW',
            source_family: 'tax_default_power_to_sell',
            source_url: 'https://www.sdttc.com/content/ttc/en/tax-collection/property-tax-sales.html',
            source_document_url: 'https://www.sdttc.com/content/dam/ttc/docs/taxcollection/Notice-of-Impending-Power-to-Sell-Tax-Defaulted-Property-June-5-12-19-2026.pdf',
            source_row_reference: '105-093-26-00',
            delinquent_redemption_amount: '$3,716.72',
            delinquent_redemption_amount_evidence_text: 'Delinquent redemption amount shown by San Diego TTC notice: $3,716.72',
            owner_record: null,
            owner_or_entity_clues: [{ value: 'FIGUEROA RICARDO M et al' }],
            risk_flags: ['REDEMPTION_AMOUNT_NOT_PRICE_OR_ARV'],
            ARV_lock_state: 'ARV_LOCKED_NO_VERIFIED_COMPS',
            MAO_lock_state: 'MAO_LOCKED_NO_ARV',
            free_contact_status: '', free_contact_routes: [],
            call_readiness: '', next_best_action: 'VERIFY_ZIP_FROM_SOURCE_DOCUMENT'
          })],
          rejected_generic_count: 0,
          diagnostics: { source_adapter: { source_adapter_results: [] } }
        };
      }
    }
  );
  assert.deepStrictEqual(sanDiegoPreviewCalls[0].source_ids, ['ca_san_diego_tax_default_power_to_sell']);
  assert.strictEqual(sanDiegoRun.rows[0].source_row_reference, '105-093-26-00');
  assert.strictEqual(sanDiegoRun.rows[0].delinquent_redemption_amount, '$3,716.72');
  assert.strictEqual(sanDiegoRun.rows[0].owner_clue, 'FIGUEROA RICARDO M et al');
  assert.ok(sanDiegoRun.rows[0].risk_flags.includes('REDEMPTION_AMOUNT_NOT_PRICE_OR_ARV'));

  const bexarSourceUrl = 'https://www.bexar.org/DocumentCenter/View/505/Current-County-Clerk-Foreclosures';
  const bexarReference = '20260900015';
  const bexarProofPreview = async () => ({
    free_public_deals: [mockDeal({
      headline: `Bexar foreclosure document ${bexarReference}`,
      normalized_address: '',
      city: 'San Antonio', county: 'Bexar', state: 'TX',
      quality_bucket: 'SOURCE_PROOF_ONLY',
      source_url: bexarSourceUrl,
      source_document_url: bexarSourceUrl,
      source_row_reference: bexarReference,
      status_evidence_text: '',
      free_contact_status: '', free_contact_routes: [], owner_record: null,
      call_readiness: '', next_best_action: 'VERIFY_PROPERTY_IDENTITY'
    })],
    rejected_generic_count: 0,
    diagnostics: { source_adapter: { source_adapter_results: [] } }
  });
  await queueService.runDealBoardBatch(
    { market: { city: 'San Antonio', county: 'Bexar', state: 'TX' }, limit: 25 },
    { preview_impl: bexarProofPreview }
  );
  const bexarStatusEvidence = 'Listed on the Bexar County Clerk current foreclosure list (document 20260900015, type MORTGAGE)';
  const bexarAddressPreview = async () => ({
    free_public_deals: [mockDeal({
      headline: '15603 Garam Trl, Von Ormy, TX 78073',
      normalized_address: '15603 Garam Trl, Von Ormy, TX 78073',
      city: 'Von Ormy', county: 'Bexar', state: 'TX',
      quality_bucket: 'INSPECT_NOW',
      source_url: bexarSourceUrl,
      source_document_url: bexarSourceUrl,
      source_row_reference: bexarReference,
      status_evidence_text: bexarStatusEvidence,
      foreclosure_type: 'MORTGAGE',
      filing_period: '2026-09',
      risk_flags: ['NO_SALE_DATE_IN_SOURCE'],
      free_contact_status: '', free_contact_routes: [], owner_record: null,
      call_readiness: '', next_best_action: 'FIND_CONTACT_ROUTE'
    })],
    rejected_generic_count: 0,
    diagnostics: { source_adapter: { source_adapter_results: [] } }
  });
  const bexarUpgraded = await queueService.runDealBoardBatch(
    { market: { city: 'San Antonio', county: 'Bexar', state: 'TX' }, limit: 25 },
    { preview_impl: bexarAddressPreview }
  );
  const bexarRows = bexarUpgraded.rows.filter((row) => row.source_row_reference === bexarReference);
  assert.strictEqual(bexarRows.length, 2, 'the proof-only source row must survive the address-bearing row');
  const bexarAddressRow = bexarRows.find((row) => row.normalized_address === '15603 Garam Trl, Von Ormy, TX 78073');
  assert(bexarRows.some((row) => !row.normalized_address && row.quality_bucket === 'SOURCE_PROOF_ONLY'));
  assert.strictEqual(bexarAddressRow.quality_bucket, 'INSPECT_NOW');
  assert.strictEqual(bexarAddressRow.status_evidence_text, bexarStatusEvidence);
  assert.strictEqual(bexarUpgraded.counts.inspect_now, 1);

  // limit clamps up to the minimum too
  await queueService.runDealBoardBatch({ limit: 1 }, { preview_impl: previewImpl });
  assert.strictEqual(previewCalls[1].limit, 5, 'limit must clamp to min 5');

  const overrideCalls = [];
  await queueService.runDealBoardBatch(
    { market: { city: 'Cleveland', county: 'Cuyahoga', state: 'OH' }, limit: 25, source_ids: ['tx_dallas_county_clerk_foreclosure_notices'] },
    {
      preview_impl: async (input) => {
        overrideCalls.push(input);
        return { free_public_deals: [], rejected_generic_count: 0, diagnostics: {} };
      }
    }
  );
  assert.strictEqual(overrideCalls.length, 1, 'explicit source_ids must still reach preview');
  assert.deepStrictEqual(overrideCalls[0].source_ids, ['tx_dallas_county_clerk_foreclosure_notices']);

  // 2) Dedupe: re-running with the same deals adds zero new rows and bumps times_seen.
  const run2 = await queueService.runDealBoardBatch({ market: { city: 'Dallas', county: 'Dallas', state: 'TX' }, limit: 25 }, { preview_impl: previewImpl });
  assert.strictEqual(run2.batch.new_rows, 0);
  assert.ok(run2.batch.refreshed_rows >= 2);
  assert.strictEqual(run2.counts.total_rows, 2);
  const barnabus = run2.rows.find((row) => row.normalized_address === '3723 Barnabus Rd, Dallas, TX 75241');
  assert.ok(barnabus.times_seen >= 2);
  assert.strictEqual(barnabus.sale_date_or_event_date, '2026-12-01');
  assert.strictEqual(barnabus.last_checked_at, '2026-09-09T10:00:00.000Z');
  assert.ok(barnabus.first_seen_at);
  assert.ok(barnabus.last_seen_at);
  assert.notStrictEqual(barnabus.sale_date_or_event_date, barnabus.last_checked_at);
  assert.notStrictEqual(barnabus.first_seen_at, barnabus.last_checked_at);
  assert.strictEqual(barnabus.distress_evidence.money_facts[0].amount_type, 'minimum_bid');
  assert.strictEqual(barnabus.distress_evidence.money_facts[0].exact_amount, '$50,000');
  assert.ok(barnabus.research_links.some((entry) => entry.label === 'Zillow subject search'));
  assert.ok(barnabus.research_links.some((entry) => entry.label === 'County appraisal or assessor search'));

  // Evidence fields survive a refresh from a weaker duplicate sighting.
  const weakerPreview = async () => ({
    free_public_deals: [mockDeal({ source_document_url: '', best_link_to_click_first: '', owner_record: null, appraisal_clues: [] })],
    rejected_generic_count: 0
  });
  const run2b = await queueService.runDealBoardBatch({ market: { city: 'Dallas', county: 'Dallas', state: 'TX' }, limit: 25 }, { preview_impl: weakerPreview });
  const barnabusAfterWeak = run2b.rows.find((row) => row.normalized_address === '3723 Barnabus Rd, Dallas, TX 75241');
  assert.ok(/May\/Dallas_1\.pdf/.test(barnabusAfterWeak.source_document_url), 'document url must survive weaker refresh');
  assert.strictEqual(barnabusAfterWeak.owner_clue, 'KILLER CAPITAL CONSULTANTS LLC [entity]', 'owner clue must survive weaker refresh');
  assert.strictEqual(barnabus.owner_clue, 'KILLER CAPITAL CONSULTANTS LLC [entity]');
  assert.strictEqual(barnabus.ARV_lock_state, 'ARV_LOCKED_NO_VERIFIED_COMPS');
  assert.strictEqual(barnabus.MAO_lock_state, 'MAO_LOCKED_NO_ARV');
  assert.strictEqual(barnabus.next_best_action, 'RUN_COMP_RESEARCH');
  assert.ok(barnabus.seller_questions.length >= 1);

  // Distinct proof rows with different bodies do NOT collapse into one key.
  const keyA = queueService.dedupeKeyForDeal({ headline: 'proof A', source_url: 'https://a.gov', motivation_evidence_text: 'notice A' });
  const keyB = queueService.dedupeKeyForDeal({ headline: 'proof B', source_url: 'https://b.gov', motivation_evidence_text: 'notice B' });
  assert.notStrictEqual(keyA, keyB);

  // 3) latest returns the accumulated snapshot; unknown market is empty and honest.
  const latest = queueService.latestDealBoardSnapshot({ market: { city: 'Dallas', county: 'Dallas', state: 'TX' } });
  assert.strictEqual(latest.has_snapshot, true);
  assert.strictEqual(latest.counts.total_rows, 2);
  assert.ok(latest.batch);
  assert(latest.deal_glossary.some((entry) => entry.term === 'Comps'));
  assert(latest.rows.every((row) => row.deal_fit_explanation && row.deal_fit_explanation.priority));
  const empty = queueService.latestDealBoardSnapshot({ market: { city: 'Austin', county: 'Travis', state: 'TX' } });
  assert.strictEqual(empty.has_snapshot, false);
  assert(empty.deal_glossary.some((entry) => entry.term === 'ARV'));
  assert.strictEqual(empty.counts.total_rows, 0);
  assert.deepStrictEqual(empty.rows, []);

  // 3b) Background jobs: run returns immediately, one active job per market,
  //     status transitions to done and latest reflects the batch afterward.
  process.env.DEAL_BOARD_JOBS_PATH = path.join(tmpDir, 'deal-board-jobs.json');
  let resolveSlowRun;
  const slowRun = new Promise((resolve) => { resolveSlowRun = resolve; });
  const started = queueService.startDealBoardBatchJob(
    { market: { city: 'Dallas', county: 'Dallas', state: 'TX' }, limit: 25 },
    {
      run_impl: async (input, options) => {
        await slowRun;
        return queueService.runDealBoardBatch(input, {
          preview_impl: previewImpl,
          census_zip_resolver_impl: async () => ({ resolved: false, reason: 'test_no_network' })
        });
      }
    }
  );
  assert.strictEqual(started.ok, true);
  assert.strictEqual(started.already_running, false);
  assert.strictEqual(started.job.status, 'running');
  assert.ok(started.job.job_id.startsWith('dbj_'));
  assert.strictEqual(started.job.not_a_saved_lead, true);

  const duplicate = queueService.startDealBoardBatchJob({ market: { city: 'Dallas', county: 'Dallas', state: 'TX' } }, {});
  assert.strictEqual(duplicate.already_running, true, 'only one active job per market');
  assert.strictEqual(duplicate.job.job_id, started.job.job_id);

  const otherMarket = queueService.startDealBoardBatchJob(
    { market: { city: 'Austin', county: 'Travis', state: 'TX' } },
    { run_impl: async () => ({ batch: { new_rows: 0 }, counts: queueService.queueCounts([]) }) }
  );
  assert.strictEqual(otherMarket.already_running, false, 'other markets can run in parallel');

  const runningStatus = queueService.getDealBoardJob(started.job.job_id);
  assert.strictEqual(runningStatus.job.status, 'running');
  resolveSlowRun();
  await new Promise((resolve) => setTimeout(resolve, 50));
  const doneStatus = queueService.getDealBoardJob(started.job.job_id);
  assert.strictEqual(doneStatus.job.status, 'done');
  assert.ok(doneStatus.job.result_summary.batch);
  assert.ok(doneStatus.job.result_summary.counts.total_rows >= 2);
  assert.strictEqual(queueService.getDealBoardJob('dbj_nope').ok, false);
  assert.ok(fs.existsSync(process.env.DEAL_BOARD_JOBS_PATH), 'job ledger persisted');
  assert.strictEqual(JSON.parse(fs.readFileSync(process.env.DEAL_BOARD_JOBS_PATH, 'utf8')).store_kind, 'deal_board_batch_jobs_not_saved_leads');

  // failed job path
  const failing = queueService.startDealBoardBatchJob(
    { market: { city: 'Waco', county: 'McLennan', state: 'TX' } },
    { run_impl: async () => { throw new Error('lane exploded'); } }
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
  const failedStatus = queueService.getDealBoardJob(failing.job.job_id);
  assert.strictEqual(failedStatus.job.status, 'failed');
  assert.ok(/lane exploded/.test(failedStatus.job.error));

  // OCR summary aggregation from adapter results into the batch.
  const ocrPreview = async () => ({
    free_public_deals: [],
    rejected_generic_count: 0,
    diagnostics: {
      source_adapter: {
        source_adapter_results: [
          { source_id: 'tx_rockwall_county_foreclosure_notices', source_name: 'Rockwall', county: 'Rockwall', status: 'available', candidate_count: 1, blocked_reason: '', ocr: { ocr_documents_attempted: 2, ocr_documents_succeeded: 1, ocr_rows_extracted: 1, ocr_rows_with_address: 1, ocr_rows_with_sale_date: 1, ocr_skipped_oversize: 1, ocr_failures: 0 } }
        ]
      }
    }
  });
  const ocrBatch = await queueService.runDealBoardBatch({ market: { city: 'Dallas', county: 'Dallas', state: 'TX' }, limit: 25 }, { preview_impl: ocrPreview });
  assert.ok(ocrBatch.batch.ocr);
  assert.strictEqual(ocrBatch.batch.ocr.ocr_documents_attempted, 2);
  assert.strictEqual(ocrBatch.batch.ocr.ocr_rows_with_address, 1);

  // 3c) Daily auto-run: default off, clamped interval, persisted state,
  //     tick respects daily cap and the one-active-job rule.
  process.env.DEAL_BOARD_AUTO_RUN_PATH = path.join(tmpDir, 'deal-board-auto-run.json');
  const initialAuto = queueService.getAutoRunStatus({ city: 'Dallas', county: 'Dallas', state: 'TX' });
  assert.strictEqual(initialAuto.enabled, false, 'auto-run defaults OFF');
  assert.strictEqual(initialAuto.not_a_saved_lead, true);

  const enabled = queueService.setAutoRun({ market: { city: 'Dallas', county: 'Dallas', state: 'TX' }, enabled: true, interval_minutes: 5 }, {});
  assert.strictEqual(enabled.auto_run.enabled, true);
  assert.strictEqual(enabled.auto_run.interval_minutes, queueService.MIN_AUTO_RUN_INTERVAL_MINUTES, 'interval clamps to the 20-minute floor');
  assert.ok(enabled.auto_run.next_run_at, 'next run ETA visible');
  assert.strictEqual(enabled.auto_run.daily_cap, queueService.DAILY_AUTO_RUN_CAP);
  assert.ok(fs.existsSync(process.env.DEAL_BOARD_AUTO_RUN_PATH), 'schedule persisted');
  assert.strictEqual(JSON.parse(fs.readFileSync(process.env.DEAL_BOARD_AUTO_RUN_PATH, 'utf8')).store_kind, 'deal_board_auto_run_schedule_not_saved_leads');

  const disabled = queueService.setAutoRun({ market: { city: 'Dallas', county: 'Dallas', state: 'TX' }, enabled: false }, {});
  assert.strictEqual(disabled.auto_run.enabled, false);
  assert.strictEqual(disabled.auto_run.next_run_at, null);

  // latest exposes auto_run + daily progress.
  const latestWithDaily = queueService.latestDealBoardSnapshot({ market: { city: 'Dallas', county: 'Dallas', state: 'TX' } });
  assert.ok(latestWithDaily.auto_run, 'latest must expose auto-run state');
  assert.strictEqual(latestWithDaily.auto_run.enabled, false);
  assert.ok(latestWithDaily.daily, 'latest must expose daily progress');
  assert.ok(latestWithDaily.daily.batches_today >= 1);
  assert.ok(latestWithDaily.daily.address_rows_today >= 1);
  assert.strictEqual(typeof latestWithDaily.daily.ocr_address_rows_today, 'number');
  global.Date = ActualDate;

  // 3d) Snapshot integrity repair applies to persisted rows, not just new
  // preview output. Reads return a repaired copy; the next batch persists it.
  const integritySnapshotPath = path.join(tmpDir, 'snapshot-integrity.json');
  process.env.DEAL_BOARD_SNAPSHOTS_PATH = integritySnapshotPath;
  const integrityMarket = { city: 'Dallas', county: 'Dallas', state: 'TX' };
  const seenAt = '2026-07-12T08:00:00.000Z';
  function storedRow(overrides) {
    return Object.assign({
      queue_key: `stored|${Math.random().toString(16).slice(2)}`,
      headline: '100 Example St, Dallas, TX 75201',
      normalized_address: '100 Example St, Dallas, TX 75201',
      partial_address: '',
      maps_url: 'https://maps.example.test/pin',
      maps_search_url_review_needed: null,
      city: 'Dallas',
      county: 'Dallas',
      state: 'TX',
      quality_bucket: 'INSPECT_NOW',
      source_url: 'https://unknown.example.test/notices',
      source_document_url: 'https://unknown.example.test/notices/example.pdf',
      contact_status: 'CALL_READY',
      call_readiness: 'CALL_READY',
      next_best_action: 'CALL_SELLER',
      missing_fields: [],
      risk_flags: [],
      first_seen_at: seenAt,
      last_seen_at: seenAt,
      times_seen: 1,
      preview_only: true,
      not_a_saved_lead: true
    }, overrides || {});
  }
  const yellowA = storedRow({
    queue_key: 'stored|yellow-a',
    headline: '1111 Yellow Jacket Ln, Rockwall, TX 75032',
    normalized_address: '1111 Yellow Jacket Ln, Rockwall, TX 75032',
    county: 'Dallas',
    source_document_url: 'https://www.rockwallcountytexas.com/DocumentCenter/View/101',
    first_seen_at: '2026-07-01T08:00:00.000Z',
    owner_clue: 'Richer evidence'
  });
  const yellowB = storedRow({
    queue_key: 'stored|yellow-b',
    headline: '1111 Yellow Jacket Ln, Rockwall, TX 75032',
    normalized_address: '1111 Yellow Jacket Ln, Rockwall, TX 75032',
    county: 'Dallas',
    source_document_url: 'https://www.rockwallcountytexas.com/DocumentCenter/View/102',
    first_seen_at: '2026-07-02T08:00:00.000Z'
  });
  const prefixRow = storedRow({
    queue_key: 'stored|prefix',
    headline: '05825 320 Leopold Trl, Greenville, TX 75402',
    normalized_address: '05825 320 Leopold Trl, Greenville, TX 75402',
    city: 'Greenville',
    county: 'Hunt',
    source_document_url: 'https://apps.huntcounty.net/foreclosures/showdoc.asp?id=1'
  });
  const storedIntegrity = {
    version: 1,
    store_kind: 'deal_board_snapshots_not_saved_leads',
    updated_at: seenAt,
    markets: {
      'dallas|dallas|tx': {
        market: integrityMarket,
        rows: [
          prefixRow,
          yellowA,
          yellowB,
          storedRow({ queue_key: 'stored|rockwall', normalized_address: '309 Mohan Dr, Royse City, TX 75189', headline: '309 Mohan Dr, Royse City, TX 75189', county: 'Dallas', city: 'Royse City', source_document_url: 'https://www.rockwallcountytexas.com/DocumentCenter/View/103' }),
          storedRow({ queue_key: 'stored|hunt', normalized_address: '116 Comanche Dr, Greenville, TX 75402', headline: '116 Comanche Dr, Greenville, TX 75402', county: 'Dallas', city: 'Greenville', source_document_url: 'https://apps.huntcounty.net/foreclosures/showdoc.asp?id=2' }),
          storedRow({ queue_key: 'stored|unproven', normalized_address: '400 Example St, Dallas, TX 75201', headline: '400 Example St, Dallas, TX 75201', county: 'Dallas', source_document_url: '', source_url: 'https://unverified.example.test/property/400' }),
          storedRow({ queue_key: 'stored|six', normalized_address: '500 Example St, Dallas, TX 75201', headline: '500 Example St, Dallas, TX 75201' }),
          storedRow({ queue_key: 'stored|seven', normalized_address: '600 Example St, Dallas, TX 75201', headline: '600 Example St, Dallas, TX 75201' })
        ],
        batches: []
      }
    }
  };
  fs.writeFileSync(integritySnapshotPath, JSON.stringify(storedIntegrity, null, 2));
  const diskBeforeRead = fs.readFileSync(integritySnapshotPath, 'utf8');
  const repairedRead = queueService.latestDealBoardSnapshot({ market: integrityMarket });
  const readPrefix = repairedRead.rows.find((row) => row.queue_key === 'stored|prefix');
  assert.strictEqual(readPrefix.normalized_address, '');
  assert.strictEqual(readPrefix.partial_address, '05825 320 Leopold Trl, Greenville, TX 75402');
  assert.strictEqual(readPrefix.headline, '05825 320 Leopold Trl, Greenville, TX 75402');
  assert.strictEqual(readPrefix.maps_url, null);
  assert.ok(readPrefix.maps_search_url_review_needed);
  assert.strictEqual(readPrefix.quality_bucket, 'NEEDS_ZIP_REVIEW');
  assert.strictEqual(readPrefix.contact_status, 'ADDRESS_VERIFICATION_REQUIRED');
  assert.strictEqual(readPrefix.call_readiness, 'NEEDS_PROPERTY_IDENTITY');
  assert.ok(readPrefix.risk_flags.includes('ADDRESS_PREFIX_SUSPECTED_VERIFY_DOCUMENT'));
  assert.strictEqual(repairedRead.rows.find((row) => row.queue_key === 'stored|rockwall').county, 'Rockwall');
  assert.strictEqual(repairedRead.rows.find((row) => row.queue_key === 'stored|hunt').county, 'Hunt');
  assert.strictEqual(repairedRead.rows.find((row) => row.queue_key === 'stored|unproven').county, 'Dallas', 'no official host proof must not change county');
  assert.strictEqual(fs.readFileSync(integritySnapshotPath, 'utf8'), diskBeforeRead, 'read path must not write the snapshot');

  let censusCalls = 0;
  const censusResolver = async (input) => {
    censusCalls += 1;
    const street = input.street_or_partial;
    if (street.includes('Yellow Jacket')) return {
      resolved: true,
      matched_address: '1111 Yellow Jacket Ln, Rockwall, TX 75032',
      latitude: 32.9312,
      longitude: -96.4597,
      coordinate_source: 'us_census_geocoder_address_match'
    };
    return { resolved: true, matched_address: `Census ${street}` };
  };
  const emptyPreview = async () => ({ free_public_deals: [], rejected_generic_count: 0 });
  const repairedBatch = await queueService.runDealBoardBatch(
    { market: integrityMarket, limit: 25 },
    { preview_impl: emptyPreview, census_zip_resolver_impl: censusResolver }
  );
  assert.strictEqual(censusCalls, 5, 'stored Census backfill must cap lookups at five per batch');
  assert.strictEqual(repairedBatch.rows.length, 8, 'source rows survive exact Census address matches');
  const persistedPrefix = repairedBatch.rows.find((row) => row.queue_key === 'stored|prefix');
  assert.strictEqual(persistedPrefix.normalized_address, '');
  assert.strictEqual(persistedPrefix.maps_url, null);
  assert.strictEqual(persistedPrefix.next_best_action, 'VERIFY_ADDRESS_FROM_SOURCE_DOCUMENT');
  assert.ok(persistedPrefix.missing_fields.includes('verified street number and spelling (check source document)'));
  const yellowRows = repairedBatch.rows.filter((row) => row.census_matched_address === '1111 Yellow Jacket Ln, Rockwall, TX 75032');
  assert.strictEqual(yellowRows.length, 2);
  assert.deepStrictEqual(new Set(yellowRows.map((row) => row.queue_key)), new Set(['stored|yellow-a', 'stored|yellow-b']));
  assert.deepStrictEqual(new Set(yellowRows.map((row) => row.first_seen_at)),
    new Set(['2026-07-01T08:00:00.000Z', '2026-07-02T08:00:00.000Z']));
  assert.deepStrictEqual(new Set(yellowRows.map((row) => row.source_document_url)),
    new Set([yellowA.source_document_url, yellowB.source_document_url]));
  assert(yellowRows.every((row) => row.latitude === 32.9312 && row.longitude === -96.4597));
  assert(yellowRows.every((row) => row.coordinate_source === 'us_census_geocoder_address_match'));
  assert(repairedBatch.property_groups.some((group) => group.member_count === 2 &&
    group.member_queue_keys.includes('stored|yellow-a') && group.member_queue_keys.includes('stored|yellow-b')));
  assert.strictEqual(repairedBatch.rows.find((row) => row.queue_key === 'stored|rockwall').county, 'Rockwall');
  assert.strictEqual(repairedBatch.rows.find((row) => row.queue_key === 'stored|hunt').county, 'Hunt');

  const flagsAfterFirstBatch = persistedPrefix.risk_flags.slice();
  const idempotentBatch = await queueService.runDealBoardBatch(
    { market: integrityMarket, limit: 25 },
    { preview_impl: emptyPreview, census_zip_resolver_impl: censusResolver }
  );
  const idempotentPrefix = idempotentBatch.rows.find((row) => row.queue_key === 'stored|prefix');
  assert.deepStrictEqual(idempotentPrefix.risk_flags, flagsAfterFirstBatch, 'second repair must not duplicate flags');
  assert.strictEqual(idempotentBatch.rows.length, repairedBatch.rows.length, 'second repair must keep row count stable');

  const unresolvedRows = [storedRow({ normalized_address: '700 Example St, Dallas, TX 75201', census_matched_address: null })];
  const unresolvedCalls = await queueService.backfillCensusKeysForStoredRows(unresolvedRows, {
    census_zip_resolver_impl: async () => ({ resolved: false, reason: 'no_census_match' })
  });
  assert.strictEqual(unresolvedCalls, 1);
  assert.strictEqual(unresolvedRows[0].census_matched_address, null, 'unresolved Census rows must remain separate');

  // 3e) Sale-date urgency is source-backed only: known date formats sort,
  // while any other source text remains visible but cannot become a deadline.
  function relativeDateIso(days) {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }
  function usDate(iso) {
    return `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;
  }
  const yesterday = relativeDateIso(-1);
  const inThreeDays = relativeDateIso(3);
  const ambiguousSlash = usDate('2026-10-09');
  const saleSnapshotPath = path.join(tmpDir, 'sale-date-urgency.json');
  process.env.DEAL_BOARD_SNAPSHOTS_PATH = saleSnapshotPath;
  const saleMarket = { city: 'Dallas', county: 'Dallas', state: 'TX' };
  const pastSaleRow = storedRow({
    queue_key: 'stored|passed-sale',
    headline: '500 Past Sale St, Dallas, TX 75201',
    normalized_address: '500 Past Sale St, Dallas, TX 75201',
    sale_date_or_event_date: yesterday,
    sale_date_or_event_date_origin: 'sale_date',
    sale_date_iso: null,
    next_best_action: 'CALL_SELLER'
  });
  fs.writeFileSync(saleSnapshotPath, JSON.stringify({
    version: 1,
    store_kind: 'deal_board_snapshots_not_saved_leads',
    updated_at: seenAt,
    markets: { 'dallas|dallas|tx': { market: saleMarket, rows: [pastSaleRow], batches: [] } }
  }, null, 2));
  const saleDiskBeforeRead = fs.readFileSync(saleSnapshotPath, 'utf8');
  const saleRead = queueService.latestDealBoardSnapshot({ market: saleMarket });
  assert.strictEqual(saleRead.rows[0].sale_date_iso, yesterday);
  assert.ok(saleRead.rows[0].risk_flags.includes('SALE_DATE_PASSED_VERIFY_STATUS'));
  assert.strictEqual(saleRead.rows[0].next_best_action, 'VERIFY_SALE_STATUS_FROM_SOURCE_DOCUMENT');
  assert.strictEqual(fs.readFileSync(saleSnapshotPath, 'utf8'), saleDiskBeforeRead, 'read-time sale repair must not write the snapshot');
  assert.strictEqual(queueService.parseSaleDateIso(inThreeDays), inThreeDays);
  assert.strictEqual(queueService.parseSaleDateIso(ambiguousSlash), null, 'ambiguous slash dates must not be guessed');
  assert.strictEqual(queueService.parseSaleDateIso('sale on the first Tuesday'), null);

  const salePreview = async () => ({
    free_public_deals: [
      mockDeal({ headline: '101 ISO Sale St, Dallas, TX 75201', normalized_address: '101 ISO Sale St, Dallas, TX 75201', sale_date_or_event_date: inThreeDays }),
      mockDeal({ headline: '102 US Sale St, Dallas, TX 75201', normalized_address: '102 US Sale St, Dallas, TX 75201', sale_date_or_event_date: ambiguousSlash }),
      mockDeal({ headline: '103 Text Sale St, Dallas, TX 75201', normalized_address: '103 Text Sale St, Dallas, TX 75201', sale_date_or_event_date: 'first Tuesday in August' })
    ],
    rejected_generic_count: 0
  });
  const saleBatch = await queueService.runDealBoardBatch(
    { market: saleMarket, limit: 25 },
    { preview_impl: salePreview, census_zip_resolver_impl: async () => ({ resolved: false, reason: 'test_no_network' }) }
  );
  const isoSale = saleBatch.rows.find((row) => row.normalized_address === '101 ISO Sale St, Dallas, TX 75201');
  const usSale = saleBatch.rows.find((row) => row.normalized_address === '102 US Sale St, Dallas, TX 75201');
  const textSale = saleBatch.rows.find((row) => row.normalized_address === '103 Text Sale St, Dallas, TX 75201');
  assert.strictEqual(isoSale.sale_date_or_event_date, inThreeDays);
  assert.strictEqual(isoSale.sale_date_iso, inThreeDays);
  assert.strictEqual(usSale.sale_date_or_event_date, ambiguousSlash);
  assert.strictEqual(usSale.sale_date_iso, null, 'ambiguous slash dates stay unparsed');
  assert.strictEqual(textSale.sale_date_or_event_date, 'first Tuesday in August');
  assert.strictEqual(textSale.sale_date_iso, null);
  const persistedPastSale = saleBatch.rows.find((row) => row.queue_key === 'stored|passed-sale');
  assert.ok(persistedPastSale.risk_flags.includes('SALE_DATE_PASSED_VERIFY_STATUS'));
  assert.strictEqual(persistedPastSale.next_best_action, 'VERIFY_SALE_STATUS_FROM_SOURCE_DOCUMENT');
  const stableSaleBatch = await queueService.runDealBoardBatch(
    { market: saleMarket, limit: 25 },
    { preview_impl: async () => ({ free_public_deals: [], rejected_generic_count: 0 }), census_zip_resolver_impl: async () => ({ resolved: false, reason: 'test_no_network' }) }
  );
  const stablePastSale = stableSaleBatch.rows.find((row) => row.queue_key === 'stored|passed-sale');
  assert.strictEqual(stablePastSale.risk_flags.filter((flag) => flag === 'SALE_DATE_PASSED_VERIFY_STATUS').length, 1, 'passed-date flags must not duplicate');
  assert.strictEqual(stableSaleBatch.rows.length, saleBatch.rows.length, 'second batch must not change sale-date row count');

  // 4) Server routes exist and are admin-protected; no legacy agents involved.
  const serverSource = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const researchQueueRouteSource = fs.readFileSync(path.join(__dirname, '..', 'modules', 'research', 'research-queue-read-route.js'), 'utf8');
  assert.ok(serverSource.includes('researchQueueReadRoute.registerResearchQueueReadRoutes(app, requireAdminOrAgent, {'));
  assert.ok(serverSource.includes('authorizeSummary: (req, res) => contactSummaryAuthorized(req, res, true)'), 'derived summary requires its additional signed/scoped guard');
  assert.ok(researchQueueRouteSource.includes("authorizationFactory('deal_board:read')") && researchQueueRouteSource.includes("'/api/dashboard/free-public-deal-board/latest'") && researchQueueRouteSource.includes("'/api/dashboard/research-queue/current'"));
  assert.ok(/app\.post\('\/api\/dashboard\/free-public-deal-board\/run',\s*requireAdmin/.test(serverSource));
  assert.ok(/app\.get\('\/api\/dashboard\/free-public-deal-board\/job\/:id',\s*requireAdmin/.test(serverSource), 'job status route must be admin-protected');
  assert.ok(/startDealBoardBatchJob/.test(serverSource), 'run route must start a background job');
  assert.ok(/app\.post\('\/api\/dashboard\/free-public-deal-board\/auto-run',\s*requireAdmin/.test(serverSource), 'auto-run route must be admin-protected');
  assert.ok(/app\.post\('\/api\/dashboard\/free-public-deal-board\/contact-workflow',\s*requireAdmin/.test(serverSource), 'contact workflow route must be admin-protected');
  assert.ok(/app\.post\('\/api\/dashboard\/free-public-deal-board\/document-review-clear',\s*requireAdmin/.test(serverSource), 'document review clear route must be admin-protected');
  assert.ok(/app\.get\('\/api\/dashboard\/free-public-deal-board\/manual-evidence\/sample',\s*requireAdmin/.test(serverSource), 'manual evidence sample route must be admin-protected');
  assert.ok(/app\.post\('\/api\/dashboard\/free-public-deal-board\/manual-evidence\/upload',\s*requireAdmin/.test(serverSource), 'manual evidence upload route must be admin-protected');
  assert.ok(/app\.post\('\/api\/dashboard\/free-public-deal-board\/manual-evidence\/proposal',\s*requireAdmin/.test(serverSource), 'manual evidence confirmation route must be admin-protected');
  assert.ok(/app\.post\('\/api\/dashboard\/free-public-deal-board\/manual-evidence\/comp-confirmation',\s*requireAdmin,/.test(serverSource), 'single-comp confirmation route must use the admin gate');
  assert.ok(/app\.get\('\/api\/dashboard\/free-public-deal-board\/manual-evidence\/screenshot\/:id',\s*requireAdmin/.test(serverSource), 'stored screenshot preview route must be admin-protected');
  assert.ok(/app\.use\(\['\/api\/buyboxes', '\/api\/settings', '\/api\/integrations'\], requireAdmin\)/.test(serverSource), 'sensitive dashboard routes must reuse the fail-closed admin gate');
  assert.ok(serverSource.includes("code: 'ADMIN_AUTHORIZATION_UNAVAILABLE'"), 'admin authorization failures must return a clear unavailable code');
  assert.ok(!serverSource.includes('fail open for now'), 'no sensitive route may fail open');
  assert.ok(serverSource.includes('multer.memoryStorage()') && serverSource.includes('MAX_UPLOAD_BYTES'), 'screenshots must use bounded multipart upload rather than base64 JSON');
  assert.ok(/loadAutoRunFromDisk/.test(serverSource), 'server must restore the schedule on boot');
  const queueSource = fs.readFileSync(path.join(__dirname, '..', 'modules', 'research', 'deal-board-queue-service.js'), 'utf8');
  assert.ok(!/comp-agent|skip-trace-agent/.test(queueSource), 'no legacy agents');
  assert.ok(queueSource.includes('countyOnboardingArtifactCache') && queueSource.includes('mtimeMs'), 'county onboarding artifact reads must be cached by modification time');

  // 5) Dashboard renders the section: script tag wired, UI shows required fields.
  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'dashboard', 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('/dashboard/wos-public-deals.js?v=61'), 'dashboard must load the current cache-busted public deals script');
  assert.strictEqual((indexHtml.match(/writeAdminJson\('\/api\/buyboxes\/extract'/g) || []).length, 4, 'all duplicated buy-box extract actions must use guarded auth headers');
  assert.strictEqual((indexHtml.match(/writeAdminJson\('\/api\/buyboxes'/g) || []).length, 2, 'both duplicated buy-box save actions must use guarded auth headers');
  assert.ok(!indexHtml.includes('Default PIN:') && !indexHtml.includes('Admin (1234) sees everything'), 'shipped dashboard help must not display a PIN literal');
  const uiSource = fs.readFileSync(path.join(__dirname, '..', 'dashboard', 'wos-public-deals.js'), 'utf8');
  assert.ok(uiSource.includes('Best Public Deals'));
  assert.ok(uiSource.includes("Today\\'s Deal Desk"));
  assert.ok(uiSource.includes('Open Deal Finder'));
  assert.ok(uiSource.includes('wos-public-deals-market'), 'dashboard must expose the supported-market selector');
  assert.ok(uiSource.includes('San Antonio / Bexar, TX') && uiSource.includes('Detroit / Wayne, MI') && uiSource.includes('San Diego County, CA') && uiSource.includes('Los Angeles County, CA'), 'market selector must expose each producing non-Dallas market');
  assert.ok(uiSource.includes('latestUrl()'), 'snapshot reads must include the selected market query');
  assert.ok(uiSource.includes('market: selectedMarket()'), 'auto-run updates must use the selected market');
  assert.ok(uiSource.includes('market: batchMarket'), 'manual batches must use the selected market captured at start');
  assert.ok(uiSource.includes('Next auction'));
  assert.ok(uiSource.includes('ARV_lock_state') && uiSource.includes('MAO_lock_state'));
  assert.ok(uiSource.includes('Owner of record') && uiSource.includes('owner_record'), 'dashboard must render official owner record proof');
  assert.ok(uiSource.includes('Mailing route') && uiSource.includes('mailing_route'), 'dashboard must render MAIL_READY owner mailing routes');
  assert.ok(uiSource.includes('Entity lookup') && uiSource.includes('registered agent is not the seller'), 'dashboard must label registered agents honestly');
  assert.ok(uiSource.includes('row_state') && uiSource.includes('MAIL_READY'), 'dashboard must render row state and mail-ready counts');
  assert.ok(uiSource.includes('Needs contact search'), 'dashboard must show unfinished free-contact-search counts separately');
  assert.ok(uiSource.includes('NEEDS_CONTACT_SEARCH'), 'dashboard must render the contact-search segment');
  assert.ok(uiSource.includes('Needs skip trace'), 'dashboard must show skip-trace need counts');
  assert.ok(uiSource.includes('unknown-date rows searched for source-backed phone clues'), 'dashboard must explain phone evidence gathered while a row stays date-locked');
  assert.ok(uiSource.includes('API_CONTACT_WORKFLOW') && uiSource.includes('/contact-workflow'), 'dashboard must call the explicit contact-workflow route');
  assert.ok(uiSource.includes('API_DOCUMENT_REVIEW_CLEAR') && uiSource.includes('/document-review-clear'), 'dashboard must call the explicit document-review-clear route');
  assert.ok(uiSource.includes('Select outcome') && uiSource.includes('Mark contacted'), 'Deal Finder rows must expose the operator contact control');
  assert.ok(uiSource.includes('Nothing changes until you save an outcome.'), 'contact control must state that it is explicit operator input');
  assert.ok(uiSource.includes('Documents Needing Review'), 'dashboard must render the terminal document review panel');
  assert.ok(uiSource.includes('Mark reviewed'), 'dashboard must expose the terminal review clear button');
  assert.ok(uiSource.includes('Manual Evidence Packet'), 'dashboard must render the manual evidence packet');
  assert.ok(uiSource.includes('Comp captures awaiting your confirmation:') && uiSource.includes('Rows with 3 confirmed comps in this sample:'), 'manual evidence packet must show pending captures and confirmed-comp sample count');
  assert.ok(uiSource.includes('wos-evidence-image') && uiSource.includes('loadManualEvidenceImages'), 'manual evidence proposals must load their protected image through authenticated fetch');
  assert.ok(!indexHtml.includes('rebuildLinksOnce'), 'dashboard load must not invoke saved-lead link rebuilding');
  assert.ok(!indexHtml.includes('montsan_links_rebuilt_v3'), 'dashboard must not retain the automatic rebuild localStorage gate');
  assert.ok(indexHtml.includes('rebuildAllLeadLinksExplicit') && indexHtml.includes('rewrites the address and link fields on every saved lead'), 'settings must expose an explicit warned saved-lead maintenance action');
  assert.ok(indexHtml.includes('readAdminJsonOrEmpty') && indexHtml.includes("typeof window._authHeaders === 'function'"), 'admin-gated buy-box reads must use guarded auth headers');
  assert.ok(uiSource.includes('API_MANUAL_EVIDENCE_UPLOAD') && uiSource.includes('/manual-evidence/upload'), 'dashboard must call the screenshot upload route');
  assert.ok(uiSource.includes('API_MANUAL_EVIDENCE_PROPOSAL') && uiSource.includes('/manual-evidence/proposal'), 'dashboard must confirm OCR proposals through an explicit route');
  assert.ok(uiSource.includes('API_MARKET_DEMAND_INDEX') && uiSource.includes('County Demand Index'), 'dashboard must render the separate county demand index');
  assert.ok(uiSource.includes('Open research set') && uiSource.includes('window.open'), 'manual evidence card must open the existing human research links without a server fetch');
  assert.ok(uiSource.includes('max-height:620px'), 'dashboard summary must leave enough stable room for the county demand index');
  assert.ok(uiSource.includes('slice(0, 400)') && uiSource.includes('sources and dates'), 'dashboard must surface the top 400 counties with component provenance');
  assert.ok(uiSource.includes('Strict comp grid evidence') && uiSource.includes('NOT_APPLIED'), 'dashboard must show applied and skipped comp-grid criteria');
  assert.ok(/app\.get\('\/api\/dashboard\/market-demand-index',\s*requireAdmin/.test(serverSource), 'market demand index route must be admin-protected');
  assert.ok(uiSource.includes('Nothing counts until you confirm.'), 'dashboard must state that OCR proposals are unconfirmed');
  assert.ok(uiSource.includes('Conflict - no overwrite'), 'dashboard must surface screenshot conflicts without overwriting official evidence');
  assert.ok(uiSource.includes('Zillow') && uiSource.includes('CyberBackgroundChecks'), 'dashboard must expose human research link controls');
  assert.ok(uiSource.includes('subject_property') && uiSource.includes('sold_comp') && uiSource.includes('county_appraisal_record') && uiSource.includes('auction_status') && uiSource.includes('skip_trace'), 'dashboard must provide all five evidence slots');
  assert.ok(uiSource.includes('does nothing until clicked'), 'dashboard must state the review panel is read-only until clicked');
  assert.ok(uiSource.includes('CLOSED_NOT_INTERESTED') && uiSource.includes('Closed - Not Interested'), 'dashboard must render closed-not-interested as its own segment');
  assert.ok(uiSource.includes('contact_workflow_attempts') && uiSource.includes('Last contact attempt'), 'dashboard must expose append-only contact attempt history');
  assert.ok(queueSource.includes('contact_workflow_invalidated_routes') && queueSource.includes('OPERATOR_WRONG_NUMBER_REPORTED'), 'wrong-number contact workflow must invalidate the disproven route');
  assert.ok(uiSource.includes('next_best_action'));
  assert.ok(uiSource.includes('Verified money facts') && uiSource.includes('plain_english_meaning'), 'visible source money must use canonical labels and meanings');
  assert.ok(uiSource.includes('parcel only - no street address on the public record'), 'parcel-only public-record comps must render an explicit non-address label');
  assert.ok(uiSource.includes('Research contacts - not the seller'), 'dashboard must separate non-seller research contacts');
  assert.ok(uiSource.includes('SELLER_CONTACT_ELIGIBLE') && uiSource.includes('wos-copy-seller-number'), 'dashboard must gate seller call and copy controls on eligibility');
  assert.ok(indexHtml.includes('/dashboard/wos-public-deals.js?v=61'), 'dashboard must load the current secure helper workbench');
  assert.ok(uiSource.includes('Provider estimate (clue only; not a sold comp)'), 'provider estimate must be labeled as a clue, not a sold comp');
  assert.ok(uiSource.includes('Site estimate (not a sold comp)'), 'confirmed site estimates must remain visibly separate from comps');
  assert.ok(uiSource.includes('foreclosure_type') && uiSource.includes('Type: <b>'), 'dashboard must render foreclosure type');
  assert.ok(uiSource.includes('Official event/status') && uiSource.includes('status_evidence_text'), 'dashboard must render source-stated status evidence');
  assert.ok(uiSource.includes('Doc #<b>') && uiSource.includes('filing_period'), 'dashboard must render document number and filing period');
  assert.ok(uiSource.includes('(not a sale date)'), 'dashboard must label filing period as not a sale date');
  assert.ok(uiSource.includes('seller_questions'));
  assert.ok(uiSource.includes('/api/dashboard/research-queue/current') && uiSource.includes(queueServiceRoute('/run')));
  assert.ok(uiSource.includes('Preview: not saved yet'), 'Owner455.8 plain wording must still distinguish preview rows from saved leads');
  assert.ok(uiSource.includes('Source coverage'), 'dashboard must render the source coverage table');
  assert.ok(uiSource.includes('docs read'), 'coverage table must show docs read counts');
  assert.ok(uiSource.includes('blocked_reason'), 'coverage table must show blocked reasons');
  assert.ok(uiSource.includes('Rejected sample'), 'coverage table must show rejected URL samples');
  assert.ok(uiSource.includes('rejected_url_samples'), 'coverage table must read rejected URL samples');
  assert.ok(uiSource.includes('today_rows'), 'dashboard must show daily rows');
  assert.ok(/type="checkbox" id="wos-public-deals-auto"(?![^>]*checked)/.test(uiSource), 'auto-refresh must exist and default OFF');
  assert.ok(uiSource.includes('Auto-refresh every 20 min'), 'auto-refresh interval must be 20 minutes');
  assert.ok(uiSource.includes("/job/"), 'dashboard must poll the background job endpoint');
  assert.ok(uiSource.includes('Batch running'), 'dashboard must show running progress');
  assert.ok(uiSource.includes('ocr_documents_attempted'), 'dashboard must show OCR diagnostics');
  assert.ok(uiSource.includes('/auto-run'), 'dashboard toggle must drive the server-side schedule');
  assert.ok(uiSource.includes('address_rows_today'), 'dashboard must show daily progress');
  assert.ok(uiSource.includes('next_run_at'), 'dashboard must show next run ETA');
  assert.ok(uiSource.includes('last_error'), 'dashboard must surface the last auto-run error');
  assert.ok(uiSource.includes('ocr_text_quality_score'), 'dashboard must show OCR quality score');
  assert.ok(uiSource.includes('Document re-extraction'), 'dashboard must show stored document re-extraction diagnostics');
  assert.ok(uiSource.includes('complete_address_recovered_count'), 'dashboard must show complete-address recoveries');
  assert.ok(uiSource.includes('needs_zip_review_recovered_count'), 'dashboard must show ZIP/address-review recoveries');

  // 6) The operator panels exist: Daily Deal Machine, ZIP Review, segmented Lead Operations Queue.
  assert.ok(uiSource.includes('Daily Deal Machine'), 'dashboard must render the Daily Deal Machine panel');
  assert.ok(uiSource.includes('ZIP Review'), 'dashboard must render the ZIP Review panel');
  assert.ok(uiSource.includes('Lead Operations Queue'), 'dashboard must render the segmented Lead Operations Queue');
  assert.ok(uiSource.includes('VERIFY_ZIP_FROM_SOURCE_DOCUMENT'), 'ZIP Review panel must show the verify-from-document action');
  assert.ok(uiSource.includes('Never guess or fake a zip'), 'ZIP Review panel must carry the no-fake-zip warning');
  assert.ok(uiSource.includes('maps_search_url_review_needed'), 'ZIP Review panel must use the review-labeled maps search link');
  assert.ok(uiSource.includes('Source blockers'), 'Daily Deal Machine must list source blockers');
  assert.ok(uiSource.includes('batches_today'), 'Daily Deal Machine must show batches today');
  assert.ok(uiSource.includes('ocr_address_rows_today'), 'Daily Deal Machine must show OCR rows today');
  assert.ok(uiSource.includes('TITLE_NEEDED') && uiSource.includes('BLOCKED'), 'dashboard must render every lead-operations segment');
  assert.ok(uiSource.includes('no verified public title workflow source yet'), 'title workflow must remain an honest placeholder');
  assert.ok(uiSource.includes('row_state_reason') && uiSource.includes('row_state_next_action'), 'each work-queue row must show a plain-English reason and action');
  assert.ok(uiSource.includes('County Onboarding'), 'dashboard must render the county onboarding panel');
  assert.ok(uiSource.includes('readiness_counts'), 'county onboarding panel must show readiness counts');
  assert.ok(uiSource.includes('throughput_plan'), 'county onboarding panel must show the throughput plan');
  assert.ok(uiSource.includes('Hypothesis'), 'county onboarding panel must separate hypotheses from blocked findings');
  assert.ok(uiSource.includes('survey artifact') || uiSource.includes('probe artifacts'), 'county onboarding panel must explain the artifact surface');
  assert.ok(uiSource.includes('sale_date_iso'), 'dashboard must consume the normalized sale-date key');
  assert.ok(uiSource.includes('Sale date passed - verify status'), 'dashboard must render passed-sale verification badge');
  assert.ok(uiSource.includes('sortTopDealsRows'), 'dashboard must use the urgency comparator');
  assert.ok(uiSource.includes("window.APP && window.APP.page"), 'addon must read the active page');
  assert.ok(uiSource.includes("page === 'dashboard'"), 'addon must have a dashboard branch');
  assert.ok(uiSource.includes("page === 'findme_scout'"), 'addon must have a Deal Finder branch');
  assert.ok(uiSource.includes('removeSection'), 'addon must remove itself on non-target pages');
  assert.ok(uiSource.includes('dataset.wosTarget'), 'addon must stamp the mounted target on the section');
  assert.ok(uiSource.includes('pendingRequestId') && uiSource.includes('activeRequestId'), 'addon must token-guard snapshot requests without starving remounted sections');
  assert.ok(uiSource.includes('mountForCurrentPage'), 'addon must refresh from the current page state');
  assert.ok(uiSource.includes("row.row_state === 'LOCKED'"), 'Dashboard top urgent must exclude canonically locked rows');
  assert.ok(uiSource.includes("riskFlags.indexOf('ADDRESS_PREFIX_SUSPECTED_VERIFY_DOCUMENT')"), 'Dashboard top urgent must exclude prefix-suspected rows');
  assert.ok(uiSource.includes("riskFlags.indexOf('SALE_DATE_PASSED_VERIFY_STATUS')"), 'Dashboard top urgent must exclude passed-sale rows');
  assert.ok(uiSource.includes("chip('Actionable now'"), 'Dashboard card must show current actionable inventory before today-only activity');
  assert.ok(uiSource.includes('lifecycleChip'), 'row cards must surface lifecycle status');
  assert.ok(uiSource.includes('ledgerList'), 'row cards must surface enrichment ledger attempts');
  assert.ok(uiSource.includes('Blocked / Quarantined'), 'Dashboard must keep quarantined rows in a separate collapsed segment');
  assert.ok(uiSource.includes('blocked_inventory_breakdown'), 'Dashboard must consume the server-side blocked inventory breakdown');
  assert.ok(uiSource.includes('blockedInventoryGroups'), 'Dashboard must group blocked rows by subreason');
  assert.ok(uiSource.includes('LOCKED_NO_COMPLETE_ADDRESS') && uiSource.includes('LOCKED_NO_SOURCED_IDENTITY'), 'Dashboard must render address and identity blocked subreasons');
  assert.ok(uiSource.includes('Verify the complete address from the source document.'), 'Dashboard must show address-repair next action');
  assert.ok(uiSource.includes('Run or await the public owner/taxpayer record lookup.'), 'Dashboard must show identity next action');
  assert.ok(uiSource.includes('Reference only; not a callable lead.'), 'Dashboard must label reference/bad/skipped inventory');
  assert.ok(uiSource.includes('rejected_reason_distribution'), 'Dashboard must show the rejected/source-proof reason split');
  assert.ok(uiSource.includes('Rejected/source-proof split'), 'Dashboard must label the reason-code split');
  assert.ok(uiSource.includes("row.quality_bucket === 'SOURCE_PROOF_ONLY'") && uiSource.includes("row.quality_bucket === 'REJECTED_GENERIC'"), 'Dashboard must classify reference/bad/skipped rows by explicit buckets only');
  assert.ok(!uiSource.includes('\\b(RESEARCH|REFERENCE|BAD|SKIPPED)\\b'), 'Dashboard must not scan free-text prose for reference/bad/skipped classification');
  assert.ok(uiSource.includes('outside the first 100 loaded rows'), 'Dashboard must explain when aggregate rows are not loaded in the response');
  assert.ok(uiSource.includes("return 'CALL_READY'"), 'Dashboard urgent rows must label call-ready context');
  assert.ok(uiSource.includes("return 'Sale in '"), 'Dashboard urgent rows must label sale urgency context');
  assert.ok(uiSource.includes("return row.quality_bucket || 'REVIEW'"), 'Dashboard urgent rows must label their bucket context');
  assert.ok(uiSource.includes('}).slice(0, 3)'), 'Dashboard top urgent must take up to three clean rows without padding');
  assert.ok(uiSource.includes('mount nothing') || uiSource.includes('remove #wos-public-deals') || uiSource.includes('removeSection();'), 'addon must include a mount-nothing fallback');
  const uiContext = {
    window: {},
    document: { readyState: 'loading', addEventListener: () => {} },
    MutationObserver: function MutationObserver() {},
    setInterval: () => {},
    setTimeout: () => {},
    fetch: () => Promise.resolve({ json: () => Promise.resolve({}) })
  };
  vm.runInNewContext(uiSource, uiContext);
  const fitHtml = uiContext.window.__wosPublicDealsTestHooks.rowCard(mockDeal({
    deal_fit_explanation: {
      priority: { band: 'WORTH_A_LOOK', why: 'A sourced notice merits review.',
        best_fit: { path: 'Subject-to', verdict: 'LIKELY', why: 'Loan balance unknown - ask the owner.' },
        next_step: 'Capture qualifying sold-property screenshots.' },
      fits: [{ path: 'Subject-to', verdict: 'LIKELY', why: 'Loan balance unknown - ask the owner.',
        seller_question: 'Ask for the current balance.' }]
    },
    verified_comps: [{ comp_address: '100 Test St, Dallas, TX 75201', sold_price: 100000,
      sold_date: '2026-08-01', source_kind: 'paid_api', provider_name: 'fixture-provider',
      price_basis: 'recorded_sale', source_url: 'https://records.example.test/sale/1' }]
  }), false);
  assert(fitHtml.includes('Priority: WORTH A LOOK') && fitHtml.includes('Best fit: Subject-to') &&
    fitHtml.includes('Next step:') && fitHtml.includes('What is this?'));
  assert(fitHtml.includes('fixture-provider - recorded_sale'), 'paid source and price basis must be visible on the card');
  assert.strictEqual(uiContext.window.__wosPublicDealsTestHooks.selectedMarket().key, 'dallas', 'public-deals market defaults to Dallas');
  uiContext.window.__wosPublicDealsTestHooks.storeSelectedMarket('san_antonio');
  assert.strictEqual(uiContext.window.__wosPublicDealsTestHooks.selectedMarket().county, 'Bexar');
  assert.ok(/city=San%20Antonio&county=Bexar&state=TX/.test(uiContext.window.__wosPublicDealsTestHooks.latestUrl()), 'latest snapshot URL must target the selected market');
  const countyCoverage = uiContext.window.__wosPublicDealsTestHooks.countyCoverageHtml;
  const unstagedCoverage = countyCoverage({ state: 'no county file ingested', markets: {
    'dallas|dallas|tx': { rows_total: 254, county_distribution: { 'Ellis County, TX': 2, 'Dallas County, TX': 251, 'unknown/unset county': 1 } }
  }, ellis: { rows_total: 2, yield: null } }, 'dallas|dallas|tx');
  assert.ok(unstagedCoverage.includes('254 stored rows across 3 county buckets; 2 in Ellis County'));
  assert.ok(unstagedCoverage.includes('Ellis across all stored markets:</b> 2 rows'));
  assert.ok(unstagedCoverage.includes('Ownership and mailing yield not measured. no county file ingested'));
  assert.ok(!unstagedCoverage.includes('MAIL_READY gain:'), 'unstaged file must never imply owner or mailing yield');
  assert.ok(!unstagedCoverage.includes('do not reconcile'), 'county bucket totals must reconcile');
  const stagedCoverage = countyCoverage({ state: 'ready_for_explicit_apply', markets: {
    'dallas|dallas|tx': { rows_total: 2, county_distribution: { 'Ellis County, TX': 2 } }
  }, ellis: { rows_total: 2, exact_match: 1, ambiguous_match: 0, no_match: 1,
    yield: { owner_of_record: 1, mailing_address: 1, mail_ready: 1 },
    equity_clue_distribution: { LIKELY_EQUITY: 1, LIKELY_THIN: 0, LIKELY_NONE: 0, UNKNOWN: 0 },
    qualifying_candidate_count: 0 } }, 'dallas|dallas|tx');
  assert.ok(stagedCoverage.includes('Exact matches: 1; ambiguous: 0; no match: 1'));
  assert.ok(stagedCoverage.includes('Owner gain: 1; mailing gain: 1; MAIL_READY gain: 1'));
  assert.ok(stagedCoverage.includes('not ARV or debt'));
  assert.ok(!stagedCoverage.includes('apply'), 'read-only panel must not offer an apply action');
  const stagedRequests = [];
  uiContext.window.APP = { page: 'dashboard' };
  uiContext.window.__wosPublicDealsTestHooks.storeSelectedMarket('dallas');
  uiContext.FormData = class SyntheticFormData {
    constructor() { this.fields = []; }
    append() { this.fields.push(Array.from(arguments)); }
  };
  uiContext.fetch = (url, options) => {
    stagedRequests.push({ url, options });
    if (url.endsWith('/county-appraisal-stage')) return Promise.resolve({ ok: true, json: async () => ({ ok: true, indexed_snapshot_records: 1 }) });
    if (url.endsWith('/county-appraisal-preview')) return Promise.resolve({ ok: true, json: async () => ({
      ok: true, state: 'ready_for_explicit_apply', markets: {
        'dallas|dallas|tx': { rows_total: 18, county_distribution: { 'Ellis County, TX': 18 } }
      }, ellis: { rows_total: 18, exact_match: 1, ambiguous_match: 0, no_match: 17,
        yield: { owner_of_record: 1, mailing_address: 1, mail_ready: 1 },
        equity_clue_distribution: { LIKELY_EQUITY: 0, LIKELY_THIN: 0, LIKELY_NONE: 0, UNKNOWN: 1 },
        ranked_candidates: [], qualifying_candidate_count: 0 },
      ingest_provenance: { file_name: 'ellis_ownership.dbf', record_count: 102906, file_hash: 'a'.repeat(64) }
    }) });
    throw new Error('unexpected network request');
  };
  const stageMessage = { textContent: '' };
  const stageInput = { files: [{ name: 'ellis_ownership.dbf', size: 268483868 }] };
  const stageHost = { querySelector: (selector) => selector === '.wos-county-stage-file' ? stageInput : stageMessage };
  const stageButton = { disabled: false, textContent: '', closest: () => stageHost };
  const coverageResult = { innerHTML: '' };
  const stageContainer = { querySelector: () => coverageResult };
  assert.strictEqual(await uiContext.window.__wosPublicDealsTestHooks.stageEllisCountyFile(stageContainer, stageButton), true);
  assert.deepStrictEqual(stagedRequests.map((entry) => entry.url), [
    '/api/dashboard/research-queue/county-appraisal-stage',
    '/api/dashboard/research-queue/county-appraisal-preview'
  ], 'staging must call only the stage route and read-only preview, never apply');
  assert.strictEqual(stagedRequests[0].options.method, 'POST');
  assert.deepStrictEqual(stagedRequests[0].options.body.fields.map((field) => field[0]), ['county', 'state', 'county_file']);
  assert.ok(coverageResult.innerHTML.includes('18 in Ellis County'));
  assert.ok(stageMessage.textContent.includes('No ownership evidence was applied'));
  assert.strictEqual(stageButton.disabled, false);
  const packetFixture = {
    manual_evidence_packet: {
      selected_count: 1,
      items: [{
        queue_key: 'synthetic|dashboard-packet|1',
        headline: 'SYNTHETIC TEST PROPERTY',
        address: '100 Synthetic Proof St, Dallas, TX 75201',
        address_state: 'complete_source_supported_address',
        lead_origin: 'SYNTHETIC TEST ONLY',
        source_proof_url: 'https://county.example.gov/synthetic-proof.pdf',
        source_event_date: '2026-09-15',
        source_last_checked_at: '2026-09-08T12:00:00.000Z',
        why_worth_checking: 'Synthetic fixture for render-path verification.',
        row_state: 'CALL_READY',
        missing_evidence: ['3 verified sold comps'],
        research_links: [],
        packet: {
          evidence_items: [],
          evaluation: {
            confirmed_evidence_count: 2,
            verified_sold_comp_count: 0,
            arv_status: 'ARV_LOCKED_NEEDS_3_VERIFIED_SOLD_COMPS',
            readiness: {
              can_contact: { status: 'YES', reason: 'Synthetic supported contact route.' },
              can_value: { status: 'NO', reason: 'Synthetic fixture has fewer than three comps.' },
              ready_to_offer: { status: 'NO', reason: 'Synthetic fixture is not offer ready.' },
              event_status: { reason_text: 'Synthetic event status for rendering only.' }
            }
          }
        }
      }]
    }
  };
  const dashboardPanels = uiContext.window.__wosPublicDealsTestHooks.panelsForPage('dashboard', packetFixture, [], '');
  const afterSalePanels = uiContext.window.__wosPublicDealsTestHooks.panelsForPage('dashboard', Object.assign({}, packetFixture, {
    post_sale_candidates: [{ property_address: '101 Synthetic Past St, Dallas, TX 75201', sale_date: '2026-05-05',
      source_url: 'https://www.dallascounty.org/official-notice.pdf', sale_outcome: 'OUTCOME_UNKNOWN' }]
  }), [], '');
  assert.ok(afterSalePanels.includes('After the sale') && afterSalePanels.includes('101 Synthetic Past St'));
  assert.ok(afterSalePanels.includes('Excluded after proof review: 0'));
  const invalidatedAfterSalePanels = uiContext.window.__wosPublicDealsTestHooks.panelsForPage('dashboard',
    Object.assign({}, packetFixture, { post_sale_candidates: [], post_sale_candidate_total: 0,
      post_sale_invalidated: 2 }), [], '');
  assert.ok(invalidatedAfterSalePanels.includes('After the sale · 0'));
  assert.ok(invalidatedAfterSalePanels.includes('Excluded after proof review: 2'));
  assert.ok(!invalidatedAfterSalePanels.includes('101 Synthetic Past St'));
  assert.ok(afterSalePanels.includes('Outcome unknown') && afterSalePanels.includes('may have been postponed, cancelled or completed'));
  assert.ok(!afterSalePanels.includes('former owner'));
  const boundedAfterSalePanels = uiContext.window.__wosPublicDealsTestHooks.panelsForPage('dashboard',
    Object.assign({}, packetFixture, { post_sale_candidate_total: 3000,
      post_sale_candidates: Array.from({ length: 21 }, (_, index) => ({
        property_address: `${index + 1} Synthetic Past St`, sale_date: '2026-05-05',
        source_url: 'https://www.dallascounty.org/official-notice.pdf' })) }), [], '');
  assert.ok(boundedAfterSalePanels.includes('Showing 20 of 3000'));
  assert.ok(!boundedAfterSalePanels.includes('21 Synthetic Past St'));
  assert.ok(!afterSalePanels.includes('Ready to offer: YES'));
  const dealFinderPanels = uiContext.window.__wosPublicDealsTestHooks.panelsForPage('findme_scout', packetFixture, [], '');
  ['Manual Evidence Packet', 'Can contact', 'Can value', 'Ready to offer', 'Sale/event date', 'Last checked', '100 Synthetic Proof St, Dallas, TX 75201'].forEach((text) => {
    assert.ok(dashboardPanels.includes(text), `Dashboard rendered output must include ${text}`);
    assert.ok(dealFinderPanels.includes(text), `Deal Finder rendered output must include ${text}`);
  });
  assert.ok(dashboardPanels.includes('2 confirmed evidence'), 'Dashboard packet title must retain the confirmed-evidence count');
  assert.ok(dashboardPanels.includes('County coverage') && dashboardPanels.includes('Refresh county coverage'), 'main dashboard must expose the read-only county preview');
  assert.ok(dashboardPanels.includes('Stage Ellis file for preview') && dashboardPanels.includes('Staging does not apply evidence to leads'), 'staging must be explicit and not an apply action');
  assert.ok(!dashboardPanels.includes('county-appraisal-apply') && !dashboardPanels.includes('county-appraisal-stage'), 'dashboard preview must not include production write controls');
  assert.strictEqual((dashboardPanels.match(/Manual Evidence Packet/g) || []).length, 1, 'Dashboard must render exactly one Manual Evidence Packet heading');
  assert.ok(!dashboardPanels.includes('Ready to offer: YES'), 'Dashboard must never render automatic offer authorization');
  assert.ok(!dealFinderPanels.includes('Ready to offer: YES'), 'Deal Finder must never render automatic offer authorization');
  assert.strictEqual(typeof uiContext.window.__wosPublicDealsTestHooks.manualEvidencePanel, 'function');
  assert.strictEqual(typeof uiContext.window.__wosPublicDealsTestHooks.manualEvidenceCard, 'function');
  assert.strictEqual(typeof uiContext.window.__wosPublicDealsTestHooks.contactRoutesHtml, 'function');
  assert.strictEqual(typeof uiContext.window.__wosPublicDealsTestHooks.phoneReadinessHtml, 'function');
  assert.strictEqual(typeof uiContext.window.__wosPublicDealsTestHooks.rowCard, 'function');
  assert.strictEqual(typeof uiContext.window.__wosPublicDealsTestHooks.leverageDossierHtml, 'function');
  assert.strictEqual(typeof uiContext.window.__wosPublicDealsTestHooks.debtFactsHtml, 'function');
  const unknownFact = { value: null, status: 'UNKNOWN', provenance: {} };
  const originalLoanFact = { value: '$150,000', status: 'VERIFIED', provenance: { source_url: 'https://county.example.gov/deed/1' } };
  const dossierHtml = uiContext.window.__wosPublicDealsTestHooks.rowCard({
    queue_key: 'cycle36-dossier', normalized_address: '3808 Kings Dr, Ennis, TX 75119', county: 'Ellis',
    row_state: 'LOCKED', row_state_reason: 'Legacy contact state remains locked.',
    contact_state: 'LOCKED', contact_state_reason: 'No contact route is ready.',
    property_state: 'NEEDS_COMPS', property_state_reason: 'Fewer than 3 qualifying sold comps are available.',
    lifecycle_status: { status: 'FRESH', quarantined: false }, distress_evidence: {},
    leverage_dossier: {
      identity: { normalized_address: unknownFact, parcel_id: unknownFact, beds: unknownFact, baths: unknownFact, sqft: unknownFact, year_built: unknownFact, lot_size: unknownFact, property_type: unknownFact },
      ownership: { owner_of_record: unknownFact, owner_role: unknownFact, prior_sale_price: unknownFact, prior_sale_date: unknownFact, years_held: unknownFact },
      debt: { original_loan_amount: originalLoanFact, lien_amounts: unknownFact, tax_due: unknownFact, judgment_amount: unknownFact, minimum_bid: unknownFact, unknown_source_amount: unknownFact },
      distress_overlay: {}
    },
    equity_estimate: { status: 'UNKNOWN', equity_estimate: null, equity_basis: 'unknown', room_to_offer: 'UNKNOWN' },
    room_to_offer: 'UNKNOWN', subject_grid_readiness: { missing: ['year_built'] },
    manual_comp_grid_rejection_reasons: ['comp_outside_one_mile']
  });
  assert.ok(dossierHtml.includes('Contact status:') && dossierHtml.includes('Property status:') && dossierHtml.includes('Legacy combined state:'));
  assert.ok(dossierHtml.includes('Property leverage dossier') && dossierHtml.includes('Original loan amount - not the current payoff.'));
  assert.ok(dossierHtml.includes('Equity clue') && dossierHtml.includes('Unknown') && dossierHtml.includes('subject year built') && dossierHtml.includes('comp rejected: comp outside one mile'));
  const appraisalRow = { queue_key: 'ellis-appraisal', county: 'Ellis', normalized_address: '3808 Kings Dr, Ennis, TX 75119',
    county_appraisal_record: { county: 'Ellis', source_kind: 'official_public_record', owner_of_record: 'PUBLIC OWNER',
      mailing_address: 'PO BOX 10', owner_occupied: false, homestead_exemption: null,
      legal_description: 'LOT 12', lot_size_acres: 0.1148, parcel_id: '292247', latest_deed_date: '2023-06-29',
      assessed_value: 246266, source_url: 'https://www.elliscad.org/property-detail/292247/2027' },
    appraisal_conflicts: [{ field: 'lot_size', prior_value: 4791, official_value: 5001,
      source_won: 'official_public_record', reason: 'Official county record.' }] };
  const appraisalHtml = uiContext.window.__wosPublicDealsTestHooks.rowCard(appraisalRow);
  assert(appraisalHtml.includes('County appraisal record (Ellis CAD, official public record)'));
  assert(appraisalHtml.includes('County appraised value (clue only - not an ARV, not a sold comp, not an amount owed)'));
  assert(appraisalHtml.includes('PUBLIC OWNER') && appraisalHtml.includes('PO BOX 10') && appraisalHtml.includes('4,791') === false);
  assert(appraisalHtml.includes('prior 4791; county 5001; winner official_public_record'));
  assert(!uiContext.window.__wosPublicDealsTestHooks.rowCard(Object.assign({}, appraisalRow, { county: 'Dallas' }))
    .includes('County appraisal record (Ellis CAD, official public record)'));
  const phoneHook = uiContext.window.__wosPublicDealsTestHooks.phoneReadinessHtml;
  const verifiedPhoneRoute = {
    route_kind: 'phone', value: '(214) 555-0100', seller_contact_eligibility: 'SELLER_CONTACT_ELIGIBLE',
    source_kind: 'official_public_record', source_url: 'https://county.example.gov/owner/1',
    evidence_text: 'Owner of record phone: (214) 555-0100.'
  };
  assert.ok(phoneHook({
    lifecycle_status: { status: 'FRESH', quarantined: false }, free_contact_routes: [verifiedPhoneRoute]
  }).includes('Verified seller phone available'));
  assert.ok(phoneHook({
    lifecycle_status: { status: 'DATE_UNKNOWN_REVERIFY', quarantined: true }, free_contact_routes: [verifiedPhoneRoute]
  }).includes('Phone found, but do not call yet'));
  assert.ok(phoneHook({
    lifecycle_status: { status: 'FRESH', quarantined: false },
    free_contact_routes: [Object.assign({}, verifiedPhoneRoute, { seller_contact_eligibility: 'RESEARCH_ONLY' })]
  }).includes('Phone candidate found, but it is not call-ready'));
  assert.ok(phoneHook({ lifecycle_status: { status: 'FRESH', quarantined: false }, free_contact_routes: [] })
    .includes('Email is optional and is not required for this workflow'));
  const distressCardHtml = uiContext.window.__wosPublicDealsTestHooks.rowCard({
    queue_key: 'distress-truth-row',
    normalized_address: '100 Truth St, Dallas, TX 75201',
    subject_address_verified_for_research: true,
    county: 'Dallas',
    row_state: 'NEEDS_CONTACT_SEARCH',
    quality_bucket: 'INSPECT_NOW',
    why_this_might_be_a_deal: 'Official trustee sale notice.',
    status_evidence_text: 'Sale scheduled by official notice.',
    source_document_url: 'https://county.example.gov/notices/truth.pdf',
    sale_venue_address: '101 W Main St, Waxahachie, TX 75165',
    sale_venue_source_url: 'https://county.example.gov/notices/truth.pdf',
    source_date: '2026-09-09',
    last_checked_at: '2026-09-10T12:00:00.000Z',
    lifecycle_status: { status: 'FRESH', quarantined: false, reason_text: 'Source evidence is dated 1 day ago.' },
    distress_evidence: {
      distress_reason: 'Official trustee sale notice.',
      official_event_status: 'Sale scheduled by official notice.',
      source_date: '2026-09-09',
      last_checked_at: '2026-09-10T12:00:00.000Z',
      official_source_url: 'https://county.example.gov/notices/truth.pdf',
      money_facts: [{
        amount_type: 'minimum_bid', exact_amount: '$152,743', operator_label: 'Minimum bid',
        plain_english_meaning: 'Auction starting amount; not confirmed total debt, payoff, ARV, or offer price.',
        evidence_text: '157 2317-018-044 $152,743 539'
      }]
    },
    research_links: [
      { label: 'Zillow subject search', url: 'https://www.zillow.com/homes/100-Truth-St_rb/' },
      { label: 'Redfin subject search', url: 'https://www.redfin.com/search?q=100%20Truth%20St' },
      { label: 'Google Maps', url: 'https://www.google.com/maps/search/?api=1&query=100%20Truth%20St' },
      { label: 'County appraisal or assessor search', url: 'https://www.dallascad.org/' }
    ],
    ARV_lock_state: 'ARV_LOCKED_NO_VERIFIED_COMPS',
    MAO_lock_state: 'MAO_LOCKED_NO_ARV',
    verified_sold_comp_count: 0,
    free_contact_routes: [],
    blocked_sources: [],
    missing_fields: []
  });
  ['Why this lead exists', 'Official event/status', 'Minimum bid', '$152,743', 'Auction starting amount; not confirmed total debt, payoff, ARV, or offer price.', 'Source date', 'Last checked', 'Freshness', 'Open official source', 'Sale location:', '101 W Main St, Waxahachie, TX 75165', '(not the subject property)', 'Zillow subject search', 'Redfin subject search', 'Value status', 'ARV lock reason'].forEach((text) => {
    assert.ok(distressCardHtml.includes(text), `Cycle 25 row card must render ${text}`);
  });
  assert.ok(distressCardHtml.indexOf('Why this lead exists') < distressCardHtml.indexOf('Official event/status'));
  assert.ok(distressCardHtml.indexOf('Official event/status') < distressCardHtml.indexOf('Verified money facts'));
  assert.ok(distressCardHtml.indexOf('Verified money facts') < distressCardHtml.indexOf('Source date'));
  assert.ok(!distressCardHtml.includes('Amount / Judgment / Bid'));
  assert.ok(!indexHtml.includes('Amount / Judgment / Bid'), 'no dashboard path may retain the combined money label');
  const contactRow = {
    queue_key: 'synthetic-contact-row',
    normalized_address: '100 Contact Test St, Dallas, TX 75201',
    row_state: 'CALL_READY',
    source_last_checked_at: '2026-09-08T12:00:00.000Z',
    free_contact_routes: [
      {
        route_kind: 'phone', value: '(214) 555-0100', contact_name: 'JANE OWNER', role: 'owner',
        seller_contact_eligibility: 'SELLER_CONTACT_ELIGIBLE', seller_contact_eligibility_reason: 'Official owner route.',
        source_url: 'https://county.example.gov/owner/1', evidence_text: 'Owner of record phone appears on the official record.', last_checked_at: '2026-09-08T11:00:00.000Z'
      },
      {
        route_kind: 'phone', value: '(214) 555-0200', entity_name: 'TRUSTEE LAW PLLC', role: 'trustee',
        seller_contact_eligibility: 'RESEARCH_ONLY', seller_contact_eligibility_reason: 'Trustee is not the seller.',
        source_url: 'https://county.example.gov/notice/1', evidence_text: 'Substitute trustee sale information line.', last_checked_at: '2026-09-08T10:00:00.000Z'
      },
      {
        route_kind: 'phone', value: '(214) 555-0300', contact_name: 'OLD NUMBER', role: 'owner',
        seller_contact_eligibility: 'SELLER_CONTACT_ELIGIBLE',
        source_url: 'https://county.example.gov/owner/old', evidence_text: 'Old owner number.'
      }
    ],
    contact_workflow_invalidated_routes: [{ value: '(214) 555-0300', reason: 'wrong_number' }]
  };
  const contactBefore = JSON.stringify(contactRow);
  const contactHtml = uiContext.window.__wosPublicDealsTestHooks.contactRoutesHtml(contactRow);
  assert.ok(contactHtml.includes('JANE OWNER') && contactHtml.includes('Role: <b>owner</b>'));
  assert.ok(contactHtml.includes('TRUSTEE LAW PLLC') && contactHtml.includes('Role: <b>trustee</b>'));
  assert.ok(contactHtml.includes('https://county.example.gov/owner/1') && contactHtml.includes('Owner of record phone appears on the official record.'));
  assert.ok(contactHtml.includes('Research contacts - not the seller'));
  assert.ok(contactHtml.includes('tel:(214) 555-0100') && contactHtml.includes('Copy number'));
  assert.ok(!contactHtml.includes('tel:(214) 555-0200'), 'research-only trustee number must have no click-to-call control');
  assert.ok(!contactHtml.includes('(214) 555-0300'), 'invalidated route must disappear from valid controls entirely');
  assert.strictEqual(JSON.stringify(contactRow), contactBefore, 'rendering contact controls must not record an outcome or mutate a row');
  const researchOnlyHtml = uiContext.window.__wosPublicDealsTestHooks.contactRoutesHtml({
    free_contact_routes: [contactRow.free_contact_routes[1]]
  });
  assert.ok(!researchOnlyHtml.includes('tel:'), 'no tel control may render without a seller-eligible phone');
  assert.ok(!researchOnlyHtml.includes('Copy number'), 'no copy control may render without a seller-eligible phone');
  const contactPanelData = {
    lead_operations_queue: {
      total_rows: 1,
      counts: { CALL_READY: 1 },
      segments: [{ key: 'CALL_READY', count: 1, row_keys: ['synthetic-contact-row'] }]
    }
  };
  const contactPanelFirst = uiContext.window.__wosPublicDealsTestHooks.panelsForPage('findme_scout', contactPanelData, [contactRow], '');
  const contactPanelSecond = uiContext.window.__wosPublicDealsTestHooks.panelsForPage('findme_scout', contactPanelData, [contactRow], '');
  assert.strictEqual(contactPanelSecond, contactPanelFirst, 'role, evidence, source, and invalidation must survive a deterministic re-render');
  assert.ok(contactPanelFirst.includes('JANE OWNER') && contactPanelFirst.includes('TRUSTEE LAW PLLC'));
  assert.ok(!contactPanelFirst.includes('(214) 555-0300'));
  const orderedRows = uiContext.window.__wosPublicDealsTestHooks.sortTopDealsRows([
    { headline: 'dateless', quality_bucket: 'INSPECT_NOW', row_state: 'NEEDS_CONTACT_SEARCH', sale_date_iso: '' },
    { headline: 'passed', quality_bucket: 'INSPECT_NOW', row_state: 'NEEDS_CONTACT_SEARCH', sale_date_iso: yesterday },
    { headline: 'upcoming', quality_bucket: 'INSPECT_NOW', row_state: 'NEEDS_CONTACT_SEARCH', sale_date_iso: inThreeDays },
    { headline: 'call-ready', quality_bucket: 'INSPECT_NOW', row_state: 'CALL_READY', sale_date_iso: '' }
  ]);
  assert.deepStrictEqual(orderedRows.map((row) => row.headline), ['call-ready', 'upcoming', 'dateless', 'passed']);
  const cleanUrgentRows = uiContext.window.__wosPublicDealsTestHooks.topUrgentAddresses([
    {
      partial_address: '02971 424 Cookston Ln, Royse City, TX 75189',
      quality_bucket: 'NEEDS_ZIP_REVIEW',
      row_state: 'LOCKED',
      risk_flags: ['ADDRESS_PREFIX_SUSPECTED_VERIFY_DOCUMENT']
    },
    {
      normalized_address: '100 Call Ready St, Dallas, TX 75201',
      quality_bucket: 'INSPECT_NOW',
      row_state: 'CALL_READY',
      risk_flags: []
    },
    {
      normalized_address: '200 Auction St, Dallas, TX 75202',
      quality_bucket: 'INSPECT_NOW',
      row_state: 'NEEDS_CONTACT_SEARCH',
      sale_date_iso: inThreeDays,
      risk_flags: []
    },
    {
      partial_address: '300 Review St, Dallas, TX',
      quality_bucket: 'NEEDS_ZIP_REVIEW',
      row_state: 'NEEDS_CONTACT_SEARCH',
      risk_flags: []
    }
  ]);
  assert.deepStrictEqual(
    cleanUrgentRows.map((row) => row.normalized_address || row.partial_address),
    ['100 Call Ready St, Dallas, TX 75201', '200 Auction St, Dallas, TX 75202', '300 Review St, Dallas, TX']
  );
  assert.ok(!cleanUrgentRows.some((row) => /02971 424 Cookston/.test(row.partial_address || '')), 'quarantined prefix row must never appear in Dashboard top urgent');
  assert.strictEqual(uiContext.window.__wosPublicDealsTestHooks.urgentContextLabel(cleanUrgentRows[0]), 'CALL_READY');
  assert.strictEqual(uiContext.window.__wosPublicDealsTestHooks.urgentContextLabel(cleanUrgentRows[1]), 'Sale in 3 days');
  assert.strictEqual(uiContext.window.__wosPublicDealsTestHooks.urgentContextLabel(cleanUrgentRows[2]), 'NEEDS_ZIP_REVIEW');

  const disagreementRow = {
    queue_key: 'dallas|canonical-readiness|1',
    headline: 'Canonical readiness fixture',
    normalized_address: '400 Canonical St, Dallas, TX 75201',
    quality_bucket: 'INSPECT_NOW',
    contact_status: 'CALL_READY',
    row_state: 'NEEDS_CONTACT_SEARCH',
    risk_flags: []
  };
  const disagreementData = {
    counts: { call_ready: 1, inspect_now: 0, needs_zip_review: 0 },
    lead_operations_queue: {
      total_rows: 1,
      counts: { CALL_READY: 0, NEEDS_CONTACT_SEARCH: 1 },
      segments: [{ key: 'NEEDS_CONTACT_SEARCH', count: 1, row_keys: [disagreementRow.queue_key] }]
    }
  };
  const canonicalDashboard = uiContext.window.__wosPublicDealsTestHooks.panelsForPage('dashboard', disagreementData, [disagreementRow], '');
  const canonicalQueue = uiContext.window.__wosPublicDealsTestHooks.panelsForPage('findme_scout', disagreementData, [disagreementRow], '');
  assert.ok(canonicalDashboard.includes('CALL_READY: 0'), 'Deal Desk chip must count canonical row_state, not legacy contact_status');
  assert.strictEqual(uiContext.window.__wosPublicDealsTestHooks.urgentContextLabel(disagreementRow), 'INSPECT_NOW', 'row label must ignore a conflicting legacy contact_status');
  assert.ok(canonicalQueue.includes('CALL READY: 0') && canonicalQueue.includes('Needs Contact Search (1)'), 'Lead Operations Queue must agree with the canonical Deal Desk count');

  const quarantinedRows = Array.from({ length: 220 }, (_, index) => ({
    queue_key: `dallas|quarantined|${index}`,
    headline: `Quarantined fixture ${index}`,
    normalized_address: `${index + 1} Cap Test St, Dallas, TX 75201`,
    city: 'Dallas',
    county: 'Dallas',
    state: 'TX',
    source_document_url: `https://county.example.gov/notices/${index}.pdf`,
    source_proof_text: 'Official notice without a published date or amount.',
    quality_bucket: 'INSPECT_NOW',
    row_state: 'LOCKED',
    lifecycle_status: { status: 'DATE_UNKNOWN_REVERIFY', quarantined: true },
    preview_only: true,
    not_a_saved_lead: true
  }));
  const quarantinedCounts = queueService.queueCounts(quarantinedRows);
  const quarantinedLifecycle = queueService.lifecycleAggregate(quarantinedRows, '2026-09-10T12:00:00.000Z');
  assert.strictEqual(quarantinedCounts.actionable_now, 0, 'quarantined rows can never count as actionable');
  assert.strictEqual(quarantinedCounts.inspect_now, 0, 'quarantined INSPECT_NOW rows must be excluded from actionable bucket counts');
  assert.strictEqual(quarantinedCounts.raw_quality_bucket_totals.inspect_now, 220, 'raw quality-bucket totals remain available under an explicit key');
  assert.strictEqual(quarantinedLifecycle.population_total, 220);
  assert.strictEqual(Object.values(quarantinedLifecycle.counts).reduce((sum, count) => sum + count, 0), quarantinedCounts.total_rows);

  const cappedFixtureData = {
    counts: quarantinedCounts,
    lifecycle_aggregate: quarantinedLifecycle,
    lead_operations_queue: {
      total_rows: 220,
      counts: { BLOCKED: 220 },
      segments: [{ key: 'BLOCKED', count: 220, row_keys: quarantinedRows.map((row) => row.queue_key) }]
    }
  };
  const cappedDashboard = uiContext.window.__wosPublicDealsTestHooks.panelsForPage('dashboard', cappedFixtureData, quarantinedRows.slice(0, 100), '');
  const cappedMetrics = uiContext.window.__wosPublicDealsTestHooks.dealDeskMetrics(cappedFixtureData);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(cappedMetrics)), {
    call_ready: 0, outreach_ready: 0, mail_ready: 0, actionable_now: 0, actionable_today: 0
  });
  assert.ok(cappedDashboard.includes('Actionable now: 0'));
  assert.ok(cappedDashboard.includes('Full-market freshness (220 rows)'));
  assert.ok(!cappedDashboard.includes('Actionable now: 100'), 'the 100-row response cap must never become a displayed count');

  fs.writeFileSync(process.env.DEAL_BOARD_SNAPSHOTS_PATH, JSON.stringify({
    version: 1,
    store_kind: 'deal_board_snapshots_not_saved_leads',
    markets: {
      'dallas|dallas|tx': { market: { city: 'Dallas', county: 'Dallas', state: 'TX' }, rows: quarantinedRows, batches: [] }
    }
  }, null, 2));
  const cappedSnapshot = queueService.latestDealBoardSnapshot({ market: { city: 'Dallas', county: 'Dallas', state: 'TX' } });
  assert.strictEqual(cappedSnapshot.rows.length, 100, 'row bodies remain capped');
  assert.strictEqual(cappedSnapshot.counts.total_rows, 220, 'full-market counts are computed before slicing');
  assert.strictEqual(cappedSnapshot.lifecycle_aggregate.population_total, 220, 'lifecycle aggregate is computed before slicing');
  assert.strictEqual(Object.values(cappedSnapshot.lifecycle_aggregate.counts).reduce((sum, count) => sum + count, 0), cappedSnapshot.counts.total_rows);

  const reviewMarket = { city: 'Dallas', county: 'Dallas', state: 'TX' };
  fs.writeFileSync(process.env.DEAL_BOARD_SNAPSHOTS_PATH, JSON.stringify({
    version: 1,
    store_kind: 'deal_board_snapshots_not_saved_leads',
    updated_at: '2026-08-18T00:00:00.000Z',
    markets: {
      'dallas|dallas|tx': {
        market: reviewMarket,
        rows: [{
          queue_key: 'review|terminal|1',
          headline: 'Sensitive review row',
          normalized_address: '123 Review St, Dallas, TX 75201',
          partial_address: '',
          city: 'Dallas',
          county: 'Dallas',
          state: 'TX',
          owner_record: { owner_name: 'ALICE OWNER', taxpayer_name: 'ALICE TAXPAYER', mailing_address: '123 MAILING LN' },
          mailing_route: { value: '123 MAILING LN' },
          free_contact_routes: [{ route_kind: 'phone', value: '(214) 555-1212' }],
          source_document_url: 'https://example.test/doc.pdf',
          source_document_urls: ['https://example.test/doc.pdf'],
          document_reextraction_status: 'needs_zip_review_recovered',
          document_reextraction_reason: 'human_verify_reextracted_document_text',
          document_reextraction_at: '2026-08-18T00:00:00.000Z',
          document_reextraction_source_url: 'https://example.test/doc.pdf',
          document_reextraction_evidence_text: 'Document re-extraction recovered evidence from a stored official source document.',
          enrichment_ledger: {
            attempts: [{
              lane: 'document_reextraction',
              attempted_at: '2026-08-18T00:00:00.000Z',
              outcome: 'FAILED',
              reason_code: 'pdf_text_parse_failed',
              reason_text: 'PDF text parse failed: test',
              source_url: 'https://example.test/doc.pdf',
              cost_usd: 0,
              next_eligible_at: 'PERMANENT_UNTIL_DOCUMENT_REVIEW'
            }],
            dropped_count: 0
          },
          risk_flags: ['DOCUMENT_REEXTRACTED_FROM_STORED_SOURCE'],
          preview_only: true,
          not_a_saved_lead: true
        }],
        batches: []
      }
    }
  }, null, 2));
  const reviewSnapshot = queueService.latestDealBoardSnapshot({ market: reviewMarket });
  assert.strictEqual(reviewSnapshot.document_reextraction_terminal_review.total_count, 1, 'terminal review queue must surface one row');
  const reviewPayload = JSON.stringify(reviewSnapshot.document_reextraction_terminal_review);
  assert.ok(!reviewPayload.includes('123 Review St, Dallas, TX 75201'));
  assert.ok(!reviewPayload.includes('ALICE OWNER'));
  assert.ok(!reviewPayload.includes('ALICE TAXPAYER'));
  assert.ok(!reviewPayload.includes('123 MAILING LN'));
  assert.ok(!reviewPayload.includes('214) 555-1212'));
  const clearedSnapshot = queueService.recordDocumentReviewClear({
    market: reviewMarket,
    queue_key: 'review|terminal|1',
    document_url: 'https://example.test/doc.pdf'
  }, {
    now_impl: () => '2026-08-18T01:00:00.000Z',
    operator_id: 'admin'
  });
  assert.strictEqual(clearedSnapshot.document_review_clear.queue_key, 'review|terminal|1');
  assert.strictEqual(clearedSnapshot.document_review_clear.document_url, 'https://example.test/doc.pdf');
  const clearedReviewSnapshot = queueService.latestDealBoardSnapshot({ market: reviewMarket });
  assert.strictEqual(clearedReviewSnapshot.document_reextraction_terminal_review.total_count, 0, 'clearing the terminal review should remove it from the review queue');
  const clearedRow = (clearedReviewSnapshot.rows || []).find((row) => row.queue_key === 'review|terminal|1');
  assert.ok(clearedRow, 'cleared row must still be present in the stored snapshot');
  const clearedAttempts = (clearedRow.enrichment_ledger && clearedRow.enrichment_ledger.attempts) || [];
  assert.strictEqual(clearedAttempts[clearedAttempts.length - 1].outcome, 'OPERATOR_RESET');
  assert.strictEqual(clearedAttempts[clearedAttempts.length - 1].reason_code, 'DOCUMENT_REVIEW_CLEARED');

  // 7) The section must survive the app's content.innerHTML rewrites.
  assert.ok(uiSource.includes('MutationObserver'), 'section must re-mount when the app wipes #content');
  assert.ok(uiSource.includes('keepMounted'), 'section must keep itself mounted');
  assert.ok(/lastData/.test(uiSource), 'section must re-render from the cached snapshot after a wipe');
  assert.ok(uiSource.includes('fetch(latestUrl()'), 'addon must fetch the selected market only when the cache is empty');
  assert.ok(uiSource.includes("Today\\'s Deal Desk") && uiSource.includes('Dashboard summary for what is urgent now.'), 'dashboard summary card must be present');

  function queueServiceRoute(suffix) {
    return '/api/dashboard/free-public-deal-board' + suffix;
  }

  // The re-extraction pass still reached for the Bexar source document; the refusal kept
  // the proof-only row untouched instead of letting the live county list decide the result.
  assert.ok(liveNetwork.hosts().includes('www.bexar.org'), 're-extraction must still attempt the source document');
  console.log('dashboard public deal queue tests passed');
})().catch((error) => {
  global.Date = ActualDate;
  console.error(error);
  process.exit(1);
});
