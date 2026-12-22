// The registry of paid extras, free of imports (see change-kinds.js).
const addons = new Map();
/** onPaid({ tx, addon, parent, now }) writes the effect on the parent. */
export function registerAddon(kind, definition) {
  addons.set(kind, Object.freeze(definition));
}
export const addonKind = (kind) => addons.get(kind) || null;
