import prismaPackage from "@prisma/client";
import { computeSettlement } from "../payments/settlement.js";

const D = prismaPackage.Prisma.Decimal.clone({ precision: 40 });
export const money = value => new D(value ?? 0);
const fixed = value => money(value).toFixed(2);
const total = (rows, field) => rows.reduce((n, row) => n.plus(field(row)), money(0));
export function businessDay(now = new Date(Date.now())) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Khartoum" }).format(now);
}

export function activeEntries(entries) {
  const cancelled = new Set(entries.map(e => e.reverses).filter(Boolean));
  return entries.filter(e => !e.reverses && !cancelled.has(e.id));
}

export function register(entries, day, currency) {
  const rows = entries.filter(e => e.day === day && e.currency === currency);
  const opening = rows.find(e => e.kind === "OPEN");
  const closing = rows.find(e => e.kind === "CLOSE");
  const cash = rows.filter(e => e.channel === "CASH");
  const incoming = total(cash.filter(e => ["COLLECT","IN","RECEIPT"].includes(e.kind)), e => e.amount);
  const outgoing = total(cash.filter(e => ["PAY","EXPENSE","OUT","ADVANCE","WAGES","REFUND_OUT"].includes(e.kind)), e => e.amount);
  const expected = money(opening?.amount).plus(incoming).minus(outgoing);
  return { day, currency, opening: opening ? fixed(opening.amount) : null,
    incoming: fixed(incoming), outgoing: fixed(outgoing), expected: fixed(expected),
    counted: closing ? fixed(closing.amount) : null,
    difference: closing ? fixed(money(closing.amount).minus(expected)) : null };
}

// Source records are read, never posted a second time. A payment and its PDF
// receipt represent one sale. A payment to a supplier only clears a liability.
export function saleRows(orders, requests) {
  const sales = [];
  for (const order of orders) {
    const state = computeSettlement(order, order.payments);
    const cancelled = ["CANCELLED","REJECTED"].includes(order.status);
    const dates=order.payments.filter(p=>p.status==="PAID" && p.kind==="PAYMENT")
      .map(p=>p.paidAt || p.reviewedAt);
    const paidDay=dates.length && dates.every(Boolean) ? businessDay(new Date(Math.max(...dates.map(Number)))) : null;
    sales.push({ createdDay:order.createdAt?businessDay(order.createdAt):null,
      service:order.items.map(i=>i.service.name).join("، "),
      returns:order.payments.filter(p=>p.kind==="REFUND" && p.status==="PAID").map(p=>({
        id:p.id,currency:p.currency,amount:fixed(p.amount),day:businessDay(p.paidAt||p.createdAt||order.createdAt)})),
      paidDay,staff:order.staff,branch:order.branch,key: "order:"+order.id, label: order.orderNumber, name: order.customer.fullName,
      currency: order.currency, amount: state.total, received: state.confirmedPaid,
      refunded: state.refunded, outstanding: cancelled ? "0.00" : state.outstanding,
      uncertain: cancelled || state.excludedForeignCurrency.length > 0 || order.payments.some(p => p.status === "PARTIAL" || p.status === "REFUNDED"),
      lines: order.items.map(i => ({ id:i.id, label:i.service.name, amount:i.supplierCost == null ? null : fixed(i.supplierCost),
        account:i.supplier?.code, party:i.supplier?.name })),
      receipts: order.payments.filter(p => p.status === "PAID" && p.kind === "PAYMENT" && p.amount > 0)
        .map(p => ({ id:"pay:"+p.id,bankRef:p.referenceNumber, day:p.paidAt||p.reviewedAt?businessDay(p.paidAt||p.reviewedAt):null, amount:fixed(p.amount), currency:p.currency, label:p.receipt?.receiptNo || order.orderNumber })) });
  }
  for (const r of requests) {
    const receipt = r.paymentReceipt;
    const price = receipt || (r.invoice?.status === "APPROVED" ? r.invoice : r.selectedOffer);
    if (!price) continue;
    const paid = r.paymentStatus === "CONFIRMED";
    const cancelled = ["REJECTED","CANCELLED"].includes(r.outcome);
    const refunds = r.refunds.filter(f => f.currency === price.currency);
    const date=receipt?.paidAt || r.paymentConfirmedAt;
    sales.push({ service:receipt?.serviceName||r.service,
      returns:r.refunds.map(f=>({id:f.id,currency:f.currency,amount:fixed(f.amount),day:businessDay(f.createdAt)})),
      paidDay:paid && date ? businessDay(date) : null,staff:r.staff,branch:r.branch,key:"request:"+r.id, label:receipt?.orderReference || r.id, name:r.name, currency:price.currency,
      amount:fixed(price.amount), received:paid ? fixed(price.amount) : "0.00",
      refunded:fixed(total(refunds, f => f.amount)), outstanding:paid || cancelled ? "0.00" : fixed(price.amount),
      uncertain:refunds.length !== r.refunds.length || (paid && !receipt) || Boolean(receipt && !paid),
      lines:[], receipts:paid && receipt ? [{id:"receipt:"+receipt.id,bankRef:r.documents?.length===1?r.documents[0].transferReference:null, label:receipt.receiptNo,
        currency:receipt.settlementCurrency || receipt.currency, amount:fixed(receipt.settlementAmount ?? receipt.amount)}] : [] });
  }
  return sales;
}

export function statement(sales, entries) {
  const accounts = new Map(), bySale = new Map(), classified = new Set();
  function post(type, account, party, currency, amount, paid, ref) {
    const key = JSON.stringify([type,account,currency]);
    let row = accounts.get(key);
    if (!row) {
      row = {type,account,party,currency,charges:money(0),paid:money(0),movements:[]};
      accounts.set(key,row);
    }
    if (paid) row.paid = row.paid.plus(amount);
    else row.charges = row.charges.plus(amount);
    row.movements.push({...ref, amount:fixed(amount), paid});
  }
  for (const e of entries) {
    if (e.transactionKey) {
      if (!bySale.has(e.transactionKey)) bySale.set(e.transactionKey,[]);
      bySale.get(e.transactionKey).push(e);
    }
    if (e.kind === "RECEIPT") classified.add(e.component);
    if (e.account) {
      const debt = ["DEBT","COLLECT"].includes(e.kind);
      post(debt ? "customer" : "supplier",e.account,e.party,e.currency,e.amount,["PAY","COLLECT"].includes(e.kind),
        {id:e.id, day:e.day, memo:e.memo, transactionKey:e.transactionKey});
    }
  }
  const transactions = sales.map(s => {
    const rows = bySale.get(s.key) || [];
    const costs = rows.filter(e => e.kind === "COST");
    const expenses = rows.filter(e => e.kind === "EXPENSE");
    const convert = e => money(e.amount).mul(e.rate ?? 1).toDecimalPlaces(2);
    let cost = total(costs,convert);
    const direct = total(expenses,convert);
    let missing = 0, conflict = [...costs,...expenses].some(e => e.targetCurrency !== s.currency);
    let fx=money(0);
    const foreignCosts=costs.filter(e=>e.rate && e.account && e.targetCurrency===s.currency).map(e=>{
      const payments=rows.filter(p=>p.kind==="PAY" && p.component===e.id);
      const paid=total(payments,p=>p.amount);
      const remaining=money(e.amount).minus(paid);
      // Keep rounding on the remaining lot so full settlement reconciles to the cent.
      const gain=convert(e).minus(remaining.mul(e.rate).toDecimalPlaces(2)).minus(total(payments,convert));
      fx=fx.plus(gain);
      return {id:e.id,account:e.account,party:e.party,currency:e.currency,rate:String(e.rate),
        remaining:fixed(remaining),gain:fixed(gain),memo:e.memo};
    });
    const lines = s.lines.map(line => {
      const manual = costs.find(e => e.component === line.id);
      if (manual && line.amount != null) conflict = true;
      if (line.amount != null && !manual) {
        cost = cost.plus(line.amount);
        if (line.account) post("supplier",line.account,line.party,s.currency,line.amount,false,
          {id:line.id,day:s.createdDay||null,memo:s.label+" · "+line.label,transactionKey:s.key});
      }
      if (!manual && line.amount == null) missing++;
      return {...line, recorded: Boolean(manual || line.amount != null)};
    });
    if (s.key.startsWith("order:") && costs.some(e => !lines.some(l => l.id === e.component))) conflict = true;
    const complete = s.key.startsWith("order:") ? lines.length > 0 && !missing : costs.some(e => e.category === "FINAL");
    const issue = conflict || s.uncertain || money(s.received).minus(s.refunded).gt(s.amount) || money(s.refunded).gt(s.received) ? "تحتاج مطابقة"
      : money(s.received).lt(s.amount) ? "بانتظار التحصيل الكامل"
      : !complete ? "التكلفة غير مكتملة" : "";
    return {...s,allReceipts:s.receipts,foreignCosts,fx:fixed(fx),lines,complete,issue,cost:fixed(cost),expenses:fixed(direct),
      receipts:s.receipts.filter(r => !classified.has(r.id)),
      net:issue ? null : fixed(money(s.received).minus(s.refunded).minus(cost).minus(direct).plus(fx))};
  });
  return {transactions, accounts:[...accounts.values()].map(a => ({...a,
    charges:fixed(a.charges),paid:fixed(a.paid),balance:fixed(a.charges.minus(a.paid))}))};
}
