// A synthetic passport page (specimen), for uploads where a passport is asked for.
import fs from "node:fs";
import path from "node:path";

export const PASSPORT_PHOTO = fs.readFileSync(path.join(import.meta.dirname, "..", "fixtures", "documents", "passport-small.png"));
