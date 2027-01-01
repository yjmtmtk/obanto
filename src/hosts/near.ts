import { offsetMinutes } from "../common/time.ts";

/**
 * Where Cloudflare can keep a workspace (https://developers.cloudflare.com/durable-objects/reference/data-location/).
 * It is decided when the workspace is first opened, and stays. Without a word of ours it would be wherever that was done, and an
 * AI that does it may run on another continent.
 */
export const PLACES = {
  wnam: "western North America", enam: "eastern North America", sam: "South America", weur: "western Europe", eeur: "eastern Europe", apac: "Asia",
  "apac-ne": "northeast Asia, such as Japan and Korea", "apac-se": "southeast Asia", oc: "Oceania", afr: "Africa", me: "the Middle East",
} as const;
export type Near = keyof typeof PLACES;
export const isNear = (value: unknown): value is Near => typeof value === "string" && Object.hasOwn(PLACES, value);

/** The place for people who live by this time zone, or null when it tells nothing, as UTC. */
export function nearOf(zone: string): Near | null {
  // What a zone was called before, such as Japan, comes out as it is called now.
  const [area, city] = new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone.split("/");
  if (!city) return null;
  // In January and July, the smaller one is without summer time on either half of the earth.
  const hours = Math.min(offsetMinutes(new Date("2027-01-01T12:00:00Z"), zone), offsetMinutes(new Date("2027-07-01T12:00:00Z"), zone)) / 60;
  switch (area) {
    case "America": return hours <= -7 ? "wnam" : "enam";
    case "Atlantic": return hours <= -4 ? "enam" : "weur";
    case "Arctic": case "Europe": return hours >= 2 ? "eeur" : "weur";
    case "Africa": return "afr";
    case "Asia": return hours >= 9 ? "apac-ne" : hours <= 4 ? "me" : "apac";
    case "Indian": return "apac";
    case "Australia": return "oc";
    case "Pacific": return hours < 0 && hours > -11 ? "wnam" : "oc";
    default: return null;
  }
}
