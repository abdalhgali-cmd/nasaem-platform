// What the agency can set a price for. Each service module adds its own codes
// (definePriceCodes). A code without a price row means «السعر بعد المراجعة» and
// its payment stays closed, except where the owner gave the amount in writing
// (`fallback`): that one applies until finance sets another.
//   variants: { KEY: label } when the same code has several prices
//   byAge:    the price depends on the traveler's age
//   terms:    zod schema of extra conditions kept with the price; termFields
//             [{ key, label }] are the numbers the price screen asks for
const codes = new Map();

export function definePriceCodes(entries) {
  for (const [code, entry] of Object.entries(entries)) codes.set(code, Object.freeze({ unit: "PER_TRAVELER", variants: null, byAge: false, terms: null, ...entry }));
}
export const priceCode = (code) => codes.get(code) || null;
export const priceCodes = () => [...codes.entries()].map(([code, { terms, ...entry }]) => ({ code, hasTerms: Boolean(terms), ...entry }));
