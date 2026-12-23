// Shows a downloaded file. In the Android app the phone's own viewer opens it
// (FileViewerPlugin.java): the WebView cannot display a PDF. In a browser it
// opens in a new tab.
const EXTENSIONS = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export function fileNameFor(name, mimeType) {
  const extension = EXTENSIONS[String(mimeType || "").split(";")[0].trim()] || "bin";
  const base = String(name || "ملف").trim() || "ملف";
  return base.toLowerCase().endsWith(`.${extension}`) ? base : `${base}.${extension}`;
}

export async function base64Of(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export async function openFile(blob, name, { capacitor = globalThis.Capacitor, openTab = (url) => window.open(url, "_blank") } = {}) {
  const viewer = capacitor?.isNativePlatform?.() ? capacitor.Plugins?.FileViewer : null;
  if (!viewer) return void openTab(URL.createObjectURL(blob));
  const mimeType = (blob.type || "application/octet-stream").split(";")[0].trim();
  await viewer.open({ data: await base64Of(blob), mimeType, name: fileNameFor(name, mimeType) });
}
