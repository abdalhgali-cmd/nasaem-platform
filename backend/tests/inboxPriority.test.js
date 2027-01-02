import { test } from "node:test";
import assert from "node:assert/strict";
import { hasUnreadVoice, pendingAlerts, alertFor, priorityOf } from "../src/modules/whatsapp-bot/inbox-priority.js";
test("urgent inbox timing, staff replies and manager visibility", () => {
const now = Date.now();
const msg = (age,body,author="CUSTOMER",status="RECEIVED") => ({conversationId:"a",createdAt:new Date(now-age*60000),body,author,status});
const first=msg(10,"سفري بكرة");
const alert=pendingAlerts([msg(1,"انا في المطار"),msg(2,"","STAFF","FAILED"),msg(3,"","BOT","SENT"),first],now).get("a");
assert.deepEqual(alert,{minutes:10,level:2,since:now-600000});
assert.equal(alertFor(alert,true,false).escalated,true);
assert.equal(alertFor(alert,false,true).escalated,false);
assert.equal(alertFor({...alert,minutes:9},true,false).escalated,false);
assert.equal(pendingAlerts([msg(2,"","STAFF","SENT"),first],now).size,0);
assert.equal(priorityOf(first),1);
assert.equal(priorityOf(msg(0,"سفري بعد بكرة")),0);
assert.equal(priorityOf(msg(0,"كم سعر التذكرة؟")),0);
assert.equal(priorityOf({transcript:"رحلتي اليوم"}),2);
});

test("Sudanese travel urgency distinguishes departure from inquiry time", () => {
  for (const [body, expected] of [
    ["يا أخوي، أنا حسي في مطار كسلا. ولسه الرحلة دي ما جات", 2],
    ["أنا حسي ما في مطار كسلا", 0],
    ["أنا في مطار كسلا", 2], ["أنا في مطار بورت سودان", 2],
    ["رحلتي بعد تلات ساعات", 2], ["رحلتي بعد ثلاث ساعات", 2],
    ["رحلتي بعد ٣ ساعات", 2], ["سفري بعد 4 ساعات", 2],
    ["رحلتي بعد ٣٠ ساعة", 0], ["كم سعر تذكرة بعد ٣ ساعات؟", 0],
    ["أنا في مطار كسلا بكرة", 1], ["أنا ما في مطار كسلا", 0],
    ["أنا هسي في المطار", 2], ["طيارتي بعد نص ساعة", 2],
    ["حأسافر الليلة", 2], ["سفري اليوم كم سعر التذكرة؟", 2],
    ["هسع داير التعميم سفري بكرة", 1], ["حسافر بكرا", 1],
    ["أنا في المطار بعد بكرة", 0], ["أنا في المطار بكرة", 1],
    ["كم سعر تذكرة القاهرة اليوم؟", 0], ["هسي داير أعرف سعر الطيران", 0],
    ["أنا ما مسافر اليوم", 0], ["رحلتي بعد بكرا", 0],
    ["my flight is the day after tomorrow", 0],
  ]) {
    assert.equal(priorityOf({ body }), expected, body);
    assert.equal(priorityOf({ transcript: body }), expected, body);
  }
});

test("a greeting cannot mask an unreadable voice note", () => {
  const batch = [{kind:"TEXT"}, {kind:"AUDIO"}];
  assert.equal(hasUnreadVoice(batch, ["السلام عليكم", ""]), true);
  assert.equal(hasUnreadVoice(batch, ["السلام عليكم", "رحلتي اليوم"]), false);
});
