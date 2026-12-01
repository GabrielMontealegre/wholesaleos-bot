# 569i Synthetic Copy Composer

Only synthetic records from the registered local assistant routes. No production
data, real import, provider, send or clipboard access. The test substitutes a
clipboard spy. Identity, recipient and composer text are masked before capture.

- `synthetic-copy-1366.png`: desktop, 1366 x 900.
- `synthetic-copy-400.png`: phone, 400 x 915.
- `synthetic-copy-412.png`: Android-oriented phone, 412 x 915.

All three images were inspected. The counter and confirmation wrap without
overlap; Copy and confirmation targets are at least 44px. Email has no control.

Coverage: empty/301/code-point 300, keyboard confirmation, clipboard rejection,
redraw reset, changed recipient/readiness/duplicate/refusal at Copy time,
current raw DNC/refusal/possible/unconfirmed/rejected/unverified/quarantined
state, imported DNC/refusal, lead-only binding and admin-only projection.
Copy has no network, storage or server write; legacy behavior remains unchanged.
