// All comparisons use minor units. The incoming evidence never posts a sale.
export function requireIntake(ok, message, statusCode = 409) {
  if (!ok) throw Object.assign(new Error(message), { statusCode });
}
export function digits(value) {
  return String(value ?? "").replace(/[٠-٩۰-۹]/g, d => String(d.charCodeAt(0) & 15));
}
export function minor(value) {
  const n = digits(value).trim().replace("٫", ".");
  requireIntake(/^\d{1,12}(?:\.\d{1,2})?$/.test(n), "أدخل مبلغاً صحيحاً بمنزلتين عشريتين كحد أقصى", 400);
  const [whole, fraction = ""] = n.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  requireIntake(cents > 0, "المبلغ يجب أن يكون أكبر من صفر", 400);
  return cents;
}
export function financialDay(day, today) {
  const time = Date.parse(day + "T00:00:00Z");
  requireIntake(Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === day && day <= today,
    "راجع تاريخ استلام المبلغ", 400);
  return day;
}
export function checkAllocation(payload, numbers, receipts) {
  requireIntake(numbers.length > 0 && numbers.length <= 50 && new Set(numbers).size === numbers.length,
    "أدخل من سند واحد إلى ٥٠ سنداً مختلفاً", 400);
  requireIntake(receipts.length === numbers.length && receipts.every(r => numbers.includes(r.receiptNo)) &&
    new Set(receipts.map(r => r.receiptNo)).size === numbers.length, "راجع أرقام سندات القبض المعتمدة");
  let sum = 0;
  for (const row of receipts) {
    const paid = row.payment ? row.payment.kind === "PAYMENT" && row.payment.status === "PAID" &&
      (!row.payment.reviewStatus || row.payment.reviewStatus === "CONFIRMED") : row.contactRequest?.paymentStatus === "CONFIRMED";
    requireIntake(paid, "لا يمكن ربط سند غير مؤكد");
    requireIntake((row.settlementCurrency ?? row.currency) === payload.currency &&
      (row.settlementCurrency == null) === (row.settlementAmount == null), "عملة التحصيل أو بيانات التسوية لا تطابق الإشعار");
    sum += minor(row.settlementAmount ?? row.amount);
  }
  requireIntake(sum === minor(payload.amount), "إجمالي السندات لا يساوي المبلغ المستلم");
}
