// Asks the server, as soon as a photo is chosen, whether it is the document
// that was asked for (backend document-type.js). Resolves to the reason it is
// not, or null. Never an obstacle: offline, busy or a PDF is null, and the
// same check runs again on what is sent.
import { api } from "./api.js";

export async function documentProblem(requirementId, file) {
  if (!requirementId || !file?.type?.startsWith("image/")) return null;
  const body = new FormData();
  body.append("image", file);
  try {
    await api(`/application-forms/document-check/${encodeURIComponent(requirementId)}`, { method: "POST", body, timeoutMs: 60_000 });
    return null;
  } catch (error) {
    return error.code === "DOCUMENT_NOT_ACCEPTED" ? error.message : null;
  }
}
