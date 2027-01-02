# Merge register

Generated 2027-01-02 against integration candidate `integration/nasaem-unified-release-20270102`. Dispositions: **CONTAINED** = the PR head commit is an ancestor of the candidate (all its commits are in it); it is closed only after the candidate is merged into `main`, with a comment naming the merge. **OPEN-UNIQUE** = it has commits whose patch is not in the candidate (`git cherry`); not closed until someone proves the change is preserved or obsolete. No branch is deleted.

| PR | Branch | Disposition | Evidence / replacement |
|---|---|---|---|
| #53 | `fix/egypt-clearance-passport-requirement` | OPEN-UNIQUE | 12 commit(s) not in the candidate |
| #54 | `feature/egypt-clearance-provider-workflow` | OPEN-UNIQUE | 5 commit(s) not in the candidate |
| #55 | `fix/persistent-upload-storage` | OPEN-UNIQUE | 13 commit(s) not in the candidate |
| #57 | `fix/esm-prisma-node22-compat` | OPEN-UNIQUE | 1 commit(s) not in the candidate |
| #58 | `fix/egypt-passport-upload` | OPEN-UNIQUE | 4 commit(s) not in the candidate |
| #60 | `ux/service-first-homepage-2026-09-08` | OPEN-UNIQUE | 13 commit(s) not in the candidate |
| #66 | `claude/project-status-7g6tsy` | OPEN-UNIQUE | 3 commit(s) not in the candidate |
| #67 | `feature/mobile-app-v2` | OPEN-UNIQUE | 56 commit(s) not in the candidate |
| #68 | `feature/nasaem-mobile-app` | OPEN-UNIQUE | 127 commit(s) not in the candidate |
| #70 | `claude/nasaem-final-impl-1` | OPEN-UNIQUE | 136 commit(s) not in the candidate |
| #71 | `feat/nasaem-customer-platform-completion` | CONTAINED | head `487ffb65` is an ancestor of the candidate |
| #72 | `codex/nasaem-unified` | CONTAINED | head `92f7f296` is an ancestor of the candidate |
| #73 | `codex/nasaem-mobile-v2` | OPEN-UNIQUE | 37 commit(s) not in the candidate |
| #78 | `feat/mobile-premium-onboarding-ux` | OPEN-UNIQUE | 6 commit(s) not in the candidate |
| #79 | `feat/mobile-guest-first-experience` | OPEN-UNIQUE | 11 commit(s) not in the candidate |
| #80 | `fix/backend-serve-staff-admin` | OPEN-UNIQUE | 12 commit(s) not in the candidate |
| #81 | `fix/admin-order-click` | OPEN-UNIQUE | 13 commit(s) not in the candidate |
| #82 | `ccr-1bb2ad1a-sa8ylm-p1-security` | OPEN-UNIQUE | 18 commit(s) not in the candidate |
| #83 | `ccr-1bb2ad1a-sa8ylm-p2-finance` | OPEN-UNIQUE | 19 commit(s) not in the candidate |
| #84 | `ccr-1bb2ad1a-sa8ylm-p3-workflows` | OPEN-UNIQUE | 22 commit(s) not in the candidate |
| #85 | `ccr-1bb2ad1a-sa8ylm-p4-reliability` | OPEN-UNIQUE | 26 commit(s) not in the candidate |
| #86 | `ccr-1bb2ad1a-sa8ylm-p5-consolidation` | OPEN-UNIQUE | 30 commit(s) not in the candidate |
| #88 | `audit/pr87-price-currency-confirmation-20261011` | OPEN-UNIQUE | 52 commit(s) not in the candidate |
| #89 | `audit/pr87-payment-review-boolean-20261011` | OPEN-UNIQUE | 49 commit(s) not in the candidate |
| #90 | `chore/claude-release-handoff-20261011` | OPEN-UNIQUE | 49 commit(s) not in the candidate |
| #111 | `codex/issue-98-homepage-ux` | OPEN-UNIQUE | 105 commit(s) not in the candidate |
| #112 | `claude/umrah-packages-99` | OPEN-UNIQUE | 105 commit(s) not in the candidate |
| #113 | `claude/egypt-approval-100` | OPEN-UNIQUE | 105 commit(s) not in the candidate |
| #114 | `codex/issue-104-flight-search` | OPEN-UNIQUE | 104 commit(s) not in the candidate |
| #115 | `claude/premium-home-ui` | OPEN-UNIQUE | 106 commit(s) not in the candidate |
| #116 | `claude/payment-recovery-101` | OPEN-UNIQUE | 105 commit(s) not in the candidate |
| #117 | `claude/admin-cases-102` | OPEN-UNIQUE | 104 commit(s) not in the candidate |
| #118 | `claude/passport-mrz-103` | OPEN-UNIQUE | 106 commit(s) not in the candidate |
| #119 | `test/combined-pr-20261017` | OPEN-UNIQUE | 106 commit(s) not in the candidate |
| #120 | `claude/integration-111-118` | OPEN-UNIQUE | 118 commit(s) not in the candidate |
| #121 | `claude/release-gate-97-110` | OPEN-UNIQUE | 120 commit(s) not in the candidate |
| #122 | `claude/flight-providers-109` | OPEN-UNIQUE | 121 commit(s) not in the candidate |
| #126 | `chore/claude-codex-bridge-20261018` | OPEN-UNIQUE | 6 commit(s) not in the candidate |
| #127 | `feat/mobile-home-concept-c-20261019` | CONTAINED | head `d70e3a09` is an ancestor of the candidate |
| #128 | `feat/egypt-approval-workflow-20261019` | OPEN-UNIQUE | 146 commit(s) not in the candidate |
| #129 | `feat/egypt-admin-pricing-20261019` | OPEN-UNIQUE | 153 commit(s) not in the candidate |
| #130 | `fix/egypt-activation-20261020` | OPEN-UNIQUE | 157 commit(s) not in the candidate |
| #131 | `fix/egypt-payment-tracking-steps-20261020` | OPEN-UNIQUE | 163 commit(s) not in the candidate |
| #133 | `feat/egypt-payment-receipt-20261020` | OPEN-UNIQUE | 170 commit(s) not in the candidate |
| #134 | `feat/egypt-phase3-20261020` | OPEN-UNIQUE | 181 commit(s) not in the candidate |
| #135 | `codex/simplify-customer-experience-20261023` | OPEN-UNIQUE | 182 commit(s) not in the candidate |
| #136 | `fix/phase01-p0-flight-booking-20261024` | OPEN-UNIQUE | 183 commit(s) not in the candidate |
| #137 | `fix/phase01-p1-20261024` | CONTAINED | head `392e10b3` is an ancestor of the candidate |
| #138 | `feat/phase01-track-a-20261024` | CONTAINED | head `9f379379` is an ancestor of the candidate |
| #139 | `fix/egypt-intake-staging-20261024` | CONTAINED | head `bd7e3b95` is an ancestor of the candidate |
| #146 | `fix/mobile-real-my-requests` | CONTAINED | head `6d2be3be` is an ancestor of the candidate |
| #152 | `feat/intake-scope-umrah-egypt-20261101` | CONTAINED | head `bee851ff` is an ancestor of the candidate |
| #153 | `feat/mobile-home-concept-c-20261019` | CONTAINED | head `d70e3a09` is an ancestor of the candidate |
| #154 | `integration/nasaem-unified-audit-20261102` | CONTAINED | head `d37b1be7` is an ancestor of the candidate |
| #156 | `chore/production-readonly-health-20261102` | OPEN-UNIQUE | 1 commit(s) not in the candidate |
| #158 | `fix/health-no-raw-env-20261102` | OPEN-UNIQUE | 1 commit(s) not in the candidate |
| #160 | `feat/umrah-journey-20261102` | OPEN-UNIQUE | 1 commit(s) not in the candidate |
| #161 | `fix/android-camera-capture-20261104` | OPEN-UNIQUE | 0 commit(s) not in the candidate |
| #162 | `integration/release-candidate-20261104` | OPEN-UNIQUE | 1 commit(s) not in the candidate |
| #163 | `fix/web-catalog-timeout-20261104` | OPEN-UNIQUE | 1 commit(s) not in the candidate |
| #164 | `docs/railway-website-and-android-device-20261104` | OPEN-UNIQUE | 1 commit(s) not in the candidate |
| #169 | `fix/umrah-ticket-booking-service-and-confirmation-20261107` | CONTAINED | head `d5d940af` is an ancestor of the candidate |
| #170 | `claude/charming-feynman-ql895e` | OPEN-UNIQUE | 3 commit(s) not in the candidate |
| #172 | `fix/umrah-p0-draft-privacy-20261108` | CONTAINED | head `08e965b7` is an ancestor of the candidate |
| #173 | `fix/umrah-t02-package-snapshot-20261108` | CONTAINED | head `fc23651c` is an ancestor of the candidate |
| #174 | `fix/umrah-t04-draft-concurrency-20261108` | CONTAINED | head `a693fb3a` is an ancestor of the candidate |
| #175 | `fix/umrah-token-header-20261108` | CONTAINED | head `a4911d29` is an ancestor of the candidate |
| #176 | `fix/umrah-t06-submission-key-20261108` | CONTAINED | head `97578c30` is an ancestor of the candidate |
| #177 | `fix/umrah-u05-document-capacity-lock-20261108` | CONTAINED | head `8c2a7c9f` is an ancestor of the candidate |
| #178 | `feat/umrah-t08-ticket-traveler-link-20261108` | CONTAINED | head `9075446e` is an ancestor of the candidate |
| #179 | `feat/umrah-t05-ownership-triggers-20261108` | CONTAINED | head `cd790337` is an ancestor of the candidate |
| #180 | `feat/umrah-t11-queue-20261108` | CONTAINED | head `59733636` is an ancestor of the candidate |
| #181 | `feat/umrah-t09-orphans-20261108` | CONTAINED | head `879fee37` is an ancestor of the candidate |
| #182 | `feat/umrah-t12-guarantor-identity-20261108` | CONTAINED | head `42a619ad` is an ancestor of the candidate |
| #183 | `feat/umrah-t14-perf-baseline-20261108` | CONTAINED | head `d2584aad` is an ancestor of the candidate |
| #184 | `feat/umrah-t15-ocr-review-20261108` | CONTAINED | head `12e3fea6` is an ancestor of the candidate |
| #185 | `feat/umrah-t16-report-20261108` | CONTAINED | head `c8f97f41` is an ancestor of the candidate |
| #186 | `integration/umrah-audit-with-owner-tickets-20261108` | CONTAINED | head `99c7b2b3` is an ancestor of the candidate |
| #187 | `feat/umrah-t07-visa-state-20261109` | CONTAINED | head `18ebf75f` is an ancestor of the candidate |
| #188 | `feat/umrah-t10-assignment-20261109` | CONTAINED | head `189071bf` is an ancestor of the candidate |
| #189 | `feat/umrah-t11b-queue-index-20261109` | CONTAINED | head `16c26cd7` is an ancestor of the candidate |
| #192 | `fix/umrah-required-passports-20261110` | CONTAINED | head `cab5e4a9` is an ancestor of the candidate |
| #193 | `audit/egypt-journey-20261110` | CONTAINED | head `a0b4bc90` is an ancestor of the candidate |
| #194 | `fix/egypt-umrah-intake-ux-20261110` | CONTAINED | head `68f35885` is an ancestor of the candidate |
| #195 | `feat/all-services-readiness-20261110` | CONTAINED | head `999a563f` is an ancestor of the candidate |
| #196 | `chore/security-deps-20261111` | CONTAINED | head `739c8f50` is an ancestor of the candidate |
| #207 | `docs/launch-handoff-20261116` | OPEN-UNIQUE | 1 commit(s) not in the candidate |
| #213 | `feature/naseem-learning-handover-20261210` | OPEN-UNIQUE | 2 commit(s) not in the candidate |
| #215 | `feat/all-agency-services-20261211` | CONTAINED | head `b4345cd2` is an ancestor of the candidate |
| #216 | `feature/backend-services-integration-20261212` | CONTAINED | head `86ba0a1b` is an ancestor of the candidate |
| #217 | `fix/be-01-quote-checkout-20261212` | CONTAINED | head `01b70452` is an ancestor of the candidate |
| #219 | `feat/umrah-guarantors-20261213` | CONTAINED | head `c7da79f9` is an ancestor of the candidate |
| #220 | `feat/umrah-payment-safety-20261213` | CONTAINED | head `2d19b8f9` is an ancestor of the candidate |
| #221 | `feat/umrah-lifecycle-20261213` | CONTAINED | head `5e5b1b00` is an ancestor of the candidate |
| #222 | `feat/umrah-documents-visas-20261213` | CONTAINED | head `1f43fb92` is an ancestor of the candidate |
| #223 | `fix/customer-checkout-safety-20261214` | OPEN-UNIQUE | 1 commit(s) not in the candidate |
| #224 | `claude/project-thread-ucba6c` | OPEN-UNIQUE | 4 commit(s) not in the candidate |
| #225 | `feat/umrah-travel-details-20261213` | CONTAINED | head `726c8dc8` is an ancestor of the candidate |
| #226 | `claude/project-thread-un3y0h` | OPEN-UNIQUE | 4 commit(s) not in the candidate |
| #227 | `feat/umrah-departments-20261214` | CONTAINED | head `90cb5828` is an ancestor of the candidate |
| #228 | `feat/umrah-notifications-20261214` | CONTAINED | head `c2ae3353` is an ancestor of the candidate |
| #229 | `feat/umrah-screens-apk-20261214` | CONTAINED | head `6b5e3d7e` is an ancestor of the candidate |
| #230 | `fix/umrah-review-20261214` | CONTAINED | head `2307ce90` is an ancestor of the candidate |
| #231 | `fix/umrah-backend-package-inclusions-20261214` | CONTAINED | head `885d6d08` is an ancestor of the candidate |
| #233 | `feat/services-foundation-20261222` | CONTAINED | head `dcf77ebd` is an ancestor of the candidate |
| #234 | `feat/services-pricing-invoices-20261222` | CONTAINED | head `bd176064` is an ancestor of the candidate |
| #235 | `feat/umrah-group-schedules-20261222` | CONTAINED | head `436bb8dc` is an ancestor of the candidate |
| #236 | `feat/egypt-circulation-rules-20261222` | CONTAINED | head `2f8cfd25` is an ancestor of the candidate |
| #237 | `feat/country-visas-20261222` | CONTAINED | head `cc665dce` is an ancestor of the candidate |
| #238 | `feat/family-visit-20261222` | CONTAINED | head `5394ab4b` is an ancestor of the candidate |
| #239 | `feat/ferry-booking-20261222` | CONTAINED | head `3d249e89` is an ancestor of the candidate |
| #240 | `feat/flight-providers-20261222` | CONTAINED | head `e9446f70` is an ancestor of the candidate |
| #241 | `feat/service-operations-20261222` | CONTAINED | head `06ac9114` is an ancestor of the candidate |
| #242 | `feat/services-acceptance-20261222` | CONTAINED | head `65c94fd6` is an ancestor of the candidate |
| #243 | `ux/nasaem-premium-final` | CONTAINED | head `fbd71ed5` is an ancestor of the candidate |
| #244 | `ux/nasaem-admin-desk-20261231` | CONTAINED | head `2f6445de` is an ancestor of the candidate |
| #245 | `feat/naseem-travel-alerts-20270101` | CONTAINED | head `2afa39d7` is an ancestor of the candidate |
| #246 | `feat/umrah-guarantor-phone-permit-20270101` | CONTAINED | head `a904e25a` is an ancestor of the candidate |
| #247 | `ux/nasaem-customer-morning-20270102` | OPEN-UNIQUE | 1 commit(s) not in the candidate |
| #248 | `claude/project-thread-njanog` | OPEN-UNIQUE | 3 commit(s) not in the candidate |

## Notes on specific PRs

- **#248** (audit fixes): the fix commit is cherry-picked as `6e3e3fa` and the audit report as `0577581`; its remaining commit (the test-count update of the report) is folded into the candidate's report. Close after the candidate merges.
- **#247** (customer UX morning): EXCLUDED from the candidate. Its GitHub Actions Playwright run failed 10 tests on `e56ffe5` ([run 53259926177](https://github.com/abdalhgali-cmd/nasaem-platform/actions/runs/53259926177)), e.g. `home-service-entry` (service entry not in the first two screens), `umrah-payment-journey`, `service-journeys` Umrah, `ux-app` visual. Stays open; to be fixed and merged on its own.
- **#245** (travel alerts) and **#246** (Umrah guarantor phone/permit): merged into the candidate (merge `46d2a81`; #246 is the candidate's base).
- **#223** (checkout safety): the guard is present in `customer-portal.service.js` ("Ported from #223": FeatureFlag `FOR SHARE`, Service/VisaType `FOR SHARE`, QUOTE refusal) with a larger `customerOrderPricingMode.test.js`. Functionally superseded; its one commit differs in shape (`validateCatalog` callback). Can be closed as superseded by #233.
- **#224 / #226** (Umrah phases 8–11 on the old Claude stack): replaced by a different design in the candidate — #225 request-level Umrah travel plan (`/umrah/travel-plan`), #227 departments with auto-assignment (`staff-departments/auto-assign.js`), #228 recorded WhatsApp messages (`customer-messages/request-events.js`). Per-pilgrim `Traveler.trip*` columns of #224 do NOT exist in the candidate. Kept OPEN until the owner confirms the request-level plan is enough.
- **#213** (Naseem learning handover): 2 unique commits (legacy admin scope isolation, serialized knowledge edits, offline import preview). Not ported yet; OPEN, task REL-07.
- **#53–#136** (August–October stacks): hundreds of commits that `git cherry` cannot match (history was re-done on later branches). Not closed: proving each is obsolete needs a file-level review (task REL-08).
