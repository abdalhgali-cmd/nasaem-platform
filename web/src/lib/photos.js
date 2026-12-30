// The travel photographs. AVAILABLE is written by mobile/scripts/photos.mjs from
// the licensed originals listed in docs/implementation/IMAGE_CREDITS.md; a key
// that has no photograph yet shows the brand's own colours instead.
// The website uses an identical copy (web/src/lib/photos.js).
export const PHOTO_CREDITS = Object.freeze([{"title":"المسجد الحرام","author":"Basheer Olakara","license":"CC BY 2.0","licenseUrl":"https://creativecommons.org/licenses/by/2.0","source":"https://commons.wikimedia.org/wiki/File:Masjid_al-Haram,_Tawaf_20092012_1130PM_(8008466944).jpg"},{"title":"كمبالا","author":"Todd Huffman","license":"CC BY 2.0","licenseUrl":"https://creativecommons.org/licenses/by/2.0","source":"https://commons.wikimedia.org/wiki/File:Kampala_skyline.jpg"}]);
export const AVAILABLE = Object.freeze(["home","card-umrah","step-umrah","place-uganda","auth","card-flight","card-ferry","card-visas","place-family"]);
export const hasPhoto = (key) => AVAILABLE.includes(key);
export const photoSources = (key, base) => ({ src: `${base}/${key}-720.webp`, srcset: `${base}/${key}-480.webp 480w, ${base}/${key}-720.webp 720w, ${base}/${key}-1200.webp 1200w` });

/** An <img> for a screen; empty when there is no licensed photograph for it. */
export function photoHtml(key, { base = "assets/photos", alt = "", sizes = "100vw", eager = false } = {}) {
  if (!hasPhoto(key)) return "";
  const { src, srcset } = photoSources(key, base);
  return `<img src="${src}" srcset="${srcset}" sizes="${sizes}" alt="${alt}" width="720" height="480" decoding="async" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'}>`;
}
