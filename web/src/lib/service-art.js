// The eight service pictures, drawn for Nasaem: navy shapes, a gold accent and
// a pale shadow, one 48×48 family. The website uses an identical copy
// (web/src/lib/service-art.js; mobile/tests/shared-with-website.test.mjs compares them).
const N = "#102D50";
const B = "#124B85";
const G = "#D8AC55";
const P = "#DCE7F3";
const W = "#FFFFFF";
const shadow = `<ellipse cx="24" cy="42.5" rx="16" ry="2.5" fill="${P}"/>`;
const visaPage = `<rect x="8" y="6" width="32" height="35" rx="4.5" fill="${N}"/><rect x="11" y="9" width="26" height="29" rx="2.5" fill="${W}"/>`;

export const SERVICE_ART = {
  umrah: `${shadow}<path d="M8 15.5 24 8l16 7.5V36L24 42 8 36Z" fill="${N}"/><path d="M24 22.5V42l16-6V15.5Z" fill="${B}"/><path d="M8 15.5 24 8l16 7.5-16 7Z" fill="#2A5F9B"/><path d="M8 20.2 24 27v3.6L8 23.9Zm32 0L24 27v3.6l16-6.7Z" fill="${G}"/><path d="M29.5 32.2l5-1.9v8.1l-5 1.9Z" fill="${G}"/>`,
  egypt: `${shadow}<path d="M24 5 40 10.5V22c0 10.4-6.6 16.7-16 20.5C14.600 38.700 8 32.400 8 22V10.500Z" fill="${N}"/><path d="M24 9v29.300C16.600 35 11.500 30 11.500 22v-9Z" fill="${B}"/><circle cx="31.500" cy="15.500" r="2.800" fill="${G}"/><path d="m12.500 30 8.500-13 8.500 13Z" fill="${G}"/><path d="M21 17l8.500 13H24Z" fill="#B98A35"/><path d="m25.500 30 5-7.500 5 7.500Z" fill="${W}"/>`,
  ethiopia: `${shadow}${visaPage}<path d="M20.500 33.500 22 14.500c.2-2 3.800-2 4 0l1.500 19Z" fill="${B}"/><path d="M24 13v20.500h3.500L26 14.500C25.900 13.500 25 13 24 13Z" fill="${N}"/><path d="M22.300 18h3.400M22 22h4M21.700 26h4.600" stroke="${G}" stroke-width="1.400"/><rect x="16" y="33" width="16" height="2.600" rx="1" fill="${G}"/>`,
  uganda: `${shadow}${visaPage}<circle cx="24" cy="19" r="5" fill="${G}"/><path d="M12.500 31 20 20.500l5 6.500 3.500-4.500 7 8.500Z" fill="${B}"/><path d="m20 20.500 2.300 3L20 25.200l-2-1.800Z" fill="${W}"/><path d="M12.500 31h23v4.500h-23Z" fill="${N}"/><path d="M15 33.300c1.500-1 3-1 4.500 0s3 1 4.500 0 3-1 4.500 0 3 1 4.500 0" fill="none" stroke="${G}" stroke-width="1.200"/>`,
  "south-sudan": `${shadow}${visaPage}<path d="m24 12 1.900 4 4.300.5-3.200 3 .9 4.300-3.900-2.200-3.900 2.200.9-4.300-3.200-3 4.300-.5Z" fill="${G}"/><path d="M13 28c3-2.200 5.500-2.200 8.300-.3s5.700 1.900 8.700-.3c1.800-1.200 3.400-1.500 5-1v3c-1.700-.5-3.300-.1-5 1-3 2.100-5.900 2.200-8.700.300S16 29 13 31Z" fill="${B}"/><path d="M13 33c3-2.200 5.500-2.200 8.300-.3s5.700 1.900 8.700-.3c1.800-1.200 3.400-1.500 5-1v3.600H13Z" fill="${N}"/>`,
  family: `${shadow}<path d="M24 5.500 42 19.500h-4V38a3 3 0 0 1-3 3H13a3 3 0 0 1-3-3V19.500H6Z" fill="${P}"/><circle cx="17" cy="20" r="4.300" fill="${N}"/><path d="M9.800 39.500c0-8 2.700-13 7.200-13s7.200 5 7.200 13Z" fill="${N}"/><circle cx="31" cy="21" r="4" fill="${B}"/><path d="M24.200 39.500c0-7.500 2.500-12 6.800-12s6.800 4.500 6.800 12Z" fill="${B}"/><circle cx="24" cy="29.500" r="3" fill="${G}"/><path d="M19 40.500c0-5 1.900-7.500 5-7.500s5 2.500 5 7.500Z" fill="${G}"/>`,
  ferry: `<path d="M16 9h5v7h-5Z" fill="${G}"/><path d="M12 15h19l5 7H12Z" fill="${B}"/><path d="M8 21h32v6H8Z" fill="${W}" stroke="${N}" stroke-width="1.600"/><path d="M13 24h3m3 0h3m3 0h3m3 0h3" stroke="${B}" stroke-width="2.200"/><path d="M4 27h40l-5 11H10Z" fill="${N}"/><path d="M5.500 30.500h37l-.7 1.600H6.200Z" fill="${G}"/><path d="M4 39.500c3.300-2.300 6.700-2.300 10 0s6.700 2.300 10 0 6.700-2.300 10 0 6.700 2.300 10 0V43H4Z" fill="#8FB3D9"/>`,
  flight: `<circle cx="24" cy="24" r="19" fill="${P}"/><path d="M8 34.500C13 28 22 21.500 40 15.500" fill="none" stroke="${G}" stroke-width="1.800" stroke-dasharray="2.500 3"/><path d="M39.600 9.200c1.500 1.500.7 4-1.300 6l-5.600 5.600 3.500 15.300-3 3-7.200-12.800-5.800 5.800.7 5-2.300 2.300-3.300-6.500-6.500-3.300 2.300-2.300 5 .7 5.800-5.800L9.100 15l3-3 15.300 3.500 5.600-5.600c2-2 5.100-2.200 6.600-.7Z" fill="${N}"/><path d="M39.600 9.200c1.500 1.500.7 4-1.300 6L18 35.500l-2.700-2.700L33 9.900c2-2 5.100-2.200 6.600-.7Z" fill="${B}"/>`,
};

export function serviceArt(key, size = 48) {
  const body = SERVICE_ART[key];
  return body ? `<svg width="${size}" height="${size}" viewBox="0 0 48 48" aria-hidden="true" focusable="false" class="service-art">${body}</svg>` : "";
}
