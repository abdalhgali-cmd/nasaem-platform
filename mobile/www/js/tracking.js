// A second, independent session on top of the customer-account one: price
// approval, payment-receipt upload and the Egypt travel/circular follow-up
// live under the backend's /api/tracking routes (contact-request-tracking
// module), which authenticate by phone + WhatsApp OTP rather than the
// account password — the same mechanism a guest who never created an
// account uses. A logged-in customer still has to pass this phone check
// once per request to reach those specific actions; this module makes that
// a short in-place step instead of a dead end.
import { api, apiUpload } from "./api.js";
import { receiptFormData } from "./payment-receipt.js";
import { secureGet, secureSet, secureRemove, migrateLegacyPreference } from "./secure-store.js";

const TRACKING_TOKEN_KEY = "tracking.token";
const LEGACY_TRACKING_TOKEN_KEY = "nasaem.tracking.token"; // Capacitor Preferences, before secure storage
let cachedToken = null;
let loaded = false;

async function getTrackingToken() {
  if (loaded) return cachedToken;
  await migrateLegacyPreference(LEGACY_TRACKING_TOKEN_KEY, TRACKING_TOKEN_KEY);
  cachedToken = await secureGet(TRACKING_TOKEN_KEY);
  loaded = true;
  return cachedToken;
}

// Called by auth.js on logout / session end (it wipes secure storage itself):
// the next customer on this device must not inherit this phone session.
export function forgetTrackingSession() {
  cachedToken = null;
  loaded = true;
}

export async function hasTrackingSession() {
  return Boolean(await getTrackingToken());
}

export async function requestTrackingCode(phone) {
  return api("/tracking/request-code", { method: "POST", body: JSON.stringify({ phone }) });
}

export async function verifyTrackingCode(phone, code) {
  const res = await api("/tracking/verify-code", { method: "POST", body: JSON.stringify({ phone, code }) });
  cachedToken = res.data?.token || null;
  loaded = true;
  if (cachedToken) await secureSet(TRACKING_TOKEN_KEY, cachedToken);
  return res;
}

export async function clearTrackingSession() {
  cachedToken = null;
  loaded = true;
  await secureRemove(TRACKING_TOKEN_KEY);
}

// Always carries an Authorization key so api.js never substitutes the
// customer account token on tracking routes.
export async function trackingHeaders() {
  const token = await getTrackingToken();
  return { Authorization: token ? `Bearer ${token}` : "" };
}

// invoiceVersion: the version of the price displayed to the customer
// (request.invoice.version). The server refuses the decision, in Arabic, if
// it is missing or the agency revised the price meanwhile.
export async function approveInvoice(requestId, invoiceVersion) {
  return api(`/tracking/requests/${requestId}/invoice/approve`, { method: "POST", headers: { ...(await trackingHeaders()), "Content-Type": "application/json" }, body: JSON.stringify({ invoiceVersion }) });
}

export async function rejectInvoice(requestId, invoiceVersion) {
  return api(`/tracking/requests/${requestId}/invoice/reject`, { method: "POST", headers: { ...(await trackingHeaders()), "Content-Type": "application/json" }, body: JSON.stringify({ invoiceVersion }) });
}

export async function getPaymentAccounts(currency) {
  return api(`/tracking/payment-accounts?currency=${encodeURIComponent(currency || "SAR")}`, { headers: await trackingHeaders() });
}

export async function markTransferSent(requestId) {
  return api(`/tracking/requests/${requestId}/mark-transfer-sent`, { method: "POST", headers: await trackingHeaders() });
}

export async function requestUmrahTickets(requestId, mode) {
  return api(`/tracking/requests/${requestId}/umrah/tickets`, { method: "POST", headers: { ...(await trackingHeaders()), "Content-Type": "application/json" }, body: JSON.stringify(mode ? { mode } : {}) });
}

export async function selectOffer(requestId, offerId) {
  return api(`/tracking/requests/${requestId}/offers/${offerId}/select`, { method: "POST", headers: await trackingHeaders() });
}

// `settlement`: the account the customer transferred to and the invoice
// version shown (checked again by the server).
export async function uploadPaymentReceipt(requestId, file, onProgress, settlement = {}) {
  const form = receiptFormData(file, { ...settlement, label: "إثبات الدفع" });
  return trackingUpload(`/tracking/requests/${requestId}/payment-receipt`, form, onProgress);
}

export async function confirmPaymentRate(requestId, body) {
  return api(`/tracking/requests/${requestId}/payment-rate`, { method: "POST", headers: { ...(await trackingHeaders()), "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

export async function uploadDocument(requestId, form, onProgress) {
  return trackingUpload(`/tracking/requests/${requestId}/documents`, form, onProgress);
}

export async function saveEgyptTravelPlan(requestId, { entryMode, bookingStatus, entryDate, entryPort, ...flightDetails }, file, onProgress) {
  const form = new FormData();
  // A variant request has no entry method to send (the variant is it).
  if (entryMode) form.set("entryMode", entryMode);
  if (entryPort) form.set("entryPort", entryPort);
  form.set("bookingStatus", bookingStatus);
  form.set("entryDate", entryDate);
  for (const [key, value] of Object.entries(flightDetails)) if (value) form.set(key, value);
  if (file) form.append("file", file);
  return trackingUpload(`/tracking/requests/${requestId}/egypt-travel-plan`, form, onProgress);
}

// Egypt: «book my flight through Nasaem» (REQUEST | BOOKED | LATER).
export async function recordFlightChoice(requestId, choice) {
  return api(`/tracking/requests/${requestId}/egypt/flight`, { method: "POST", headers: { ...(await trackingHeaders()), "Content-Type": "application/json" }, body: JSON.stringify({ choice }) });
}

async function trackingPost(requestId, path, body = {}) {
  return api(`/tracking/requests/${requestId}/${path}`, { method: "POST", headers: { ...(await trackingHeaders()), "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

// Egypt: the paid emergency circular ({ acceptedTotal, acceptedCurrency,
// acceptFee }) or, when the time is too short, the agency's review ({ review }).
export const requestEgyptEmergency = (requestId, body) => trackingPost(requestId, "egypt/emergency", body);
export const requestApplicationTicket = (requestId, mode) => trackingPost(requestId, "application/ticket", { mode });
// Family visit (backend family-visit.routes.js).
export const familyVisit = (requestId, path, body) => trackingPost(requestId, `family-visit/${path}`, body);
export async function uploadSupportingDocument(requestId, documentId, file) {
  const form = new FormData();
  form.set("file", file);
  return trackingUpload(`/tracking/requests/${requestId}/family-visit/documents/${encodeURIComponent(documentId)}`, form);
}
// The flight reservation (backend flight-reservations/).
export const flightAction = (requestId, path, body) => trackingPost(requestId, `flight/${path}`, body);
export const flightAlternatives = async (requestId) => api(`/tracking/requests/${requestId}/flight/alternatives`, { headers: await trackingHeaders() });
// Ticket changes and cancellations (backend ticket-cases/).
export const ticketCase = (requestId, path, body) => trackingPost(requestId, `ticket-cases${path}`, body);
// «تسريع الطلب» (backend request-expedite/).
export const requestExpedite = (requestId) => trackingPost(requestId, "expedite");
// Change requests (backend service-changes/).
export const requestChange = (requestId, body) => trackingPost(requestId, "changes", body);
export const cancelChange = (requestId, changeId) => trackingPost(requestId, `changes/${encodeURIComponent(changeId)}/cancel`);

async function trackingUpload(path, form, onProgress) {
  return apiUpload(path, form, onProgress, await trackingHeaders());
}

// ---- Guest tracking (no account): list requests for the verified phone ----

let prefillPhone = "";
let lastList = null;

// The confirmation screen hands the submitted phone to the Track screen.
export function setTrackingPrefill(phone) {
  prefillPhone = String(phone || "");
}
export function takeTrackingPrefill() {
  const value = prefillPhone;
  prefillPhone = "";
  return value;
}

// The phone this device verified (read from the token, display only).
export async function getTrackedPhone() {
  const token = await getTrackingToken();
  if (!token) return null;
  try {
    const part = token.split(".")[1];
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    return JSON.parse(json).sub || null;
  } catch {
    return null;
  }
}

// Requests whose phone was verified on this device. Throws ApiError (401 when
// the tracking session ended, so the caller can ask for a new code).
export async function listTrackedRequests() {
  const res = await api("/tracking/requests", { headers: await trackingHeaders() });
  lastList = res.data || [];
  return lastList;
}

export function trackedRequestFromCache(id) {
  return lastList?.find((request) => request.id === id) || null;
}

// Files of a tracked request, through the ownership-checked routes.
export async function fetchTrackedFile(path) {
  const { CONFIG } = await import("./config.js");
  const response = await fetch(`${CONFIG.apiBaseUrl}${path}`, { credentials: "include", headers: await trackingHeaders() });
  if (!response.ok) throw new Error("تعذر فتح الملف");
  return response.blob();
}
