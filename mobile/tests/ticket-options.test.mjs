import test from "node:test";
import assert from "node:assert/strict";
import { ticketChoices } from "../www/js/ticket-options.js";

test("standalone tickets offer air and sea; only published items are open", () => {
  const air = { id: "air", code: "SVC-FLIGHT" };
  const options = ticketChoices([{ key: "flight", item: air }]);
  assert.deepEqual(options.map(({ mode, item, screen }) => [mode, item?.id || null, screen]), [["AIR", "air", "flights"], ["SEA", null, "ferries"]]);
});
test("post-visa booking obeys the supplied modes and never substitutes an unavailable service", () => {
  const services = [{ key: "flight", item: { id: "air" } }, { key: "ferry", item: { id: "sea" } }];
  assert.deepEqual(ticketChoices(services, ["SEA"]).map(x => [x.mode, x.item.id]), [["SEA", "sea"]]);
  assert.deepEqual(ticketChoices(services, []).map(x => x.mode), []);
  assert.deepEqual(ticketChoices(services, ["INVALID"]).map(x => x.mode), []);
});
