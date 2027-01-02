// A ticket can be requested independently. For post-visa entry, the server
// supplies the allowed modes; an unpublished service is never opened.
const CHOICES = [
  { mode: "AIR", key: "flight", screen: "flights", label: "طيران", icon: "flight" },
  { mode: "SEA", key: "ferry", screen: "ferries", label: "بحر", icon: "ferry" },
];
export function ticketChoices(services, modes) {
  return CHOICES.filter((row) => !Array.isArray(modes) || modes.includes(row.mode))
    .map((row) => ({ ...row, item: services.find((service) => service.key === row.key)?.item || null }));
}
