// Exact money arithmetic (Decimal, never floats), two decimals, half up.
import prismaPackage from "@prisma/client";

const { Decimal } = prismaPackage.Prisma;

export const dec = (value) => new Decimal(value ?? 0);
export const money = (value) => dec(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
export const sameMoney = (a, b) => money(a).equals(money(b));
export const multiply = (amount, by) => money(dec(amount).times(dec(by)));
export const sum = (values) => money(values.reduce((total, value) => total.plus(dec(value)), dec(0)));

/** SDG per unit of `currency`, or null when the agency has set none. */
export function rateToSdg(currency, rates) {
  if (currency === "SDG") return dec(1);
  const rate = rates?.[currency];
  return rate && Number(rate) > 0 ? dec(rate) : null;
}

/** `amount` in another currency through the agency's rates; null without a rate. */
export function convert(amount, from, to, rates) {
  if (from === to) return money(amount);
  const a = rateToSdg(from, rates);
  const b = rateToSdg(to, rates);
  return a && b ? money(dec(amount).times(a).div(b)) : null;
}
