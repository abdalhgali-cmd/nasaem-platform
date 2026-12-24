import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Page } from "@playwright/test";

// axe-core comes with eslint-config-next; read once, run inside the page.
const source = readFileSync(createRequire(__filename).resolve("axe-core/axe.min.js"), "utf8");

/** WCAG 2.1 A and AA problems on the page as it is now (names, contrast, structure). */
export async function a11yProblems(page: Page): Promise<string[]> {
  // Colours are read once every short transition has ended.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => null))));
  await page.evaluate(source);
  return page.evaluate(async () => {
    const { axe } = window as unknown as { axe: { run: (root: Document, options: object) => Promise<{ violations: { id: string; nodes: { target: string[] }[] }[] }> } };
    const { violations } = await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] });
    return violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
  });
}

/** Whatever is pressed but smaller than 48px (links inside a sentence are text, not buttons). */
export function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => [...document.querySelectorAll<HTMLElement>("a[href], button, select, input:not([type=hidden]), summary")].flatMap((el) => {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (box.width < 3 || style.visibility === "hidden" || (el.matches("a") && style.display === "inline")) return [];
    const hit = (el.matches("input[type=radio], input[type=checkbox], input[type=file]") && el.closest("label")?.getBoundingClientRect()) || box;
    return hit.width < 47.5 || hit.height < 47.5 ? [`${el.tagName}#${el.id} ${Math.round(hit.width)}×${Math.round(hit.height)} «${(el.innerText || el.ariaLabel || "").slice(0, 20)}»`] : [];
  }));
}

/** The reader's own text size (Android and browsers scale the root). */
export const largeText = (page: Page, percent = 200) => page.addStyleTag({ content: `html { font-size: ${percent}% !important; }` });
