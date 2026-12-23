import { z } from "zod";
import { defineJsonSetting } from "../../utils/json-setting.js";

export const supportSetting = defineJsonSetting({
  name: "support.chat",
  auditAction: "SUPPORT_CHAT_SETTINGS_UPDATED",
  // retentionDays null: closed conversations are kept until the management
  // sets how long. ratingAlertAt: a rating at or below it alerts the managers.
  defaults: { enabled: true, assistant: true, retentionDays: null, ratingAlertAt: 2 },
  schema: z.object({
    enabled: z.boolean(),
    assistant: z.boolean(),
    retentionDays: z.number().int().min(30).max(3650).nullable(),
    ratingAlertAt: z.number().int().min(1).max(4),
  }).strict(),
});
