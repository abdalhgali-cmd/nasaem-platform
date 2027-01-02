// The registry of change kinds, free of imports: services register while the
// modules are still loading, in any order.
const kinds = new Map();

/**
 * definition: {
 *   label (text or function), applies(request), schema (zod, the customer's input),
 *   prepare({ request, input, tx, now }) → { requested, original, travelerIds?, manualReview?, feeAmount?, feeCurrency? } or { refusal },
 *   statusText?(change) → Arabic text shown instead of the generic one,
 *   onApprove?({ tx, request, change, userId, input }), onComplete?(…): the writes of that step (refuseWith to stop it),
 *   customer: may the customer ask for it (default true),
 * }
 */
export function registerChangeKind(kind, definition) {
  kinds.set(kind, Object.freeze({ customer: true, ...definition }));
}
export const changeKind = (kind) => kinds.get(kind) || null;
export const changeKinds = () => [...kinds.entries()];
