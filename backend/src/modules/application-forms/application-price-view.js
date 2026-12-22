import { convert } from "../../utils/money.js";
import { getCurrencyRates } from "../flights/flights.service.js";

/** A rule price with its SDG equivalent (null without a rate), for the forms. */
export async function withSdg(price) {
  if (!price) return null;
  const amountSdg = convert(price.total, price.currency, "SDG", await getCurrencyRates());
  return { currency: price.currency, lines: price.lines, total: price.total, amountSdg: amountSdg ? String(amountSdg) : null };
}
