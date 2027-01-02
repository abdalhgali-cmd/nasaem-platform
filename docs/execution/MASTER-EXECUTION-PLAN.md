# Master execution plan — owner release order of 2027-01-02

Source: owner's "Authorized Master Engineering, Security, Integration and QA Release Execution Order" (project thread, 2027-01-02 09:48 Khartoum). Baseline: `docs/audits/NASAEM-FULL-AUDIT-2027-01-02.md`.

## Authorization boundaries (summary)
- Allowed: branches, PRs, tests, closing PRs proven superseded (never deleting branches), merging into `main` when every gate in §Gates passes, deploying to the isolated QA project `nasaem-qa-umrah`, publishing an internal QA APK (GitHub prerelease).
- Not allowed: production deployment or configuration, production data, real customers, payments or messages, billing, paid services.
- Production safety verified 2027-01-02 (read-only): both production services (`nasaem-platform`, `nasaem-website`) are pinned to a fixed `commitSha` in Railway; `main` has moved since (#214 merged 2026-12-11) without deploying; no GitHub workflow deploys to Railway. Merging into `main` therefore does not deploy production.

## Gates for a merge into main
Backend full suite on a fresh DB, frontend typecheck + build, Playwright E2E, mobile tests, migrations on a clean DB, backup/restore drill, staging release gate — all green on the exact candidate SHA in GitHub Actions; no open Critical/High finding in scope; rollback documented (recovery branch `recovery/main-20270102-af5467c`).

## Work order
| ID | Priority | Task | State |
|---|---|---|---|
| REL-01 | P0 | Integration candidate: #246 base + #245 + #248 fixes, semver, test isolation | see PROGRESS |
| REL-02 | P0 | Merge candidate into main after gates | see PROGRESS |
| REL-03 | P0 | QA deploy of main SHA + new QA APK | see PROGRESS |
| SEC-04 | P1 | Least-privilege staff reads (S-04) | see REMAINING-TASKS |
| SEC-05 | P1 | Outbox for legacy Order/Payment messages (S-05) | see REMAINING-TASKS |
| OPS-01 | P1 | Duplicate active request prevention | see REMAINING-TASKS |
| OPS-02 | P1 | Mandatory claim before sensitive actions | see REMAINING-TASKS |
| OPS-03 | P1 | Handoff reject, overdue after acceptance, escalation | see REMAINING-TASKS |
| OPS-04 | P1 | Customer-side delivery acknowledgment | see REMAINING-TASKS |
| OPS-05 | P1 | Physical passport custody | see REMAINING-TASKS |
| FIN-01 | P1 | Custody holder submits own remittance | see REMAINING-TASKS |
| SVC-01 | P2 | Hotels, tourism, transfers, drivers | see REMAINING-TASKS |
| UX-01 | P2 | Motion and design system across all services; #247 fixes | see REMAINING-TASKS |
| SEC-08 | P2 | Pagination of finance queues (S-08) | see REMAINING-TASKS |
