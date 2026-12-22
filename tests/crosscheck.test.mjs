// Second opinion: the pure parts. The bridge calls themselves need a browser and the other sites.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Page, App } from "../script.js";
import { PEERS, buildRequests, readAnswer, compare, governingFinding } from "../crosscheck.js";

Page.useTable(JSON.parse(readFileSync(new URL("../data/airports.json", import.meta.url), "utf8")));
const page = App.page;
const [bedir, zoupeng] = PEERS;

test("only trip facts are sent, in each desk's own argument names", () => {
  const r = page.checkEntitlements({ origin: "CDG", destination: "MAD", carrier: "AF", event: "cancellation", notice_days: 5, rerouted: true, arrival_delay_min: 90 });
  const [b, z] = buildRequests(r);
  assert.deepEqual(b.args, { origin: "CDG", destination: "MAD", carrier: "AF", disruptionType: "cancellation", delayHours: 1.5, cause: "technical_fault", noticeDays: 5, rerouteDelayHours: 1.5 });
  assert.deepEqual(z.args, { jurisdiction: "EU261", disruptionType: "cancellation", distanceKm: r.distance_km, arrivalDelayHours: 1.5, cause: "technical", intraEu: true, noticeDays: 5, rerouteDelayHours: 1.5 });
  const allowed = new Set(["origin", "destination", "carrier", "disruptionType", "delayHours", "cause", "noticeDays", "rerouteDelayHours", "jurisdiction", "distanceKm", "arrivalDelayHours", "intraEu"]);
  for (const q of [b, z]) for (const k of Object.keys(q.args)) assert.ok(allowed.has(k), k);
});

test("a desk that must be told the regulation is not asked when none applies", () => {
  const r = page.checkEntitlements({ origin: "JFK", destination: "FRA", carrier: "UA", event: "delay", arrival_delay_min: 300 });
  assert.equal(governingFinding(r), null);
  const [b, z] = buildRequests(r);
  assert.ok(b.args);
  assert.match(z.skip, /which regulation applies/);
});

test("replies are read as one amount in the compared regime", () => {
  const eligible = { ok: true, applicableRegimes: [{ code: "EU261", currency: "EUR", perPassengerAmount: 125, status: "eligible" }] };
  assert.deepEqual(readAnswer(bedir, eligible, "EU261"), { amount: 125, currency: "EUR", note: "" });
  const notice = { ok: true, applicableRegimes: [{ code: "EU261", currency: "EUR", perPassengerAmount: 250, status: "ineligible_notice" }] };
  assert.equal(readAnswer(bedir, notice, "EU261").amount, 0);
  assert.equal(readAnswer(bedir, { ok: false, reason: "Unknown airport" }, "EU261").amount, null);
  assert.equal(readAnswer(bedir, { ok: true, applicableRegimes: [] }, null).amount, 0);
  assert.equal(readAnswer(zoupeng, { eligibleForCashCompensation: true, compensationAmount: 250, currency: "EUR", tierLabel: "<= 1,500 km" }, "EU261").amount, 250);
  assert.equal(readAnswer(zoupeng, { eligibleForCashCompensation: false, compensationAmount: 250 }, "EU261").amount, 0);
  assert.equal(readAnswer(zoupeng, "oops", "EU261").amount, null);
});

test("agreement, difference and silence are told apart, and a difference names the rule", () => {
  const r = page.checkEntitlements({ origin: "CDG", destination: "MAD", carrier: "AF", event: "cancellation", notice_days: 5, rerouted: true, arrival_delay_min: 90 });
  const ours = compare(r, []).ours;
  assert.equal(ours, 0);
  const same = compare(r, [{ peer: bedir, amount: 0 }, { peer: zoupeng, amount: null }]);
  assert.equal(same.verdict, "agree");
  assert.equal(same.answered, 1);
  const differ = compare(r, [{ peer: bedir, amount: 125 }, { peer: zoupeng, amount: 250 }]);
  assert.equal(differ.verdict, "differ");
  assert.match(differ.hints.join(" "), /Art\. 5\(1\)\(c\)/);
  assert.equal(compare(r, [{ peer: bedir, amount: null }]).verdict, "no_answer");
  const scope = page.checkEntitlements({ origin: "JFK", destination: "FRA", carrier: "UA", event: "delay", arrival_delay_min: 300 });
  assert.match(compare(scope, [{ peer: bedir, amount: 600 }]).hints.join(" "), /Art\. 3/);
});
