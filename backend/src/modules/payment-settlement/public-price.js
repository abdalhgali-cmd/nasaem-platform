// An invoice or offer as a customer may see it: without the staff note on how
// the price was worked out. Prices issued before that note had its own column
// carry it as the first line of the description, so that line is removed too.
const INTERNAL_LINE = /^التكلفة الأصلية:.*(\r?\n|$)/;

export function publicPrice(price) {
  if (!price) return price;
  const { internalNote, createdByUserId, ...visible } = price;
  return { ...visible, ...(typeof price.description === "string" ? { description: price.description.replace(INTERNAL_LINE, "").trim() || null } : {}) };
}
