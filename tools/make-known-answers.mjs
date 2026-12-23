// Writes known-answers.json from the lab's own flight cases, so the two cannot drift apart.
// Run: node tools/make-known-answers.mjs          (writes the file)
//      node tools/make-known-answers.mjs --print  (prints it; the tests compare this with the file)
import { writeFileSync } from "node:fs";
import { FLIGHT_CASES } from "../lab.js";
import { FORMAT } from "../known-answers.js";

const slug = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** The case file this desk publishes about itself. */
export function build() {
  const cases = FLIGHT_CASES.map((c) => ({
    id: slug(c.say),
    say: c.say,
    args: c.trip,
    expect: [
      { path: "/ok", equals: true },
      c.expect
        ? { path: "/findings", some: { regime: c.cur === "GBP" ? "UK261" : "EU261", outcome: "compensation", amount: c.expect, currency: c.cur } }
        : { path: "/findings", none: { outcome: "compensation" } },
    ],
    source: c.cite,
  }));
  cases.push({
    id: "declines-an-airport-it-does-not-know",
    say: "Frankfurt to an airport code this desk does not know",
    args: { origin: "FRA", destination: "QQQ", carrier: "LH", event: "delay", arrival_delay_min: 300 },
    expect: [{ path: "/ok", equals: false }, { path: "/reason", includes: "unknown airport" }],
    source: "This desk's airport table (data/airports.json, from OurAirports) has no code QQQ. Without both airports there is no distance, and Art. 7(1) sets the amount by distance, so the right answer is to decline, not to guess.",
  });
  return {
    format: FORMAT,
    title: "EU261 and UK261 compensation: cases the rule text settles",
    field: "air-passenger-rights",
    desk: { label: "Flight Rights Desk", action: "compute_entitlements" },
    author: "Seungmin Lee",
    updated: "2026-12-23",
    note: "No base is given, so these cases are about the desk that hosts this file. Amounts are per passenger.",
    cases,
  };
}

const json = `${JSON.stringify(build(), null, 1)}\n`;
if (process.argv[1] && process.argv[1].endsWith("make-known-answers.mjs")) {
  if (process.argv.includes("--print")) process.stdout.write(json);
  else { writeFileSync(new URL("../known-answers.json", import.meta.url), json); console.log(`known-answers.json: ${build().cases.length} cases`); }
}
