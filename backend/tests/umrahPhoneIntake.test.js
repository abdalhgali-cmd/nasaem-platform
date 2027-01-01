import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPermitLinks, submissionGuarantors } from "../src/modules/umrah/umrah-guarantors.js";
const first = { phone: "+966501111111" };
const second = { phone: "+966502222222" };
const people = [{ guarantorIndex: 0 }, { guarantorIndex: 1 }];
test("customer intake accepts two phones without typed residence details", () => {
  const result = submissionGuarantors({guarantors:[first,second]}, people);
  assert.deepEqual(result.assignment, [0,1]);
  assert.deepEqual(result.guarantors.map(g => g.phone), [first.phone,second.phone]);
  assert.ok(result.guarantors.every(g => g.iqamaNumber === null));
});
test("every guarantor needs a phone including the second and third", () => {
  for (const index of [0,1,2]) {
    const rows = [first,second,{phone:"+966503333333"}];
    rows[index] = {phone:" "};
    assert.deepEqual(submissionGuarantors({guarantors:rows}, [...people,{guarantorIndex:2}]), {error:"GUARANTOR_PHONE_INVALID",details:{guarantorIndex:index}});
  }
});
test("a second phone needs its own permit, not another upload for index zero", () => {
  const req = [{id:"permit",scope:"GUARANTOR"}];
  const files = [{requirementId:"permit",index:"0"},{requirementId:"passport",index:"1"}];
  assert.equal(checkPermitLinks([first,second],req,[...files,files[0]]).details.guarantorIndex,1);
  assert.equal(checkPermitLinks([first,second],req,[...files,{requirementId:"permit",index:"1"}]),null);
});
