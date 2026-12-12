// Excel layouts seen in the agency (structure copied from the real files,
// numbers synthetic): the staff price sheet «اسعار التذاكر» (Arabic names,
// commission, no date), and the wide Tarco-engine layout (one column per
// account and passenger type).
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeWorkbook, workbookToFares } from "../www/js/xlsx.js";
import { CURRENCIES } from "../www/js/pricing.js";

test("agency sheet «اسعار التذاكر»: Arabic cities/airline/currency, commission → net, empty rows reported, date asked", () => {
  const sheet = [
    ["من", "الى", "السعر الرئسي", "شركه الطيران", "العمله", "العموله", "صافي المبلغ", "FAR BADR", "FAR TAR"],
    ["بورتسودان", "أديس أبابا", 1500000, "بدر للطيران", "جنيه سوداني", 105000, 1395000, 350000],
    ["بورتسودان", "عنتيبي / كمبالا", 2800000, "بدر للطيران", "جنيه سوداني", 196000, null, 650000],
    ["بورتسودان", "جدة", "1٬000٬000٫00", "تاركو للطيران", "ريال سعودي", null, null],
    ["بورتسودان", "أبها", null, "بدر للطيران", "جنيه سوداني", 0, 0],
    ["بورتسودان", "مدينة غير معروفة", 900000, "بدر للطيران", "جنيه سوداني"],
  ];
  const lookup = [["شركات", "العملات", "الوجهة", "رمز المطار"], ["بدر للطيران", "جنيه مصر", "الخرطوم", "AHB"]]; // wrong code in the real file
  const bytes = writeWorkbook({ "الورقة1": sheet, "الورقة2": lookup });
  const first = workbookToFares(bytes, { currencies: CURRENCIES });
  assert.equal(first.needsDate, true);
  assert.equal(first.fares.length, 0);
  const r = workbookToFares(bytes, { currencies: CURRENCIES, defaultDate: "2026-12-20" });
  assert.equal(r.sheet, "الورقة1");
  assert.equal(r.fares.length, 3);
  const [add, ebb, jed] = r.fares;
  assert.deepEqual([add.origin, add.destination, add.airlineCode, add.source, add.currency, add.netAmount], ["PZU", "ADD", "J4", "BADR", "SDG", 1395000]);
  assert.equal(ebb.destination, "EBB");
  assert.equal(ebb.netAmount, 2800000 - 196000, "net from commission");
  assert.deepEqual([jed.airlineCode, jed.currency, jed.totalAmount], ["3T", "SAR", 1000000], "Arabic digits and separators");
  assert.ok(add.observedUnknown, "no time in the file: age unknown, never shown as fresh");
  assert.ok(r.errors.some((e) => e.includes("بلا سعر")));
  assert.ok(r.errors.some((e) => e.includes("مدينة غير معروفة")));
});

test("wide Tarco-engine layout: one column per account and passenger type", () => {
  const sheet = [
    ["المسار", "تاريخ الرحلة", "رقم الرحلة", "مصري شاشة", "مصري صافي", "سعودي شاشة", "سعودي صافي", "عماني شاشة", "سوداني شاشة", "دولار شاشة", "درهم شاشة", "سعر الطفل سعودي", "سعر الرضيع سعودي"],
    ["كسلا (KSL) - الخرطوم (KRT)", "20/12/2026", "3T 210", 8320, null, 600, 590, 59, 1520000, 125, 460, 450, 90],
  ];
  const r = workbookToFares(writeWorkbook({ "بيانات الرحلات": sheet }), { currencies: CURRENCIES });
  assert.deepEqual(r.errors, []);
  const by = Object.fromEntries(r.fares.map((f) => [`${f.currency}-${f.passengerType}`, f]));
  assert.deepEqual(Object.keys(by).sort(), ["AED-ADULT", "EGP-ADULT", "OMR-ADULT", "SAR-ADULT", "SAR-CHILD", "SAR-INFANT", "SDG-ADULT", "USD-ADULT"]);
  assert.equal(by["SAR-ADULT"].netAmount, 590);
  assert.equal(by["SAR-ADULT"].departDate, "2026-12-20");
  assert.equal(by["SAR-CHILD"].totalAmount, 450);
  assert.equal(by["USD-ADULT"].origin, "KSL");
});
