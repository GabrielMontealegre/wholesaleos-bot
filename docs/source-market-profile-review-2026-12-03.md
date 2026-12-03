# Requested Market Profile Review

Q2c connects the existing candidate source profiles to county-specific market choices.
It does not discover, verify, enable or run a source. The `city` is the owner's
requested metro bucket, never evidence of a property's city.

| Market | County | State | Existing Profiles | Operational Status |
| --- | --- | --- | ---: | --- |
| Atlanta | Fulton | GA | 2 | Not enabled |
| Atlanta | DeKalb | GA | 5 | Not enabled |
| Atlanta | Clayton | GA | 2 | Not enabled |
| Atlanta | Gwinnett | GA | 5 | Not enabled |
| Atlanta | Cobb | GA | 5 | Not enabled |
| Charlotte | Mecklenburg | NC | 5 | Not enabled |
| Charlotte | Gaston | NC | 2 | Not enabled |
| Charlotte | Union | NC | 2 | Not enabled |
| Charlotte | Cabarrus | NC | 2 | Not enabled |
| Indianapolis | Marion | IN | 5 | Not enabled |

## Evidence

- Requested geography: original D-070 handoff, `a8f4da1:docs/BACKLOG.md`, Q2.
- Source IDs, exact URLs, hosts, source kinds, historical sample dates, formats and
  access limitations: `docs/knowledge/county-source-specs-2026-11-09.json`, read
  through `modules/sources/distress-list-profiles.js`.
- Existing operational source status: `modules/sources/distress-list-operational-policy.js`.
  All 35 matching profiles have `enabled`, `runnable`, `auto_select` and
  `should_ingest` equal to false. Technical format compatibility is not activation.
- Deterministic local check: `catalogForMarket` and `reviewForMarket` on all ten
  contexts. No network, property-row reads, imports or source-page probes.
- Current HTTP status, final host, current schema, current inventory and live
  capture date: **not checked**. Historical source reviews remain historical;
  missing sample dates remain missing. Known login, CAPTCHA, TLS and refusal
  outcomes were not re-probed, and no challenge was bypassed.

## Boundaries

The picker reads the existing queue GET. Its new profile summary is recomputed
from canonical source metadata, not copied from a stored snapshot. It is marked
metadata-only, not lead evidence and not contact permission. Unknown or mismatched
markets/profiles fail closed. Existing stored rows and every ingestion, date,
property, contact, value and approval gate remain unchanged.

New market choices are read-only. Collection and auto-run controls cannot submit
from these choices, including programmatic events. Other market behavior remains.
No source URL, source access status, reader setting, operational policy, routing
default, provider or deployment configuration is changed.

Full Q2 still requires architect production acceptance after this slice's verified
release. This local metadata check is not private production QA or a live source
preview.
