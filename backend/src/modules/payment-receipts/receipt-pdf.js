// Renders the official invoice («فاتورة وإيصال سداد») as a PDF from the
// frozen PaymentReceipt row. It states only what the platform knows: the
// agency's profile, the request, the amount actually confirmed and its
// recorded exchange rate. It is not a tax invoice: no tax number or VAT line
// is ever invented here.
//
// Arabic text: pdfkit shapes Arabic through fontkit; the `rtla` feature lays
// the glyphs out right-to-left. Left-to-right runs inside Arabic text
// (numbers, Latin words, e-mails) are pre-reversed so they read correctly,
// and paired brackets are mirrored. Font: Amiri (SIL OFL 1.1, assets/fonts).
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import PDFDocument from "pdfkit";

const FONTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../assets/fonts");
const LOGO = path.join(FONTS_DIR, "../brand/logo.png");
const REGULAR = path.join(FONTS_DIR, "Amiri-Regular.ttf");
const BOLD = path.join(FONTS_DIR, "Amiri-Bold.ttf");

const ARABIC = /[\u0600-\u06FF]/;
const LTR_RUN = /[+A-Za-z0-9][A-Za-z0-9.,:/@_+#\-]*(?:\s+[A-Za-z0-9][A-Za-z0-9.,:/@_+#\-]*)*/g;
const MIRROR = { "(": ")", ")": "(", "[": "]", "]": "[", "«": "»", "»": "«" };

// Optional Arabic vowel marks (harakat, tanween, superscript alef) are
// dropped: they do not change the meaning, and fontkit's mark positioning
// fails on some of them with this font.
const HARAKAT = /[\u064B-\u065F\u0670]/g;

export function rtlText(text) {
  const value = String(text ?? "").replace(HARAKAT, "");
  // Without Arabic letters the line is laid out left-to-right as is.
  if (!ARABIC.test(value)) return value;
  return value
    .replace(LTR_RUN, (run) => [...run].reverse().join(""))
    .replace(/[()[\]«»]/g, (ch) => MIRROR[ch]);
}

function money(amount, currency) {
  const value = Number(amount);
  return `${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
}

function khartoumDate(date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Khartoum", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(date));
}

function khartoumTime(date) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Khartoum", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(date));
}

// The receipt's lines, in order (pure; unit-tested).
export function receiptLines(receipt) {
  const lines = [
    ["رقم الفاتورة", receipt.receiptNo, "ltr"],
    ["تاريخ السداد ووقته", `${khartoumDate(receipt.paidAt)} ${khartoumTime(receipt.paidAt)}`, "ltr"],
    ["اسم العميل", receipt.customerName, "rtl"],
    ["الخدمة", receipt.serviceName, "rtl"],
    ["عدد المستفيدين", String(receipt.travelerCount), "ltr"],
    ["رقم الطلب", receipt.orderReference || receipt.contactRequestId, "ltr"],
    ["المبلغ المدفوع", money(receipt.amount, receipt.currency), "ltr"],
  ];
  if (receipt.amountSdg !== null && receipt.amountSdg !== undefined && receipt.currency !== "SDG") {
    lines.push(["ما يعادل بالجنيه السوداني", money(receipt.amountSdg, "SDG"), "ltr"]);
    if (receipt.exchangeRateToSdg) lines.push(["سعر الصرف المعتمد", `1 ${receipt.currency} = ${Number(receipt.exchangeRateToSdg)} SDG`, "ltr"]);
  }
  if (receipt.settlementCurrency && receipt.settlementAmount !== null && receipt.settlementAmount !== undefined) {
    lines.push(["المبلغ المحوَّل فعليًا", money(receipt.settlementAmount, receipt.settlementCurrency), "ltr"]);
  }
  lines.push(["طريقة السداد", "تحويل بنكي — تحقق منه موظف مختص", "rtl"]);
  lines.push(["حالة السداد", "مدفوع", "rtl"]);
  return lines;
}

// The itemised price; one line for the whole amount when none was recorded.
export function receiptItems(receipt) {
  const lines = Array.isArray(receipt.lines) ? receipt.lines.filter((line) => line?.label && line.total != null) : [];
  return lines.length ? lines : [{ label: receipt.serviceName, quantity: 1, unitPrice: receipt.amount, total: receipt.amount }];
}

export function renderReceiptPdf(receipt, agency = {}, { signature = null, correction = null } = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50, info: { Title: `Invoice ${receipt.receiptNo}`, Author: agency.name || "" } });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.registerFont("ar", REGULAR);
    doc.registerFont("ar-bold", BOLD);
    const left = 50;
    const width = doc.page.width - 100;
    const blue = "#2e3791";
    const gold = "#fab60d";
    const beside = { width: width - 185 };
    const ar = (text, options = {}) => doc.text(rtlText(text), { align: "right", features: ["rtla"], width, ...options });

    doc.rect(0, 0, doc.page.width, 8).fill(blue);
    doc.fillColor(blue).font("ar-bold").fontSize(20);
    if (fs.existsSync(LOGO)) doc.image(LOGO, left, 18, { fit: [170, 62] });
    doc.y = 30;
    doc.x = left + 185;
    ar(agency.name || "نسائم الحرمين", beside);
    doc.font("ar").fontSize(10).fillColor("#444");
    const contact = [agency.phone, agency.email, agency.address].filter(Boolean).join(" — ");
    if (contact) ar(contact, beside);
    doc.x = left;
    doc.y = Math.max(doc.y, 82);
    doc.moveDown(0.6);
    doc.lineWidth(1).strokeColor(gold).moveTo(left, doc.y).lineTo(left + width, doc.y).stroke();
    doc.moveDown(0.8);

    doc.font("ar-bold").fontSize(18).fillColor("#111");
    ar("فاتورة وإيصال سداد");
    doc.font("ar").fontSize(11).fillColor("#555").text("Invoice / Payment Receipt", { align: "right", width });
    if (correction) {
      doc.font("ar-bold").fontSize(10).fillColor("#8a5a00");
      ar(`نسخة مصححة رقم ${correction.version} — ${correction.reason}`);
    }
    doc.moveDown(0.6);

    const rowHeight = 23;
    const labelWidth = 190;
    for (const [index, [label, value, direction]] of receiptLines(receipt).entries()) {
      const y = doc.y;
      if (index % 2 === 0) doc.rect(left, y - 4, width, rowHeight).fill("#f3f6fb");
      doc.fillColor("#333").font("ar-bold").fontSize(12);
      doc.text(rtlText(label), left + width - labelWidth, y, { width: labelWidth - 10, align: "right", features: ["rtla"], lineBreak: false });
      doc.fillColor("#111").font("ar").fontSize(12);
      if (direction === "rtl") doc.text(rtlText(value), left + 10, y, { width: width - labelWidth - 20, align: "right", features: ["rtla"], lineBreak: false });
      else doc.text(String(value), left + 10, y, { width: width - labelWidth - 20, align: "right", lineBreak: false });
      doc.y = y + rowHeight;
    }

    // Itemised breakdown: item, quantity, unit price, total.
    doc.x = left;
    doc.moveDown(0.5);
    doc.font("ar-bold").fontSize(13).fillColor(blue);
    ar("تفاصيل الخدمة");
    const columns = [
      { x: left + 260, width: width - 270, rtl: true, head: "البند", value: (line) => line.label },
      { x: left + 205, width: 50, head: "العدد", value: (line) => String(line.quantity) },
      { x: left + 105, width: 95, head: "سعر الوحدة", value: (line) => money(line.unitPrice, receipt.currency) },
      { x: left + 5, width: 95, head: "الإجمالي", value: (line) => money(line.total, receipt.currency) },
    ];
    const cell = (text, column, y) => (ARABIC.test(String(text))
      ? doc.text(rtlText(text), column.x, y, { width: column.width, align: "right", features: ["rtla"], lineBreak: false })
      : doc.text(String(text), column.x, y, { width: column.width, align: "right", lineBreak: false }));
    let rowY = doc.y;
    doc.rect(left, rowY - 3, width, 21).fill("#e6ecf7");
    doc.fillColor("#333").font("ar-bold").fontSize(11);
    for (const column of columns) cell(column.head, column, rowY);
    doc.font("ar").fontSize(11).fillColor("#111");
    for (const line of receiptItems(receipt)) {
      rowY += 21;
      if (rowY > doc.page.height - 150) {
        doc.addPage();
        rowY = 50;
      }
      for (const column of columns) cell(column.value(line), column, rowY);
    }
    doc.y = rowY + 26;
    doc.x = left;

    doc.font("ar-bold").fontSize(11).fillColor("#111");
    ar(`تقر ${agency.name || "نسائم الحرمين"} باستلام المبلغ أعلاه كاملًا مقابل الخدمة المبينة.`);
    // The signature is the uploaded image or an empty line — never drawn here.
    if (doc.y > doc.page.height - 130) doc.addPage();
    doc.moveDown(0.5);
    const signY = doc.y;
    doc.font("ar").fontSize(10).fillColor("#333");
    ar("التوقيع المعتمد");
    if (signature?.image) {
      doc.image(signature.image, left + width - 150, doc.y, { fit: [140, 44], align: "right" });
      doc.y = signY + 62;
      if (signature.signerName) ar(signature.signerName);
    } else {
      doc.moveTo(left + width - 150, signY + 48).lineTo(left + width, signY + 48).lineWidth(0.7).strokeColor("#999").stroke();
      doc.y = signY + 54;
    }
    doc.moveDown(0.4);
    doc.font("ar").fontSize(9).fillColor("#555");
    ar("هذه فاتورة وكالة تثبت السداد، وليست فاتورة ضريبية.");
    ar("صدر آليًا بعد تأكيد موظف مختص للتحويل. للاستفسار تواصل مع الوكالة برقم الطلب.");
    doc.rect(0, doc.page.height - 8, doc.page.width, 8).fill(blue);
    doc.end();
  });
}
