// Page object tests: the same methods the page form and the assistant call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { App, Page } from "../script.js";

Page.useTable(JSON.parse(readFileSync(new URL("../data/airports.json", import.meta.url), "utf8")));
const page = App.page;

test("long-haul 5h delay: EU261 600 EUR with Art. 7 source", () => {
  const r = page.checkEntitlements({ origin: "fra", destination: "JFK", carrier: "LH", event: "delay", arrival_delay_min: 300 });
  assert.equal(r.ok, true);
  const eu = r.findings.find((f) => f.regime === "EU261");
  assert.equal(eu.amount, 600); assert.equal(eu.currency, "EUR"); assert.equal(eu.outcome, "compensation");
  assert.ok(eu.sources.some((s) => s.includes("Art. 7(1)")));
  assert.equal(r.findings[0].regime, "EU261");
  assert.equal(r.findings.find((f) => f.regime === "US_DOT").outcome, "none");
});

test("refuses bad input and changes nothing", () => {
  const before = JSON.stringify(page.getState());
  for (const bad of [{ origin: "ZZZ", destination: "JFK", carrier: "LH", event: "delay" },
                     { origin: "FRA", destination: "JFK", carrier: "LH", event: "lost_bag" },
                     { origin: "FRA", destination: "JFK", carrier: "LH", event: "delay", arrival_delay_min: -5 },
                     { origin: "FRA", destination: "JFK", carrier: "LH", event: "delay", flight_date: "20 Dec" }]) {
    const r = page.showOnPage(bad);
    assert.equal(r.ok, false); assert.ok(r.reason.length > 5);
  }
  assert.equal(JSON.stringify(page.getState()), before);
});

test("showOnPage stores the trip and bumps the version; compute does not", () => {
  const v = page.getState().version;
  page.checkEntitlements({ origin: "CDG", destination: "MAD", carrier: "AF", event: "delay", arrival_delay_min: 200 });
  assert.equal(page.getState().version, v);
  const r = page.showOnPage({ origin: "CDG", destination: "MAD", carrier: "AF", event: "delay", arrival_delay_min: 200 });
  assert.equal(r.version, v + 1);
  assert.equal(page.getState().result_on_page.findings[0].amount, 250);
});

test("claim letter uses engine amount and placeholders, no personal data", () => {
  const r = page.draftClaimLetter({ origin: "LHR", destination: "BCN", carrier: "BA", event: "delay", arrival_delay_min: 240, flight_date: "2026-12-01" });
  assert.equal(r.ok, true);
  assert.match(r.letter, /220 GBP|250 EUR/);
  assert.match(r.letter, /\[booking reference\]/);
  const none = page.draftClaimLetter({ origin: "CDG", destination: "MAD", carrier: "AF", event: "delay", arrival_delay_min: 60 });
  assert.equal(none.ok, false);
});

test("airport search by city", () => {
  const r = page.findAirports("Incheon");
  assert.equal(r.ok, true);
  assert.ok(r.matches.some((m) => m.code === "ICN"));
  assert.equal(page.findAirports("x").ok, false);
});

test("2026/2202 caveat for flights from 22 Oct 2027", () => {
  const r = page.checkEntitlements({ origin: "FRA", destination: "MAD", carrier: "LH", event: "delay", arrival_delay_min: 200, flight_date: "2027-11-01" });
  assert.ok(r.findings[0].caveats.some((c) => c.includes("2026/2202")));
});

test("Paris to Reunion is an intra-EU flight: 400 EUR, not 600 (Art. 7(1)(b))", async () => {
  const { App } = await import("../script.js");
  const r = App.page.checkEntitlements({ origin: "CDG", destination: "RUN", carrier: "AF", event: "delay", arrival_delay_min: 300 });
  const eu = r.findings.find((f) => f.regime === "EU261");
  assert.equal(eu.amount, 400);
});

test("today is the visitor's own date, wherever the browser is", () => {
  const zone = process.env.TZ, p = (n) => String(n).padStart(2, "0");
  try {
    // Same clock time, one date apart: at every moment exactly one of the two is on another date than UTC.
    for (const tz of ["Pacific/Kiritimati", "Pacific/Honolulu"]) {
      process.env.TZ = tz;
      const now = new Date(), state = page.getState();
      const local = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
      assert.equal(state.today, local, tz);
      assert.equal(new Date(`${state.today_text} UTC`).toISOString().slice(0, 10), local, tz);
    }
  } finally {
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
});
