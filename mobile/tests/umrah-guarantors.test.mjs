import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_PILGRIMS_PER_GUARANTOR, emptyGuarantor, guarantorOf, guarantorsPayload, normalizeIqama, pilgrimCounts,
  removeGuarantorFiles, travelersAfterGuarantorRemoval, validateGuarantors,
} from "../www/js/umrah-guarantors.js";
import { buildDocumentSlots, buildUploadParts } from "../www/js/intake-core.js";
import { normalizeTransferReference } from "../www/js/payment-receipt.js";
import { umrahTripFacts } from "../www/js/umrah-view.js";

const TODAY = "2026-12-14";
const g = (iqama, extra = {}) => ({ ...emptyGuarantor(), fullName: "ضامن اختبار", iqamaNumber: iqama, iqamaExpiry: "2027-12-01", ...extra });
const pilgrims = (n, guarantorIndex) => Array.from({ length: n }, () => ({ fullName: "معتمر", guarantorIndex }));

test("iqama: 10 digits starting with 2; Arabic digits and spaces accepted", () => {
  assert.equal(normalizeIqama("٢١٢٣ ٤٥٦ ٧٨٩"), "2123456789");
  assert.equal(normalizeIqama("2123-456-789"), "2123456789");
  assert.equal(normalizeIqama("1123456789"), null);
  assert.equal(normalizeIqama("212345678"), null);
});

test("7 pilgrims per guarantor accepted, 8 refused; 2 × 7 accepted", () => {
  assert.deepEqual(validateGuarantors([g("2000000001")], pilgrims(7), { today: TODAY }), []);
  assert.match(validateGuarantors([g("2000000001")], pilgrims(8), { today: TODAY }).join(" "), new RegExp(`أكثر من ${MAX_PILGRIMS_PER_GUARANTOR}`));
  const fourteen = [...pilgrims(7, 0), ...pilgrims(7, 1)];
  assert.deepEqual(validateGuarantors([g("2000000001"), g("2000000002")], fourteen, { today: TODAY }), []);
});

test("duplicate iqama, missing name/expiry, expired iqama and an unassigned pilgrim are each named", () => {
  const problems = validateGuarantors([g("2000000001"), g("2000000001", { fullName: "", iqamaExpiry: "2020-01-01" })], [...pilgrims(1, 0), { fullName: "x" }], { today: TODAY }).join(" | ");
  assert.match(problems, /مكرر/);
  assert.match(problems, /أدخل اسم الضامن \(الضامن 2\)/);
  assert.match(problems, /منتهية/);
  assert.match(problems, /اختر الضامن لكل معتمر/);
  assert.match(validateGuarantors([], [], { today: TODAY })[0], /ضامنًا واحدًا/);
});

test("with one guarantor an unset choice means that one; counts follow the choices", () => {
  assert.equal(guarantorOf({}, 1), 0);
  assert.equal(guarantorOf({}, 2), undefined);
  assert.equal(guarantorOf({ guarantorIndex: 5 }, 2), undefined);
  assert.deepEqual(pilgrimCounts(2, [{ guarantorIndex: 0 }, { guarantorIndex: 1 }, { guarantorIndex: 1 }]), [1, 2]);
});

test("payload: first guarantor carries the request's guarantor phone; iqama normalized", () => {
  assert.deepEqual(guarantorsPayload([g("٢٠٠٠٠٠٠٠٠١"), g("2000000002", { phone: " 0500 " })], "+966 50 000 0000"), [
    { fullName: "ضامن اختبار", phone: "+966 50 000 0000", iqamaNumber: "2000000001", iqamaExpiry: "2027-12-01" },
    { fullName: "ضامن اختبار", phone: "0500", iqamaNumber: "2000000002", iqamaExpiry: "2027-12-01" },
  ]);
});

test("removing a guarantor: its pilgrims unassigned, later ones and their files move down", () => {
  assert.deepEqual(travelersAfterGuarantorRemoval([{ guarantorIndex: 0 }, { guarantorIndex: 1 }, { guarantorIndex: 2 }], 1).map((t) => t.guarantorIndex), [0, undefined, 1]);
  const files = new Map([["res::g0", "a"], ["res::g1", "b"], ["res::g2", "c"], ["pass::0", "p"]]);
  assert.deepEqual([...removeGuarantorFiles(files, 1)], [["res::g0", "a"], ["res::g1", "c"], ["pass::0", "p"]]);
});

test("one residence-permit slot per guarantor, sent with its guarantor index", () => {
  const requirements = [
    { id: "pass", type: "DOCUMENT", scope: "TRAVELER", name: "الجواز", required: true },
    { id: "res", type: "DOCUMENT", scope: "GUARANTOR", name: "إقامة الضامن", required: true },
  ];
  const slots = buildDocumentSlots(requirements, {}, [{ fullName: "أ" }], 2);
  assert.deepEqual(slots.map((s) => s.key), ["pass::0", "res::g0", "res::g1"]);
  assert.equal(slots[2].label, "إقامة الضامن — الضامن 2");
  const parts = buildUploadParts(slots, new Map([["pass::0", "f1"], ["res::g1", "f2"]]));
  assert.deepEqual(parts.travelerIndexes, ["0", ""]);
  assert.deepEqual(parts.guarantorIndexes, ["", "1"]);
  // Without guarantors (any other service) the slot stays request-wide.
  assert.deepEqual(buildDocumentSlots(requirements, {}, [{ fullName: "أ" }]).map((s) => s.key), ["pass::0", "res"]);
});

test("transfer reference: as the server keeps it; empty is fine; too short is refused", () => {
  assert.equal(normalizeTransferReference(" trx-١٢٣٤ 56 "), "TRX123456");
  assert.equal(normalizeTransferReference(""), "");
  assert.equal(normalizeTransferReference("ab"), null);
});

test("package facts: duration, dates and seats left; sold out", () => {
  const facts = umrahTripFacts({ durationDays: 14, departureDate: "2027-02-01T00:00:00.000Z", returnDate: "2027-02-15T00:00:00.000Z", seatsTotal: 10, seatsReserved: 4 });
  assert.deepEqual(facts, { facts: ["المدة: 14 يومًا", "المغادرة: 2027-02-01 · العودة: 2027-02-15"], seatsLeft: 6, soldOut: false });
  assert.equal(umrahTripFacts({ seatsTotal: 3, seatsReserved: 3 }).soldOut, true);
  assert.deepEqual(umrahTripFacts({}), { facts: [], seatsLeft: null, soldOut: false });
});
