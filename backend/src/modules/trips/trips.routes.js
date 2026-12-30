// «رحلاتي» and «وثائقي», for the signed-in account and for the phone verified
// by a code. Read only; both lists start from the owner's own requests.
import prisma from "../../config/database.js";
import { listMyRequests } from "../customer-portal/customer-portal.service.js";
import { listContactRequestsForPhone } from "../contact-request-tracking/contact-request-tracking.service.js";
import { PLACES } from "../whatsapp-bot/dialect.js";
import { requestFiles, tripsOf } from "./trips.js";

const LIMIT = 100;
const requestsOf = async (audience, req) => (audience === "customer" ? (await listMyRequests(req.customer.id, { page: 1, limit: LIMIT, skip: 0 })).data : (await listContactRequestsForPhone(req.trackingPhone)).slice(0, LIMIT));

async function placeNames(trips) {
  const codes = [...new Set(trips.flatMap((trip) => trip.legs.flatMap(({ from, to }) => [from, to])).filter((place) => /^[A-Z]{3}$/.test(place)))];
  const rows = codes.length ? await prisma.airport.findMany({ where: { iataCode: { in: codes } }, select: { iataCode: true, cityAr: true, nameAr: true } }) : [];
  const listed = new Map(rows.map((row) => [row.iataCode, { city: row.cityAr, name: row.nameAr }]));
  // A city the airport directory does not hold yet still has its Arabic name.
  return Object.fromEntries(codes.map((code) => [code, listed.get(code) || (PLACES[code] && { city: PLACES[code].ar, name: null })]).filter(([, place]) => place));
}

export function mountTrips(router, { audience, guards = [] }) {
  router.get("/trips", ...guards, async (req, res, next) => {
    try {
      const trips = tripsOf(await requestsOf(audience, req));
      res.set("Cache-Control", "private, no-store").json({ success: true, data: { trips, places: await placeNames(trips) } });
    } catch (error) { next(error); }
  });
  router.get("/files", ...guards, async (req, res, next) => {
    try {
      res.set("Cache-Control", "private, no-store").json({ success: true, data: (await requestsOf(audience, req)).flatMap(requestFiles) });
    } catch (error) { next(error); }
  });
}
