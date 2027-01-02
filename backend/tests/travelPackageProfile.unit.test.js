import { test } from "node:test";
import assert from "node:assert/strict";
import { SERVICE_INTAKE_PROFILES, validateServiceIntakeProfile } from "../src/modules/requirements/service-intake-profiles.js";

const codes = ["SVC-PKG-FAMILY", "SVC-PKG-HONEYMOON", "SVC-PKG-BUSINESS"];
const future = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

function fixture(code) {
  const profile = SERVICE_INTAKE_PROFILES.find(item => item.code === code);
  assert.ok(profile, `intake profile exists for ${code}`);
  const requirements = profile.fields.map(field => ({ id: field.key, attachmentType: field.key, name: field.name, type: field.type, required: field.required, active: true }));
  const answers = { package_destination: "بالي، إندونيسيا", package_start_date: future(7), package_return_date: future(14) };
  return { profile, requirements, answers, travelers: [{ fullName: "TEST مسافر" }], travelerCount: 1 };
}

test("the three travel packages collect destination and departure/return dates through the shared checklist", () => {
  for (const code of codes) {
    const f = fixture(code);
    assert.deepEqual(f.profile.fields.map(field => [field.key, field.type, field.required]), [
      ["package_destination", "TEXT", true], ["package_start_date", "DATE", true], ["package_return_date", "DATE", true],
    ]);
    assert.equal(validateServiceIntakeProfile(code, f), null);
    assert.equal(validateServiceIntakeProfile(code, { ...f, answers: {} }).details.requirements.length, 3);
  }
});

test("travel-package dates must be real future dates and return strictly after departure", () => {
  const f = fixture(codes[0]);
  const impossible = `${new Date().getUTCFullYear() + 1}-02-30`;
  for (const change of [
    { package_destination: " " }, { package_start_date: "2000-01-01" },
    { package_start_date: impossible }, { package_return_date: impossible },
    { package_return_date: future(6) }, { package_return_date: f.answers.package_start_date },
  ]) {
    assert.equal(validateServiceIntakeProfile(codes[0], { ...f, answers: { ...f.answers, ...change } }).error, "SERVICE_INTAKE_INCOMPLETE", JSON.stringify(change));
  }
  const invalidRange = validateServiceIntakeProfile(codes[0], { ...f, answers: { ...f.answers, package_return_date: f.answers.package_start_date } });
  assert.deepEqual(invalidRange.details.requirements.map(item => item.id), ["package_return_date"]);
});

test("travel-package validation respects administrator aliases, optional fields and inactive or conditional questions", () => {
  const f = fixture(codes[1]);
  const aliased = f.requirements.map(requirement => {
    const field = f.profile.fields.find(item => item.key === requirement.attachmentType);
    return { ...requirement, attachmentType: "custom-key", name: field.aliases[0] };
  });
  assert.equal(validateServiceIntakeProfile(codes[1], { ...f, requirements: aliased }), null);
  assert.equal(validateServiceIntakeProfile(codes[1], { ...f, answers: {}, requirements: f.requirements.map(item => ({ ...item, required: false })) }), null);
  const disabledReturn = f.requirements.map(item => item.id === "package_return_date" ? { ...item, active: false } : item);
  assert.equal(validateServiceIntakeProfile(codes[1], { ...f, requirements: disabledReturn, answers: { ...f.answers, package_return_date: future(6) } }), null);
  const conditional = f.requirements.map(item => ({ ...item, conditionRequirementId: "switch", conditionOperator: "EQUALS", conditionValue: "yes" }));
  assert.equal(validateServiceIntakeProfile(codes[1], { ...f, requirements: conditional, answers: {} }), null);
});
