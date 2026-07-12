import type { Job, LocationVerdict, Settings } from "../types";

export type LocationResult = { verdict: LocationVerdict; note?: string };

const norm = (s: string): string => s.toLowerCase().trim();

/**
 * Rank a posting by where it is:
 *   primary   — remote, or in Jeddah / Makkah
 *   secondary — elsewhere in Saudi Arabia (still sent, but tagged so it can be triaged)
 *   drop      — neither
 *
 * A job open in several cities is judged on its best one, so a role listed in
 * both Riyadh and Jeddah is treated as a Jeddah job rather than a Riyadh one.
 */
export function classifyLocation(job: Job, settings: Settings): LocationResult {
  if (job.remote) return { verdict: "primary", note: "Remote" };

  const places =
    job.locations && job.locations.length > 0
      ? job.locations
      : [{ city: job.city, country: job.country }];

  let secondary: LocationResult | null = null;

  for (const place of places) {
    const city = place.city ? norm(place.city) : "";
    const country = place.country ? norm(place.country) : "";

    if (city && settings.primaryCities.some((p) => city.includes(norm(p)))) {
      return { verdict: "primary", note: place.city };
    }

    const inAllowedCountry =
      country !== "" && settings.allowedCountries.some((c) => country.includes(norm(c)));

    // Some boards give a city and no country at all. Recognising the city itself
    // is what stops a Riyadh job with country: null being thrown away as if it
    // were abroad.
    const isKnownLocalCity =
      city !== "" && settings.secondaryCities.some((c) => city.includes(norm(c)));

    if ((inAllowedCountry || isKnownLocalCity) && !secondary) {
      secondary = { verdict: "secondary", note: place.city || place.country };
    }
  }

  return secondary ?? { verdict: "drop" };
}
