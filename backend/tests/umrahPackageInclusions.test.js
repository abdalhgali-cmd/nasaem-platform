import test from "node:test";
import assert from "node:assert/strict";
import { UMRAH_PACKAGE_TYPES, migrateLegacyUmrahInclusions } from "../prisma/setup-umrah-packages.js";

test("Umrah flight and sea defaults include lodging and local transport, not meals", () => {
  for (const code of ["SVC-UMRAH-AIR", "SVC-UMRAH-SEA"]) {
    const item = UMRAH_PACKAGE_TYPES.find((entry) => entry.code === code);
    assert.ok(item.features.includes("INCLUDED: السكن"));
    assert.ok(item.features.includes("INCLUDED: الترحيل"));
    assert.ok(item.features.includes("INCLUDED: زيارة المشاعر المقدسة في مكة والمدينة"));
    assert.ok(item.features.some((entry) => /^INCLUDED: تذاكر .*ذهاباً وعودة$/.test(entry)));
    assert.ok(item.features.includes("EXCLUDED: الإعاشة (الوجبات)"));
    assert.ok(!item.features.includes("EXCLUDED: السكن"));
    assert.ok(!item.features.includes("EXCLUDED: النقل داخل السعودية"));
  }
  const visa = UMRAH_PACKAGE_TYPES.find((entry) => entry.code === "SVC-UMRAH-VISA");
  assert.ok(visa.features.includes("EXCLUDED: السكن"));
  assert.ok(visa.features.includes("EXCLUDED: النقل داخل السعودية"));
});

test("only exact obsolete defaults are automatically corrected", () => {
  const oldAir = ["KIND: AIR", "INCLUDED: إصدار تأشيرة العمرة", "INCLUDED: تذاكر الطيران", "EXCLUDED: السكن", "EXCLUDED: النقل داخل السعودية"];
  const oldSea = ["KIND: SEA", "INCLUDED: إصدار تأشيرة العمرة", "INCLUDED: تذاكر العبّارة", "EXCLUDED: السكن", "EXCLUDED: النقل داخل السعودية"];
  assert.deepEqual(migrateLegacyUmrahInclusions("SVC-UMRAH-AIR", oldAir), UMRAH_PACKAGE_TYPES[1].features);
  assert.deepEqual(migrateLegacyUmrahInclusions("SVC-UMRAH-SEA", oldSea), UMRAH_PACKAGE_TYPES[2].features);
  assert.equal(migrateLegacyUmrahInclusions("SVC-UMRAH-VISA", oldAir), null);
  assert.equal(migrateLegacyUmrahInclusions("SVC-UMRAH-AIR", [...oldAir, "INCLUDED: خدمة خاصة"]), null);
  assert.equal(migrateLegacyUmrahInclusions("SVC-UMRAH-AIR", ["KIND: AIR", "INCLUDED: باقة مخصصة"]), null);
});
