import { EIGHT_SERVICES, HOME_GROUPS } from "../www/js/service-finder.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const homeSource = await readFile(new URL("../www/js/screens/home.js", import.meta.url), "utf8");
const helpSource = await readFile(new URL("../www/js/screens/help.js", import.meta.url), "utf8");
const shellSource = await readFile(new URL("../www/index.html", import.meta.url), "utf8");
const accountSource = await readFile(new URL("../www/js/screens/account.js", import.meta.url), "utf8");

test("home follows the approved order: photograph, what waits for the customer, search, the four doors, tracking", () => {
  const order = ['id="homeHero"', 'id="homeTasks"', 'id="homeSearch"', 'id="homeServices"', 'id="homeTrackBtn"', 'id="homeSmartGuideBtn"'].map((part) => homeSource.indexOf(part));
  assert.ok(order.every((at) => at > 0), order.join());
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.match(homeSource, /رحلتك تبدأ هنا/);
  assert.deepEqual(HOME_GROUPS.map((group) => group.label), ["العمرة", "الطيران", "التأشيرات", "العبّارات"]);
  // Every one of the eight services is behind exactly one of the four doors.
  assert.deepEqual(HOME_GROUPS.flatMap((group) => group.services).sort(), EIGHT_SERVICES.map((service) => service.key).sort());
});

test("the tabs are home, requests, help and account; every service stays reachable from home", () => {
  assert.deepEqual([...shellSource.matchAll(/data-tab="([a-z]+)"/g)].map((match) => match[1]), ["home", "requests", "help", "account"]);
  assert.match(homeSource, /go\("services"/);
  assert.match(accountSource, /<h2>الحساب اختياري<\/h2>/);
  assert.match(accountSource, /دون تسجيل/);
});

test("help explains the honest request flow with the agency's own contacts", () => {
  assert.match(helpSource, /تدفع للحساب الظاهر في طلبك فقط/);
  assert.match(helpSource, /تستلم ملفاتك داخل الطلب/);
  assert.match(helpSource, /loadAgency/);
});

test("home states no price, rating, count or claim of its own", () => {
  assert.doesNotMatch(homeSource, /SAR|SDG|USD|ريال|جنيه|الأكثر طلبًا|الأفضل|عدد العملاء|خصم|لفترة محدودة/);
});
