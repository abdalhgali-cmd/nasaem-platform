import test from "node:test";
import assert from "node:assert/strict";
import { checkAllocation, minor, financialDay } from "./external-rules.js";
const input = {currency:"SDG",amount:"100.30"};
const a = {receiptNo:"A", currency:"SAR", settlementAmount:"60.1",settlementCurrency:"SDG",contactRequest:{paymentStatus:"CONFIRMED"}};
const b = {receiptNo:"B", currency:"SDG", amount:"40.2",payment:{status:"PAID",kind:"PAYMENT"}};
test("Arabic decimals and invalid money", () => {
  assert.equal(minor("١٢٫۳"),1230);
  for(const n of [0, -1, "1.001", "1e3", "", "1,000", "NaN"]) assert.throws(()=>minor(n));
});
test("reject rollover dates and future collections", () => {
  for(const day of ["2026-02-29","2026-03-02",""]) assert.throws(()=>financialDay(day,"2026-03-01"));
  assert.equal(financialDay("2024-02-29","2026-03-01"),"2024-02-29");
});
test("family transfer reconciles against the frozen settlement amount",()=>{
  checkAllocation(input,["A","B"],[b,a]);
});
test("duplicate, missing, extra or mismatched receipts are held",()=>{
  for(const list of [["A","A"],["A"],["A","B","C"],["A","C"],[]]) assert.throws(()=>checkAllocation(input,list,[a,b]));
  for(const patch of [{amount:"40.21"},{currency:"USD"},{payment:{kind:"REFUND",status:"PAID"}},{payment:{kind:"PAYMENT",status:"PAID",reviewStatus:"PENDING"}}])
    assert.throws(()=>checkAllocation(input,["A","B"],[a,{...b,...patch}]));
});
