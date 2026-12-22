// Deterministic flight-disruption entitlement engine (browser port).
//
// A line-by-line port of engine/rules.py from Hold the Line
// (https://github.com/leesm9840/hold-the-line). The language model never computes an amount:
// it collects facts and calls assess(). Every finding carries the legal source it rests on.
// tests/parity.test.mjs runs this file and the Python original on the same generated trips and
// requires identical output.
//
// Regimes: EU Regulation 261/2004, UK retained 261/2004, US DOT automatic refund
// (14 CFR 260.2), Canada APPR (SOR/2019-150).
// Regulation (EU) 2026/2202: in force 22 Oct 2026, applies 12 months later. Flights from
// EU2026_2202_APPLIES keep the unchanged 250/400/600 EUR amounts and get a caveat, because
// the new claim rules are not modelled.
// Not modelled: care and assistance (meals, hotels), baggage, codeshare edge cases.

export const ENGINE_VERSION = "2026-12-22";

export const EU261_COUNTRIES = new Set([
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV",
  "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE",
  "IS", "LI", "NO", "CH",
  // Outermost regions where the Treaty applies, listed under their own ISO codes in the
  // airport data: Reunion, Guadeloupe, Martinique, French Guiana, Mayotte, Saint-Martin; and Aland.
  "RE", "GP", "MQ", "GF", "YT", "MF", "AX",
]);

export const CARRIER_REGION = {
  LH: "EU", AF: "EU", KL: "EU", IB: "EU", AZ: "EU", SK: "EU", AY: "EU", LX: "EU",
  OS: "EU", SN: "EU", TP: "EU", FR: "EU", U2: "EU", W6: "EU", VY: "EU", EI: "EU",
  DY: "EU", LO: "EU", A3: "EU", EW: "EU", EC: "EU",
  BA: "UK", VS: "UK", LS: "UK", BY: "UK", LM: "UK",
  AC: "CA", WS: "CA", PD: "CA", TS: "CA", F8: "CA",
  AA: "US", DL: "US", UA: "US", WN: "US", B6: "US", AS: "US", NK: "US", F9: "US",
  KE: "KR", OZ: "KR", "7C": "KR", LJ: "KR", TW: "KR",
};

// APPR "large carrier": at least 2 million passengers worldwide in each of the two preceding years.
export const APPR_LARGE = new Set(["AC", "WS", "PD", "TS", "F8", "AA", "DL", "UA", "WN", "B6", "AS", "LH",
  "AF", "KL", "BA", "VS", "KE", "OZ", "IB", "LX", "SK"]);

export const EU2026_2202_APPLIES = "2027-10-22";

// Approximate EUR value of one unit, used ONLY to order findings in different currencies.
const APPROX_EUR = { EUR: 1.0, GBP: 1.17, USD: 0.92, CAD: 0.66 };

let AIRPORTS = null;

/** Load the airport table: an object {IATA: [name, lat, lon, country, city]}. */
export function setAirports(table) {
  AIRPORTS = table;
}

export function hasAirports() {
  return AIRPORTS !== null;
}

export function airport(code) {
  if (!AIRPORTS) throw new Error("airport table not loaded");
  const c = String(code || "").toUpperCase();
  const r = Object.prototype.hasOwnProperty.call(AIRPORTS, c) ? AIRPORTS[c] : null;
  if (!r) throw new Error(`unknown airport code ${code}`);
  return { iata: c, name: r[0], lat: r[1], lon: r[2], country: r[3], city: r[4] };
}

const rad = (x) => (x * Math.PI) / 180;

/** Great-circle distance (haversine, mean Earth radius 6371.0 km). */
export function greatCircleKm(a, b) {
  const p = airport(a), q = airport(b);
  const la1 = rad(p.lat), lo1 = rad(p.lon), la2 = rad(q.lat), lo2 = rad(q.lon);
  const h = Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin((lo2 - lo1) / 2) ** 2;
  return 2 * 6371.0 * Math.asin(Math.sqrt(h));
}

const DEFAULTS = {
  arrival_delay_min: 0, departure_shift_min: 0, notice_days: null, rerouted: false,
  reroute_depart_early_min: 0, accepted_alternative: false, extraordinary: null,
  within_control: null, voluntary: false, fare_paid: null, currency: "", flight_date: null,
};

export const EVENTS = ["delay", "cancellation", "denied_boarding", "schedule_change"];

/** Fill defaults and check the types, so bad input is refused instead of guessed. */
export function normalizeTrip(input) {
  const t = { ...DEFAULTS, ...(input || {}) };
  for (const k of ["origin", "destination", "carrier"]) {
    if (typeof t[k] !== "string" || !t[k].trim()) return { ok: false, reason: `${k} is required` };
    t[k] = t[k].trim().toUpperCase();
  }
  if (!EVENTS.includes(t.event)) return { ok: false, reason: `event must be one of ${EVENTS.join(", ")}` };
  for (const k of ["arrival_delay_min", "departure_shift_min", "reroute_depart_early_min"]) {
    if (!Number.isInteger(t[k]) || t[k] < 0) return { ok: false, reason: `${k} must be a whole number of minutes, 0 or more` };
  }
  if (t.notice_days !== null && (!Number.isInteger(t.notice_days) || t.notice_days < 0)) {
    return { ok: false, reason: "notice_days must be a whole number of days, or null if unknown" };
  }
  for (const k of ["rerouted", "accepted_alternative", "voluntary"]) {
    if (typeof t[k] !== "boolean") return { ok: false, reason: `${k} must be true or false` };
  }
  for (const k of ["extraordinary", "within_control"]) {
    if (t[k] !== null && typeof t[k] !== "boolean") return { ok: false, reason: `${k} must be true, false or null` };
  }
  if (t.fare_paid !== null && (typeof t.fare_paid !== "number" || !(t.fare_paid >= 0))) {
    return { ok: false, reason: "fare_paid must be a number, or null if unknown" };
  }
  if (t.flight_date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(String(t.flight_date))) {
    return { ok: false, reason: "flight_date must be YYYY-MM-DD, or null" };
  }
  if (typeof t.currency !== "string") return { ok: false, reason: "currency must be text" };
  for (const k of ["origin", "destination"]) {
    try { airport(t[k]); } catch { return { ok: false, reason: `unknown airport code ${t[k]}` }; }
  }
  return { ok: true, trip: t };
}

function finding(regime, extra = {}) {
  return { regime, applies: false, kind: "", amount: null, currency: "", reasons: [], sources: [], caveats: [], ...extra };
}

function region(country) {
  if (EU261_COUNTRIES.has(country)) return "EU";
  if (country === "GB") return "UK";
  return country;
}

export function euBand(km, intra) {
  if (km <= 1500) return 1;
  if (intra || km <= 3500) return 2;
  return 3;
}

function refundRight(trip) {
  if (trip.event === "cancellation" || trip.event === "denied_boarding") return !trip.rerouted;
  return trip.event === "delay" && trip.arrival_delay_min >= 300;
}

function euRefund(f, trip, cur) {
  f.kind = "refund";
  f.currency = trip.currency || cur;
  f.amount = trip.fare_paid;
  f.reasons.push("you can still choose a full refund of the ticket instead of travelling");
  f.sources.push("Art. 8(1)(a)" + (trip.event === "delay" ? " with Art. 6(1)(iii)" : ""));
  return f;
}

function none(f, cur) {
  f.kind = "none"; f.amount = 0; f.currency = cur;
  return f;
}

function euLike(trip, regime) {
  const o = airport(trip.origin), d = airport(trip.destination);
  const ro = region(o.country), rd = region(d.country);
  const carrier = CARRIER_REGION[trip.carrier.toUpperCase()] ?? null;
  let amounts, cur, srcScope, inScope, intra, srcAmt;
  if (regime === "EU261") {
    amounts = { 1: 250, 2: 400, 3: 600 }; cur = "EUR";
    srcScope = "Regulation (EC) 261/2004 Art. 3(1)";
    inScope = ro === "EU" || (rd === "EU" && carrier === "EU");
    intra = ro === "EU" && rd === "EU";
    srcAmt = "Regulation (EC) 261/2004 Art. 7(1)";
  } else {
    amounts = { 1: 220, 2: 350, 3: 520 }; cur = "GBP";
    srcScope = "UK Regulation 261/2004 (retained) Art. 3(1)";
    inScope = ro === "UK" || (rd === "UK" && (carrier === "UK" || carrier === "EU")) || (rd === "EU" && carrier === "UK");
    intra = false;
    srcAmt = "UK Regulation 261/2004 (retained) Art. 7(1)";
  }
  const f = finding(regime, { applies: inScope });
  if (!inScope) {
    f.reasons.push(`${trip.origin}->${trip.destination} on ${trip.carrier} is outside ${regime} scope`);
    f.sources.push(srcScope);
    return f;
  }
  if (regime === "EU261" && trip.flight_date && trip.flight_date >= EU2026_2202_APPLIES) {
    f.caveats.push("Regulation (EU) 2026/2202 may apply to this flight. Amounts and the 3-hour rule are "
      + "reported unchanged, but claim deadlines and procedures changed and are not checked here.");
    f.sources.push("Regulation (EU) 2026/2202 Art. 3");
  }
  const km = greatCircleKm(trip.origin, trip.destination);
  const band = euBand(km, intra);
  const full = amounts[band];
  f.sources.push(srcScope, srcAmt);
  f.reasons.push(`distance ${km.toFixed(0)} km -> band ${band} (${intra ? "intra-EU " : ""}${full} ${cur})`);
  if (trip.extraordinary) {
    f.reasons.push("airline cites extraordinary circumstances: no compensation if it can prove them");
    f.sources.push("Art. 5(3)");
    f.caveats.push("The burden of proof is on the airline; ask for the specific cause in writing.");
    if (refundRight(trip)) return euRefund(f, trip, cur);
    return none(f, cur);
  }
  const reduceLimit = { 1: 120, 2: 180, 3: 240 }[band];
  if (trip.event === "delay") {
    if (trip.arrival_delay_min < 180) {
      none(f, cur);
      f.reasons.push(`arrival delay ${trip.arrival_delay_min} min < 3 h: no compensation`);
      f.sources.push("CJEU C-402/07 Sturgeon (3-hour rule)");
      return f;
    }
    let amt = full;
    if (band === 3 && trip.arrival_delay_min < 240) {
      amt = full / 2;
      f.reasons.push("long-haul delay of 3-4 h: compensation may be halved");
      f.sources.push("Art. 7(2)(c) as applied in Sturgeon");
    } else {
      f.sources.push("CJEU C-402/07 Sturgeon (3-hour rule)");
    }
    f.kind = "compensation"; f.amount = amt; f.currency = cur;
    f.reasons.push(`arrival delay ${trip.arrival_delay_min} min >= 3 h`);
    return f;
  }
  if (trip.event === "cancellation") {
    const n = trip.notice_days;
    if (n !== null && n >= 14) {
      f.reasons.push(`informed ${n} days before departure (>= 14): no compensation`);
      f.sources.push("Art. 5(1)(c)(i)");
      if (refundRight(trip)) return euRefund(f, trip, cur);
      return none(f, cur);
    }
    if (n !== null && trip.rerouted) {
      const early = trip.reroute_depart_early_min, late = trip.arrival_delay_min;
      if (n >= 7 && n <= 13 && early <= 120 && late < 240) {
        none(f, cur);
        f.reasons.push("informed 7-13 days ahead and re-routed within 2 h earlier / under 4 h later");
        f.sources.push("Art. 5(1)(c)(ii)");
        return f;
      }
      if (n < 7 && early <= 60 && late < 120) {
        none(f, cur);
        f.reasons.push("informed under 7 days ahead and re-routed within 1 h earlier / under 2 h later");
        f.sources.push("Art. 5(1)(c)(iii)");
        return f;
      }
    }
    let amt = full;
    if (trip.rerouted && trip.arrival_delay_min <= reduceLimit) {
      amt = full / 2;
      f.reasons.push(`re-routed and arrived within ${Math.floor(reduceLimit / 60)} h of schedule: airline may halve`);
      f.sources.push("Art. 7(2)");
    }
    f.kind = "compensation"; f.amount = amt; f.currency = cur;
    f.sources.push("Art. 5(1)(c)");
    if (n === null) f.caveats.push("Assumed notice under 14 days; confirm when the airline told you.");
    return f;
  }
  if (trip.event === "denied_boarding") {
    if (trip.voluntary) {
      none(f, cur);
      f.reasons.push("volunteers get the benefits they agree with the airline, not fixed compensation");
      f.sources.push("Art. 4(1)");
      return f;
    }
    let amt = full;
    if (trip.rerouted && trip.arrival_delay_min <= reduceLimit) {
      amt = full / 2;
      f.sources.push("Art. 7(2)");
    }
    f.kind = "compensation"; f.amount = amt; f.currency = cur;
    f.sources.push("Art. 4(3)");
    return f;
  }
  none(f, cur);
  f.reasons.push(`event '${trip.event}' not covered by ${regime} compensation in this version`);
  return f;
}

function dot(trip) {
  const o = airport(trip.origin), d = airport(trip.destination);
  const f = finding("US_DOT");
  f.applies = o.country === "US" || d.country === "US";
  const src = "14 CFR 260.2 'significantly delayed or changed flight'";
  if (!f.applies) {
    f.reasons.push("no US airport in the itinerary");
    return f;
  }
  const domestic = o.country === "US" && d.country === "US";
  const limit = domestic ? 180 : 360;
  let sig = false;
  if (trip.event === "cancellation") {
    sig = true;
    f.reasons.push("flight cancelled by the carrier");
    f.sources.push("14 CFR 260.2 'cancelled flight'");
  } else if (trip.arrival_delay_min >= limit) {
    sig = true;
    f.reasons.push(`arrival ${trip.arrival_delay_min} min late >= ${Math.floor(limit / 60)} h (${domestic ? "domestic" : "international"})`);
    f.sources.push(src);
  } else if (trip.departure_shift_min >= limit) {
    sig = true;
    f.reasons.push(`departure moved ${trip.departure_shift_min} min earlier >= ${Math.floor(limit / 60)} h`);
    f.sources.push(src);
  }
  if (!sig) {
    f.kind = "none";
    f.reasons.push(`change below the ${Math.floor(limit / 60)} h threshold: no automatic refund`);
    f.sources.push(src);
    return f;
  }
  if (trip.accepted_alternative || (trip.event === "cancellation" && trip.rerouted)) {
    f.kind = "none";
    f.reasons.push("you accepted the alternative flight or credit, so no automatic refund");
    f.sources.push("14 CFR 260.2 'automatic refund'");
    return f;
  }
  f.kind = "refund";
  f.amount = trip.fare_paid;
  f.currency = trip.currency || "USD";
  f.reasons.push("decline the alternative and you are owed a full refund of the fare and fees, automatically");
  f.sources.push("14 CFR 260.2 'automatic refund', 'prompt refund' (7 business days card / 20 days other)");
  f.caveats.push("The US gives refunds, not fixed cash compensation, for delays.");
  return f;
}

function appr(trip) {
  const o = airport(trip.origin), d = airport(trip.destination);
  const f = finding("CA_APPR", { currency: "CAD" });
  f.applies = o.country === "CA" || d.country === "CA";
  if (!f.applies) {
    f.reasons.push("no Canadian airport in the itinerary");
    return f;
  }
  const large = APPR_LARGE.has(trip.carrier.toUpperCase());
  f.sources.push("SOR/2019-150 (Air Passenger Protection Regulations)");
  const h = trip.arrival_delay_min / 60;
  if (trip.event === "denied_boarding" && !trip.voluntary && trip.within_control !== false) {
    const amt = h < 6 ? 900 : h < 9 ? 1800 : 2400;
    f.kind = "compensation"; f.amount = amt;
    f.reasons.push(`involuntary denied boarding, arrival ${h.toFixed(1)} h late`);
    return f;
  }
  if (trip.event === "delay" || trip.event === "cancellation") {
    if (trip.within_control !== true) {
      f.kind = "none"; f.amount = 0;
      f.reasons.push("compensation only for disruptions within the carrier's control and not required for safety");
      f.caveats.push("Ask the airline which APPR category it assigned and why.");
      return f;
    }
    if (trip.notice_days !== null && trip.notice_days > 14) {
      f.kind = "none"; f.amount = 0;
      f.reasons.push("notified more than 14 days before departure");
      return f;
    }
    if (h < 3) {
      f.kind = "none"; f.amount = 0;
      f.reasons.push(`arrival delay ${h.toFixed(1)} h < 3 h`);
      return f;
    }
    const table = large ? [400, 700, 1000] : [125, 250, 500];
    const amt = h < 6 ? table[0] : h < 9 ? table[1] : table[2];
    f.kind = "compensation"; f.amount = amt;
    f.reasons.push(`${large ? "large" : "small"} carrier, arrival ${h.toFixed(1)} h late`);
    return f;
  }
  f.kind = "none"; f.amount = 0;
  return f;
}

const valueEur = (x) => (x.amount || 0) * (APPROX_EUR[x.currency || "EUR"] ?? 1.0);
const kindRank = (k) => ({ compensation: 0, refund: 1 })[k] ?? 2;

/** All regimes that apply, strongest first. Same order as the Python engine. */
export function assess(trip) {
  const out = [euLike(trip, "EU261"), euLike(trip, "UK261"), dot(trip), appr(trip)].filter((x) => x.applies);
  out.sort((a, b) => {
    const na = a.kind === "none" ? 1 : 0, nb = b.kind === "none" ? 1 : 0;
    if (na !== nb) return na - nb;
    const va = -valueEur(a), vb = -valueEur(b);
    if (va !== vb) return va < vb ? -1 : 1;
    return kindRank(a.kind) - kindRank(b.kind);
  });
  return out;
}
