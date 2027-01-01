import { test } from "node:test";
import assert from "node:assert/strict";
import { pendingAlerts, alertFor, priorityOf } from "../src/modules/whatsapp-bot/inbox-priority.js";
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
