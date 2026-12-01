# 569j Reported People And Buyer Attribution

Six inspected masked synthetic screenshots from registered local signed routes:
`synthetic-people-{1366,400,412}.png` and `synthetic-buyer-{1366,400,412}.png`.
Desktop is1366x900; both phones are915px high. Names, owner/property headings,
recipient and sourced phone rows are masked before capture. No production data.

The people view shows explicitly reported roles with source file, row, captured
time and evidence. The buyer view shows source-bound reported attribution, not
commitment or verified price. On phones that source uses the full money row;
legacy snapshots keep their existing layout and add only missing-role/name labels.

UI tests cover source/evidence, unknown/no inferred role, old DTO, conflicting
names/roles, future source warnings and read-time recovery, future attribution,
escaping, forged fields and signed-admin withholding at all three widths.
All GETs are write-free, immutable, with zero external requests or page errors.
Email, Copy, readiness, money authority and all other existing controls unchanged.
