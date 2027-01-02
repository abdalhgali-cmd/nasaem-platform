import { expect, type Locator, type Page } from "@playwright/test";

// The customer app asks for a request one step at a time. These helpers walk
// the steps the way a customer does: fill what the step shows, attach its
// files, press «التالي». A step that refuses to move on fails the test with
// the app's own message.

export type StepFile = { name: string; mimeType: string; buffer: Buffer } | string;
const latin = (text: string) => Number(text.replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))));

const intakeBody = (app: Page) => app.locator("#stepBody");
const form = (app: Page) => app.locator("#applicationForm");

/** The current step's key, from either kind of request form. */
export async function currentStep(app: Page) {
  return (await intakeBody(app).or(form(app)).first().getAttribute("data-step", { timeout: 15_000 })) || "";
}
const person = async (app: Page) => Number(await app.locator(".traveler-card[data-traveler]:visible").first().getAttribute("data-traveler", { timeout: 2_000 }).catch(() => "0"));
const errors = (app: Page) => app.locator("#stepErrors:visible, #applicationErrors:visible");
export const expectStep = (app: Page, step: string) => expect(app.locator(`#stepBody[data-step="${step}"], #applicationForm[data-step="${step}"]`)).toBeVisible({ timeout: 15_000 });

/** «التالي», and the next page is really there. */
export async function pressNext(app: Page) {
  const at = async () => `${await currentStep(app)}:${await person(app)}`;
  const before = await at();
  await app.locator("#nextStepBtn").click();
  await expect(async () => {
    if ((await at()) !== before) return;
    const refused = (await errors(app).allInnerTexts()).join(" | ");
    throw new Error(`still at ${before}${refused ? `: ${refused}` : ""}`);
  }).toPass({ timeout: 15_000 });
}
/** Presses «التالي» until `step` (nothing left to fill on the way). */
export async function nextUntil(app: Page, step = "review") {
  for (let page = 0; page < 40 && (await currentStep(app)) !== step; page += 1) await pressNext(app);
  await expectStep(app, step);
}
/** Goes back page by page to `step` with the app's own «رجوع». */
export async function backTo(app: Page, step: string) {
  for (let page = 0; page < 40 && (await currentStep(app)) !== step; page += 1) await app.locator("#prevStepBtn").click();
  await expectStep(app, step);
}

async function setCount(app: Page, count: number) {
  const value = app.locator("#countValue");
  if (!(await value.isVisible())) return;
  for (let now = latin(await value.innerText()); now < count; now += 1) {
    await app.locator('[data-count="1"]').click();
    await expect.poll(async () => latin(await value.innerText())).toBe(now + 1);
  }
}

/** The agency's own questions on this step (whatever the back-office configured). */
async function answerQuestions(app: Page, answers: Record<string, string>) {
  const fields = app.locator("#answersSection [data-req]:visible");
  for (let i = 0; i < (await fields.count()); i += 1) {
    const field = fields.nth(i);
    const wanted = answers[(await field.getAttribute("data-req")) || ""];
    const select = field.locator("select");
    if (await select.count()) {
      const options = await select.locator("option").evaluateAll((els) => els.map((el) => (el as HTMLOptionElement).value).filter(Boolean));
      if (options.length) await select.selectOption(wanted || options[0]);
      continue;
    }
    const input = field.locator("input");
    const type = (await input.getAttribute("type")) || "text";
    await input.fill(wanted || (type === "date" ? "2030-01-15" : type === "number" ? "5" : "E2E-12345"));
  }
}

/** One file per document of this page, one at a time, as a customer picks them. */
export async function attachIntakeFiles(app: Page, file: StepFile) {
  const keys = await app.locator(".slot:visible:not(.slot-ok)").evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.slot || ""));
  for (const key of keys) {
    // The camera and the gallery are both offered; the last one is the gallery.
    await app.locator(`[data-slot-input="${key}"]`).last().setInputFiles(file);
    await expect(app.locator(`.slot.slot-ok[data-slot="${key}"]`)).toBeVisible({ timeout: 15_000 });
  }
  return keys;
}

export type IntakeOptions = {
  name: string;
  phone: string;
  travelers: string[];
  /** Attached to every document; without it no file is picked. */
  file?: StepFile;
  /** Extra or different values by field name, e.g. { preferredTravelDate }. */
  values?: Record<string, string>;
  answers?: Record<string, string>;
  /** Called on every page once its fields are filled and before «التالي». */
  onPage?: (step: string, person: number) => Promise<void>;
  /** Stops on this step, before filling it. */
  until?: string;
};

/** Umrah, Egypt and the other checklist services, up to the review. */
export async function fillIntake(app: Page, { name, phone, travelers, file, values = {}, answers = {}, onPage, until = "review" }: IntakeOptions) {
  await expect(intakeBody(app)).toBeVisible({ timeout: 15_000 });
  const nextYear = new Date().getFullYear() + 1;
  const fields: Record<string, string> = {
    name, phone, guarantorPhone: "+966501234567", entryPort: "أرقين",
    g_name_0: "ضامن تجريبي", g_iqama_0: `2${String(Date.now()).slice(-9)}`, g_expiry_0: `${nextYear}-12-31`,
  };
  travelers.forEach((traveler, index) => Object.assign(fields, { [`t_name_${index}`]: traveler, [`t_passport_${index}`]: `SYNTH${index + 1}${String(Date.now()).slice(-4)}`, [`t_birth_${index}`]: "1990-01-01" }));
  Object.assign(fields, values);
  const documents: string[] = [];
  for (let page = 0; page < 60; page += 1) {
    const step = await currentStep(app);
    if (step === until || step === "review") break;
    if (step === "count") await setCount(app, travelers.length);
    if (await app.locator("#answersSection").isVisible()) await answerQuestions(app, answers);
    const names = await intakeBody(app).locator("input:visible, select:visible, textarea:visible").evaluateAll((els) => els.map((el) => (el as HTMLInputElement).name));
    for (const field of names) if (fields[field] !== undefined) await app.fill(`#stepBody [name="${field}"]`, fields[field]);
    if (file) documents.push(...(await attachIntakeFiles(app, file)));
    await onPage?.(step, await person(app));
    await pressNext(app);
  }
  await expectStep(app, until);
  return documents;
}

/** One file per document listed on the application's documents page. */
export async function attachApplicationFiles(app: Page, file: StepFile) {
  await expectStep(app, "documents");
  await expect(app.locator("[data-slot]").first()).toBeAttached({ timeout: 15_000 });
  const keys = await app.locator("[data-slot]").evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.slot || ""));
  for (const [index, key] of keys.entries()) {
    await app.locator(`[data-slot="${key}"]`).setInputFiles(file);
    await expect(app.locator(".slot.slot-ok")).toHaveCount(index + 1, { timeout: 15_000 });
  }
  return keys.length;
}

export type ApplicationOptions = {
  name: string;
  phone: string;
  travelers: string[];
  file?: StepFile;
  /** The first page: what the request is about. */
  choice?: () => Promise<void>;
  /** Each traveler's own fields beyond the name, passport, birth date and nationality. */
  traveler?: (index: number) => Promise<void>;
  /** Instead of `file`: attaches by hand on the documents page. */
  documents?: () => Promise<void>;
  until?: string;
};

/** The forms the server describes (countries, family visit, ferry, flight), up to the review. */
export async function fillApplication(app: Page, { name, phone, travelers, file, choice, traveler, documents, until = "review" }: ApplicationOptions) {
  await expect(form(app)).toBeVisible({ timeout: 15_000 });
  let attached = 0;
  for (let page = 0; page < 60; page += 1) {
    const step = await currentStep(app);
    if (step === until || step === "review") break;
    if (step === "choice") {
      await choice?.();
      await setCount(app, travelers.length);
    } else if (step === "travelers") {
      const index = await person(app);
      const basics: Record<string, string> = { fullName: travelers[index], passportNo: `SYN${index}${String(Date.now()).slice(-6)}`, birthDate: "1990-01-01", nationality: "سوداني" };
      for (const [key, value] of Object.entries(basics)) {
        const input = app.locator(`[name="t${index}.${key}"]`);
        if (await input.count()) await input.fill(value);
      }
      await traveler?.(index);
    } else if (step === "documents") {
      if (documents) await documents();
      else if (file) attached = await attachApplicationFiles(app, file);
    } else if (step === "contact") {
      await app.fill('[name="name"]', name);
      await app.fill('[name="phone"]', phone);
    }
    await pressNext(app);
  }
  await expectStep(app, until);
  return attached;
}

/** The sailing of this day (YYYY-MM-DD) on the ferry calendar, in the app or on the website. */
export async function pickSailing(form: Locator, day: string) {
  const cell = form.locator(`button.nx-cal-day[data-cal="${day}"]`);
  await form.locator(".nx-cal").waitFor({ timeout: 15_000 });
  for (let i = 0; i < 12 && !(await cell.count()); i += 1) await form.getByRole("button", { name: "الشهر التالي" }).click();
  await cell.click();
  await form.getByRole("radio", { name: new RegExp(day) }).first().check();
}

// ---- the ways in from the home screen

/** First launch shows the welcome; the guest choice is remembered afterwards. */
export async function openAppHome(app: Page, url = "/index.html") {
  await app.goto(url);
  const guest = app.locator("#continueAsGuest");
  await guest.or(app.locator(".hc-top")).first().waitFor({ timeout: 15_000 });
  if (await guest.isVisible().catch(() => false)) await guest.click();
  await expect(app.locator(".hc-top")).toBeVisible();
}
export const VISA_KEYS = ["egypt", "ethiopia", "uganda", "south-sudan", "family"];
export const EIGHT_KEYS = ["umrah", ...VISA_KEYS, "ferry", "flight"];
/** The four doors of the home screen; the five visas and approvals are behind «التأشيرات». */
export async function pressHomeService(app: Page, key: string) {
  const visa = VISA_KEYS.includes(key);
  await app.locator(`#homeServices [data-service="${visa ? "visas" : key}"]`).click();
  if (visa) await app.locator(`#visaServices [data-service="${key}"]`).click({ timeout: 15_000 });
}
/** One of the eight services on the home screen: opens what it needs, its fees and how it is delivered. */
export async function openHomeService(app: Page, key: string) {
  await pressHomeService(app, key);
  await expect(app.locator("#startRequestBtn")).toBeVisible({ timeout: 15_000 });
}
/** A service outside the eight (hotels, travel packages, Tasheel, …). */
export async function openDirectoryService(app: Page, id: string) {
  await app.locator("#homeAllServicesBtn").click();
  await app.locator(`.svc-card[data-id="${id}"]`).click({ timeout: 15_000 });
}
/** Umrah up to its first question, «تأشيرة فقط أم برنامج عمرة؟». */
export async function openUmrah(app: Page) {
  await pressHomeService(app, "umrah");
  await app.locator("#startRequestBtn").click();
}
/** Picks a package; with one bookable package the app has already picked it. */
export async function chooseUmrahPackage(app: Page, id: string) {
  const card = app.locator(`.package-card[data-id="${id}"]`);
  await expect(card).toHaveAttribute("aria-checked", /true|false/, { timeout: 15_000 });
  if ((await card.getAttribute("aria-checked")) !== "true") await card.click();
  await expect(card).toHaveAttribute("aria-checked", "true");
}
/** Egypt from home, with this entry method. */
export async function chooseEgypt(app: Page, code: string) {
  await openHomeService(app, "egypt");
  await app.locator("#startRequestBtn").click();
  const card = app.locator(`.variant-card[data-code="${code}"]`);
  await expect(card).toHaveAttribute("aria-checked", /true|false/, { timeout: 15_000 });
  if ((await card.getAttribute("aria-checked")) !== "true") await card.click();
  await expect(card).toHaveAttribute("aria-checked", "true");
}

// ---- the website's step-by-step forms (one [data-flow-step] at a time)
export const webFlow = (page: Page) => page.locator("[data-flow-step]").first();
/** «التالي» on the website, and the next page is really there. */
export async function webNext(page: Page) {
  const at = async () => `${await webFlow(page).getAttribute("data-flow-step")}:${await page.locator("[data-traveler]").first().getAttribute("data-traveler", { timeout: 500 }).catch(() => "")}`;
  const before = await at();
  await webFlow(page).getByRole("button", { name: /^التالي/ }).click();
  await expect(async () => {
    if ((await at()) !== before) return;
    throw new Error(`still at ${before}: ${(await page.getByTestId("step-problems").allInnerTexts()).join(" | ")}`);
  }).toPass({ timeout: 15_000 });
}
export async function webNextUntil(page: Page, step: string) {
  for (let i = 0; i < 40 && (await webFlow(page).getAttribute("data-flow-step")) !== step; i += 1) await webNext(page);
  await expect(webFlow(page)).toHaveAttribute("data-flow-step", step, { timeout: 15_000 });
}
/** The number of people, with the two large buttons. */
export async function webCount(page: Page, count: number) {
  const value = page.getByTestId("count-value");
  for (let now = latin(await value.innerText()); now < count; now += 1) {
    await page.getByRole("button", { name: "أكثر", exact: true }).click();
    await expect.poll(async () => latin(await value.innerText())).toBe(now + 1);
  }
}
