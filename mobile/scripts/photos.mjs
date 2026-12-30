// Makes the travel photographs of the app and the website from full-size
// originals:  node mobile/scripts/photos.mjs <folder of originals>
// photos.json names each picture's original, crop, author and licence. Writes
// three WebP sizes for both products, the lists in photos.js (both copies) and
// docs/implementation/IMAGE_CREDITS.md. Pictures without an original in the
// folder keep the files they already have.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const sharp = createRequire(join(root, "web/package.json"))("sharp");
const originals = process.argv[2];
if (!originals) throw new Error("usage: node mobile/scripts/photos.mjs <folder of originals>");
const list = JSON.parse(readFileSync(join(root, "mobile/scripts/photos.json"), "utf8"));
const folders = [join(root, "mobile/www/assets/photos"), join(root, "web/public/photos")];
folders.forEach((folder) => mkdirSync(folder, { recursive: true }));

for (const [key, { file, crop, quality = 74 }] of Object.entries(list)) {
  const from = join(originals, file);
  if (!existsSync(from)) {
    if (!existsSync(join(folders[0], `${key}-720.webp`))) throw new Error(`no original for ${key}: ${from}`);
    continue;
  }
  const cut = sharp(from).rotate();
  if (crop) cut.extract({ left: crop[0], top: crop[1], width: crop[2], height: crop[3] });
  const base = await cut.png().toBuffer();
  for (const width of [480, 720, 1200]) {
    const bytes = await sharp(base).resize(width, Math.round((width * 2) / 3), { fit: "cover" }).webp({ quality: width === 1200 ? quality - 6 : quality, effort: 6 }).toBuffer();
    for (const folder of folders) writeFileSync(join(folder, `${key}-${width}.webp`), bytes);
  }
}

const credits = Object.values(list).filter((photo) => photo.license && !photo.license.startsWith("Public domain") && photo.license !== "CC0")
  .map(({ title, author, license, licenseUrl, source }) => ({ title, author, license, licenseUrl, source }));
for (const path of ["mobile/www/js/photos.js", "web/src/lib/photos.js"]) {
  const text = readFileSync(join(root, path), "utf8")
    .replace(/export const PHOTO_CREDITS = .*;\n/, () => `export const PHOTO_CREDITS = Object.freeze(${JSON.stringify(credits)});\n`)
    .replace(/export const AVAILABLE = .*;\n/, () => `export const AVAILABLE = Object.freeze(${JSON.stringify(Object.keys(list))});\n`);
  writeFileSync(join(root, path), text);
}
const rows = Object.entries(list).map(([key, photo]) => `| \`${key}\` | ${photo.title} | ${photo.generated ? "صورة مولّدة (Higgsfield، بموافقة المالك)، لا تمثل ناقلًا أو وثيقة أو مكانًا حقيقيًا" : `${photo.author}، [${photo.license}](${photo.licenseUrl || photo.source})، [المصدر](${photo.source})`} | ${photo.crop ? "قص وتصغير" : "تصغير"} |`);
writeFileSync(join(root, "docs/implementation/IMAGE_CREDITS.md"), `# مصادر الصور

يكتب هذا الملف \`mobile/scripts/photos.mjs\` من \`mobile/scripts/photos.json\`. كل الصور محفوظة داخل التطبيق والموقع بصيغة WebP بثلاثة مقاسات. لا يظهر للعميل رابط صورة خارجي. نسب الصور التي تشترط ذلك معروضة في صفحة «عن» في التطبيق والموقع.

| المفتاح | الصورة | المصدر والرخصة | التعديل |
|---|---|---|---|
${rows.join("\n")}

صور الحرمين حقيقية وغير مولّدة. الوجهة التي لا صورة لها تظهر برسم الهوية.
`);
console.log(`${Object.keys(list).length} photographs, ${credits.length} credited in the products`);
