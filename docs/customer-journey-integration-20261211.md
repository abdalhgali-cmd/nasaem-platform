# Customer journey integration — 2026-12-11

This candidate combines the published code in PRs #210, #211 and #212. Their
customer navigation, three-step Umrah flow and current-price guard previously
lived on separate branches.

## Resulting behavior

- Umrah keeps its three steps and retains entered details and selected documents
  when the customer goes back to edit them.
- Final confirmation verifies the current price. Failed verification blocks
  submission and provides retry. Changed pricing or a changed displayed SDG
  equivalent requires another confirmation; a successful retry clears its old
  error message.
- During the final price check and submission, package editing and previous-step
  controls are disabled and back navigation is handled by the active form.
- Document correction notifications open the matching requirement and traveler.
  A failed read acknowledgement does not prevent opening the request.

## Verification

- Mobile unit tests: **175 passed**.
- Mobile JavaScript syntax: **62 files checked**.
- Web TypeScript and ESLint for the changed browser suites: passed.
- Targeted backend checks: **15 passed**, covering Umrah attention counts,
  document correction, visa counts, customer draft links and completion rules.
- Existing database migrations, including the two additions from #211, applied
  successfully to a disposable synthetic database.
- Regression tests cover zero request-creation calls before fresh consent,
  exactly one after consent, offline retry with retained documents, exchange-rate
  changes, notification navigation and disabled controls during confirmation.
- Browser assertions have not run locally because a working browser could not
  be installed. The resulting commit still requires the full GitHub CI run and
  Android build. Earlier branch results do not certify this combined candidate.

## Remaining acceptance

After integrated CI passes, verify the Android camera, selected files, back
navigation, inactivity lock and biometric resume, notification targets and file
downloads on a physical device. Release actions follow the project's existing
owner approval requirements. This work does not change live records or prices.
