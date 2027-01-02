import { back } from "../router.js";
import { renderApplicationForm } from "./application-form.js";
import { renderIntakeScreen } from "./intake.js";

// The family visit's request. What it needs and costs is on the page before
// this one; the rules per relation are the server's (backend family-visit/).
export async function renderSaudiFamilyVisitScreen({ bodyEl, params }) {
  const { item } = params;
  if (item.applicationForm) { await renderApplicationForm({ bodyEl, item, onExit: () => back() }); return; }
  await renderIntakeScreen({ bodyEl, setTitle: () => {}, item });
}
