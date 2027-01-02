import { money, register } from "./journal-model.js";

function add(row, key, amount) {
  row[key] = money(row[key]).plus(amount).toFixed(2);
}

// Management view. Group the current economics of each paid sale by its
// collection month. This is deliberately not a closed-period general ledger.
export function reports(transactions, accounts, active, month) {
  const groups = new Map();
  const balances = new Map();
  const balance = currency => {
    if (!balances.has(currency)) balances.set(currency, {
      currency, cash:null, cashDay:null, cashClosed:false,
      receivables:"0.00", orderDue:"0.00", advances:"0.00", payables:"0.00"
    });
    return balances.get(currency);
  };
  function group(currency, dimension, owner) {
    const key = JSON.stringify([currency,dimension,owner?.id ?? null]);
    if (!groups.has(key)) groups.set(key, {
      currency, dimension, id:owner?.id ?? null, label:owner?.name ?? "غير مسند",
      count:0, excluded:0, received:"0.00", refunded:"0.00", cost:"0.00",
      expenses:"0.00", fx:"0.00", overhead:"0.00", result:"0.00"
    });
    return groups.get(key);
  }
  let undated = 0;
  for (const s of transactions) {
    if (money(s.outstanding).gt(0)) add(balance(s.currency),"orderDue",s.outstanding);
    if (!s.paidDay && money(s.received).gt(0)) undated++;
    if (s.paidDay?.slice(0,7)!==month) continue;
    for (const row of [group(s.currency,"all"),group(s.currency,"branch",s.branch),group(s.currency,"staff",s.staff)]) {
      if (s.net===null) { row.excluded++; continue; }
      row.count++;
      for (const field of ["received","refunded","cost","expenses","fx"]) add(row,field,s[field]);
      add(row,"result",s.net);
    }
  }
  for (const entry of active) {
    if (["EXPENSE","SALARY","BONUS"].includes(entry.kind) && (entry.kind!=="EXPENSE"||!entry.transactionKey) && entry.day.startsWith(month+"-")) {
      const row = group(entry.currency,"all");
      add(row,"overhead",entry.amount);
      add(row,"result",money(entry.amount).negated());
    }
    if (entry.kind==="OPEN") {
      const row = balance(entry.currency);
      if (!row.cashDay || entry.day>row.cashDay) row.cashDay=entry.day;
    }
  }
  for (const a of accounts) {
    const row=balance(a.currency);
    if (a.type==="customer") add(row,"receivables",a.balance);
    else if (money(a.balance).isNegative()) add(row,"advances",money(a.balance).abs());
    else add(row,"payables",a.balance);
  }
  for (const row of balances.values()) {
    if (!row.cashDay) continue;
    const box=register(active,row.cashDay,row.currency);
    row.cash=box.counted ?? box.expected;
    row.cashClosed=box.counted!==null;
  }
  return {month,undated,groups:[...groups.values()],balances:[...balances.values()]};
}
