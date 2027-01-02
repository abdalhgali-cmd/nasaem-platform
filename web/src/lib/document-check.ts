import { API_URL } from "@/lib/api-url";

/**
 * Asks the server whether the photo just chosen is the document asked for.
 * The reason it is not, or null; never an obstacle (offline, busy, a PDF), and
 * the same check runs again on what is sent. Same as the app's document-check.js.
 */
export async function documentProblem(requirementId: string, file: File): Promise<string | null> {
  if (!file.type.startsWith("image/")) return null;
  const body = new FormData();
  body.append("image", file);
  try {
    const response = await fetch(`${API_URL}/application-forms/document-check/${encodeURIComponent(requirementId)}`, { method: "POST", credentials: "include", headers: { "X-Requested-With": "XMLHttpRequest" }, body });
    if (response.status !== 422) return null;
    const payload = await response.json();
    return payload?.code === "DOCUMENT_NOT_ACCEPTED" ? String(payload.message) : null;
  } catch {
    return null;
  }
}
