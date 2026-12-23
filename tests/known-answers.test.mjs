// Known-answer case files: the format, the checks, and this desk's own published file.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Page, App } from "../script.js";
import { FORMAT, at, passes, judge, validate, deskOf, runCases, describe } from "../known-answers.js";
import { build } from "../tools/make-known-answers.mjs";
import { loadCaseFile, FLIGHT_CASES } from "../lab.js";
import { TRIP_SCHEMA } from "../site-actions.js";

/** The part of JSON Schema the trip schema uses. The bridge refuses arguments that break it before the engine sees them. */
function breaks(schema, args) {
  const out = [];
  for (const k of schema.required || []) if (!(k in args)) out.push(`${k} is required`);
  for (const [k, v] of Object.entries(args)) {
    const rule = schema.properties[k];
    if (!rule) { out.push(`${k} is not a field`); continue; }
    const type = Number.isInteger(v) && rule.type === "integer" ? "integer" : typeof v;
    if (type !== rule.type && !(rule.type === "number" && typeof v === "number")) out.push(`${k} is not ${rule.type}`);
    if (rule.enum && !rule.enum.includes(v)) out.push(`${k} is not one of the allowed values`);
    if (rule.minimum !== undefined && v < rule.minimum) out.push(`${k} is under ${rule.minimum}`);
    if (rule.maximum !== undefined && v > rule.maximum) out.push(`${k} is over ${rule.maximum}`);
    if (rule.minLength !== undefined && v.length < rule.minLength) out.push(`${k} is too short`);
    if (rule.maxLength !== undefined && v.length > rule.maxLength) out.push(`${k} is too long`);
  }
  return out;
}

Page.useTable(JSON.parse(readFileSync(new URL("../data/airports.json", import.meta.url), "utf8")));
const published = JSON.parse(readFileSync(new URL("../known-answers.json", import.meta.url), "utf8"));
const good = () => ({ format: FORMAT, desk: { action: "read" }, cases: [{ id: "a", args: {}, expect: [{ path: "/ok", equals: true }], source: "Rule 1(a)" }] });

test("a JSON Pointer reads into a reply, and a missing path is undefined", () => {
  const reply = { a: [{ b: 1 }], "x/y": 2, "m~n": 3, z: null };
  assert.equal(at(reply, ""), reply);
  assert.equal(at(reply, "/a/0/b"), 1);
  assert.equal(at(reply, "/x~1y"), 2);
  assert.equal(at(reply, "/m~0n"), 3);
  assert.equal(at(reply, "/a/5/b"), undefined);
  assert.equal(at(reply, "/z/deeper"), undefined);
  assert.equal(at(reply, "/toString"), undefined);
});

test("each kind of check passes and fails as described", () => {
  const reply = { ok: true, findings: [{ regime: "EU261", outcome: "compensation", amount: 250, currency: "EUR", sources: ["Art. 7"] }], hits: ["Milk", "Tree nuts"] };
  assert.ok(passes(reply, { path: "/ok", equals: true }));
  assert.ok(!passes(reply, { path: "/ok", equals: "true" }));
  assert.ok(passes(reply, { path: "/findings/0/sources", equals: ["Art. 7"] }));
  assert.ok(passes(reply, { path: "/findings", some: { regime: "EU261", amount: 250 } }));
  assert.ok(!passes(reply, { path: "/findings", some: { regime: "EU261", amount: 400 } }));
  assert.ok(!passes(reply, { path: "/missing", some: { amount: 250 } }));
  assert.ok(passes(reply, { path: "/findings", none: { outcome: "refund" } }));
  assert.ok(!passes(reply, { path: "/findings", none: { outcome: "compensation" } }));
  assert.ok(!passes(reply, { path: "/missing", none: { outcome: "compensation" } }), "no list is not the same as an empty list");
  assert.ok(passes(reply, { path: "/hits", includes: "milk" }));
  assert.ok(!passes(reply, { path: "/hits", includes: "fish" }));
  assert.ok(!passes(reply, { path: "/missing", includes: "milk" }));
  assert.ok(passes(reply, { path: "/hits", excludes: "fish" }));
  assert.ok(!passes(reply, { path: "", excludes: "tree nuts" }));
  assert.ok(!passes(reply, { path: "/ok" }), "a check with no kind never passes");
  const verdict = judge(reply, [{ path: "/ok", equals: true }, { path: "/findings/0/amount", equals: 400 }]);
  assert.equal(verdict.ok, false);
  assert.deepEqual(verdict.failed.map((f) => f.got), [250]);
  assert.match(describe({ path: "/findings", none: { outcome: "compensation" } }), /no item/);
});

test("a file that breaks the format is refused in plain words", () => {
  assert.deepEqual(validate(good()), []);
  assert.match(validate("x")[0], /not a JSON object/);
  const cases = [
    [(f) => { f.format = "other"; }, /"format"/],
    [(f) => { delete f.desk.action; }, /desk\.action/],
    [(f) => { f.desk.base = "http://example.org/"; }, /https/],
    [(f) => { f.desk.base = "javascript:alert(1)"; }, /https/],
    [(f) => { f.cases = []; }, /at least one case/],
    [(f) => { f.cases.push({ ...f.cases[0] }); }, /used twice/],
    [(f) => { delete f.cases[0].source; }, /"source"/],
    [(f) => { f.cases[0].args = "CDG"; }, /"args"/],
    [(f) => { f.cases[0].expect = []; }, /at least one check/],
    [(f) => { f.cases[0].expect = [{ path: "ok", equals: true }]; }, /"path"/],
    [(f) => { f.cases[0].expect = [{ path: "/ok", equals: true, includes: "x" }]; }, /exactly one/],
    [(f) => { f.cases[0].expect = [{ path: "/list", some: "x" }]; }, /takes an object/],
    [(f) => { f.cases[0].expect = [{ path: "/list", includes: 3 }]; }, /word or phrase/],
    [(f) => { f.cases = Array.from({ length: 201 }, (_, i) => ({ ...f.cases[0], id: `c${i}` })); }, /at most 200/],
  ];
  for (const [breakIt, message] of cases) {
    const f = good(); breakIt(f);
    assert.ok(validate(f).some((p) => message.test(p)), String(message));
  }
});

test("a file with no base is about the desk that hosts it", () => {
  assert.deepEqual(deskOf(good(), "https://desk.example/site/known-answers.json"), { label: "desk.example", base: "https://desk.example/site/", action: "read" });
  const other = good(); other.desk.base = "https://other.example/app"; other.desk.label = "Other";
  assert.deepEqual(deskOf(other, "https://me.example/cases.json"), { label: "Other", base: "https://other.example/app", action: "read" });
});

test("the runner asks each case once, in order, and counts no answer apart from a wrong answer", async () => {
  const file = good();
  file.cases = [1, 2, 3].map((n) => ({ id: `c${n}`, args: { n }, expect: [{ path: "/n", equals: n === 2 ? 99 : n }], source: "Rule 1(a)" }));
  const sent = [];
  const ask = async (q) => { sent.push(q); return q.args.n === 3 ? { reply: null, error: "timeout" } : { reply: { n: q.args.n }, error: null }; };
  const seen = [];
  const out = await runCases(file, { base: "https://d.example/", action: "read" }, ask, (row) => seen.push(row.mark));
  assert.deepEqual(sent.map((q) => [q.base, q.action, q.args.n]), [["https://d.example/", "read", 1], ["https://d.example/", "read", 2], ["https://d.example/", "read", 3]]);
  assert.deepEqual(seen, ["ok", "no", "none"]);
  assert.deepEqual([out.asked, out.answered, out.ok], [3, 2, 1]);
  assert.equal(out.rows[2].error, "timeout");
});

test("this desk's published file is the generated one, is valid, and this desk's own engine passes every case", async () => {
  assert.deepEqual(published, JSON.parse(JSON.stringify(build())), "run: node tools/make-known-answers.mjs");
  assert.deepEqual(validate(published), []);
  assert.equal(published.cases.length, FLIGHT_CASES.length + 1);
  // Asked the way the bridge asks: arguments that break the action's schema never reach the engine.
  const ask = async (q) => (breaks(TRIP_SCHEMA, q.args).length ? { reply: null, error: breaks(TRIP_SCHEMA, q.args).join("; ") } : { reply: JSON.parse(JSON.stringify(App.page.checkEntitlements(q.args))), error: null });
  assert.ok(breaks(TRIP_SCHEMA, { origin: "FRA", destination: "JFK", carrier: "LH", event: "delay", arrival_delay_min: -5 }).length > 0);
  const out = await runCases(published, deskOf(published, "https://leesm9840.github.io/flight-rights-desk/known-answers.json"), ask);
  assert.deepEqual(out.rows.filter((r) => r.mark !== "ok").map((r) => r.case.id), []);
  assert.equal(out.ok, published.cases.length);
});

test("a published file catches a wrong engine: the known Réunion miss fails its case", async () => {
  const c = published.cases.find((x) => x.args.destination === "RUN");
  const wrong = { ok: true, findings: [{ regime: "EU261", outcome: "compensation", amount: 600, currency: "EUR" }] };
  assert.equal(judge(wrong, c.expect).ok, false);
});

test("a case file is read only from https or this site, and must be small JSON", async () => {
  const here = "https://leesm9840.github.io/flight-rights-desk/lab.html";
  const reply = (body, ok = true, status = 200) => async () => ({ ok, status, text: async () => body });
  const fine = await loadCaseFile(" known-answers.json ", here, reply(JSON.stringify(good())));
  assert.equal(fine.url, "https://leesm9840.github.io/flight-rights-desk/known-answers.json");
  assert.deepEqual(fine.problems, []);
  await assert.rejects(loadCaseFile("http://other.example/x.json", here, reply("{}")), /https/);
  await assert.rejects(loadCaseFile("javascript:alert(1)", here, reply("{}")), /https/);
  await assert.rejects(loadCaseFile("x.json", here, reply("", false, 404)), /404/);
  await assert.rejects(loadCaseFile("x.json", here, reply("<html>")), /not JSON/);
  await assert.rejects(loadCaseFile("x.json", here, reply(" ".repeat(300001))), /too large/);
  assert.ok((await loadCaseFile("x.json", here, reply("{}"))).problems.length > 0);
});
