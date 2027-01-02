# Progress log

## 2027-01-02
- Recovery ref for main: branch `recovery/main-20270102-af5467c` (tag push refused by the git proxy).
- Candidate branch `integration/nasaem-unified-release-20270102` = `a904e25` (#246, CI fully green incl. Playwright and staging gate) + merge of #245 (`2afa39d`) + `6e3e3fa` (S-01/S-02/S-03) + `0577581` (audit doc) + `28bb8bd` (semver) + Egypt-variants test isolation.
- #247 excluded (10 Playwright failures on its own SHA).
- Local backend full suite on a fresh DB at `842218d`: **1757/1757** pass, 0 fail/cancelled/skipped.
- CI on #249 head `f025f20`: Backend, Frontend typecheck + build, backup drill, build-apk, Fares app and Fare bridge passed. Playwright ran 348 passed and **1 failed**: `service-program-family-visit.spec.ts` (run 53269423743). Cause: the spec picks "20 days from now" for the biometric appointment, which on 2027-01-02 is Friday 2027-01-22, a weekly holiday (`DATE_IS_HOLIDAY`, 400). The test depended on the weekday it ran on. Fix: pick the next working day (the product rule is unchanged). The candidate SHA changes, so CI must pass again on the new head.
- Candidate 2 `integration/nasaem-release-2-20270102` = candidate 1 + #250 (custody self-remittance) + #251 (duplicate guard) + #252 (handoff lifecycle) + #253 (outbox) + #254 (receipt confirmation) + #255 (passport custody) + #256 (Umrah first screen) + `feat/mandatory-claim-20270102` (claim in every service). Conflicts were additive only (schema models, route mounts, RBAC baseline): both sides kept.
- Local backend full suite on a fresh DB at `40c1d628` (before the e2e date fix merge): **1778/1778** pass. Web `tsc` and `eslint src`: clean. CI on the PR head is the gate.
