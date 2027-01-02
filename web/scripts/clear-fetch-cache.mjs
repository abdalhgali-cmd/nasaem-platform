// Runs before `npm run start`. `next build` keeps the catalogue it read while
// building, and a page answers its first visitor after a deployment with that
// copy (then refreshes it): an outdated price, or the form of the previous
// version. Without the copy the first visitor waits for the current data.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const folder = path.join(process.env.NEXT_APP_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), ".next", "cache", "fetch-cache");
fs.rmSync(folder, { recursive: true, force: true });
console.log("[start] catalogue data kept from the build removed");
