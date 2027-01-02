// Which services sell tickets that can be changed or cancelled. Free of
// imports: services register while the modules are still loading.
const services = [];
/**
 * definition: {
 *   key, matches(request),
 *   extras?: the after-booking services (after-booking.js) it can offer,
 *   open?(request, now): may the customer ask now (default: always while paid),
 *   terms?(request) → { change, cancel }: the conditions shown before asking,
 *   wholeRequest: a change moves every traveler of the request,
 *   describe(requested) → text, requestSchema (zod, what a change asks for),
 *   prepare?({ request, input, tx }) → { requested } or { refusal },
 *   suggest?({ request, ticketCase }) → amounts to help staff,
 *   onModified?({ tx, request, ticketCase }): moves the booking,
 * }
 */
export function registerTicketService(definition) {
  services.push(Object.freeze(definition));
}
export const ticketService = (request) => services.find((service) => service.matches(request)) || null;
