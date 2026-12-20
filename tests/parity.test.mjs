// The browser engine must give exactly the same findings as the Python engine it was ported from.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setAirports, assess, normalizeTrip } from "../engine.js";

const here = new URL(".", import.meta.url);
setAirports(JSON.parse(readFileSync(new URL("../data/airports.json", here), "utf8")));
const cases = JSON.parse(readFileSync(new URL("parity_cases.json", here), "utf8"));

test(`JS engine matches Python engine on ${cases.length} generated trips`, () => {
  let mismatches = [];
  for (const [i, c] of cases.entries()) {
    const n = normalizeTrip(c.trip);
    assert.ok(n.ok, `case ${i} refused: ${n.reason}`);
    const got = assess(n.trip);
    try { assert.deepStrictEqual(got, c.expected); }
    catch (e) { mismatches.push({ i, trip: c.trip, got, expected: c.expected }); if (mismatches.length > 3) break; }
  }
  assert.equal(mismatches.length, 0, JSON.stringify(mismatches.slice(0, 2), null, 1));
});
