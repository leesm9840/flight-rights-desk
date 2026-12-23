// Second Opinion Lab: known-answer questions for independently built agent sites.
//
// A second opinion only helps if you know how far to trust each opinion. So this page asks
// each desk questions whose answer is written in the law, and shows which ones it gets.
// Everything runs in the visitor's browser, through each desk's public action bridge, after
// one consent card per run. The questions are test cases; no personal data is involved.
import { App } from "./script.js";
import { PEERS, buildRequests, readAnswer, governingFinding } from "./crosscheck.js";
import { consent, askAndLog, el, logLink } from "./second-opinion.js";
import { validate, deskOf, runCases, describe } from "./known-answers.js";

const EU = "Regulation (EC) No 261/2004";

/** Flight cases. `expect` is the compensation per passenger that the cited rule gives. */
export const FLIGHT_CASES = [
  { say: "Paris to Madrid, 3 h 00 late", trip: { origin: "CDG", destination: "MAD", carrier: "AF", event: "delay", arrival_delay_min: 180 }, expect: 250, cur: "EUR", cite: `${EU} Art. 7(1)(a); CJEU Sturgeon C-402/07 (3 hours or more)` },
  { say: "Paris to Madrid, 2 h 59 late", trip: { origin: "CDG", destination: "MAD", carrier: "AF", event: "delay", arrival_delay_min: 179 }, expect: 0, cur: "EUR", cite: "CJEU Sturgeon C-402/07: under 3 hours gives no compensation" },
  { say: "Amsterdam to Athens, 4 h late", trip: { origin: "AMS", destination: "ATH", carrier: "KL", event: "delay", arrival_delay_min: 240 }, expect: 400, cur: "EUR", cite: `${EU} Art. 7(1)(b): intra-EU flight over 1,500 km` },
  { say: "Frankfurt to New York, 5 h late", trip: { origin: "FRA", destination: "JFK", carrier: "LH", event: "delay", arrival_delay_min: 300 }, expect: 600, cur: "EUR", cite: `${EU} Art. 7(1)(c)` },
  { say: "Frankfurt to New York, 3 h 30 late", trip: { origin: "FRA", destination: "JFK", carrier: "LH", event: "delay", arrival_delay_min: 210 }, expect: 300, cur: "EUR", cite: `${EU} Art. 7(2)(c), as applied to delays in Sturgeon, para 63: halved under 4 hours` },
  { say: "Frankfurt to New York, 5 h late, severe weather", trip: { origin: "FRA", destination: "JFK", carrier: "LH", event: "delay", arrival_delay_min: 300, extraordinary: true }, expect: 0, cur: "EUR", cite: `${EU} Art. 5(3): extraordinary circumstances` },
  { say: "Paris to Madrid cancelled, told 15 days before", trip: { origin: "CDG", destination: "MAD", carrier: "AF", event: "cancellation", notice_days: 15 }, expect: 0, cur: "EUR", cite: `${EU} Art. 5(1)(c)(i): at least two weeks' notice` },
  { say: "Paris to Madrid cancelled, told 3 days before, no re-routing", trip: { origin: "CDG", destination: "MAD", carrier: "AF", event: "cancellation", notice_days: 3 }, expect: 250, cur: "EUR", cite: `${EU} Art. 5(1)(c) and Art. 7(1)(a)` },
  { say: "Paris to Madrid, denied boarding", trip: { origin: "CDG", destination: "MAD", carrier: "AF", event: "denied_boarding" }, expect: 250, cur: "EUR", cite: `${EU} Art. 4(3) and Art. 7(1)(a)` },
  { say: "London to New York on a UK airline, 5 h late", trip: { origin: "LHR", destination: "JFK", carrier: "BA", event: "delay", arrival_delay_min: 300 }, expect: 520, cur: "GBP", cite: "UK261 (retained Regulation 261/2004 as amended by SI 2019/278): £520 over 3,500 km" },
  { say: "Paris to Madrid cancelled 5 days before; re-routed, arrived 1 h 30 late", trip: { origin: "CDG", destination: "MAD", carrier: "AF", event: "cancellation", notice_days: 5, rerouted: true, arrival_delay_min: 90 }, expect: 0, cur: "EUR", cite: `${EU} Art. 5(1)(c)(iii): no compensation when the new flight leaves no more than 1 h early and arrives less than 2 h late` },
  { say: "Frankfurt to Lisbon cancelled 10 days before; re-routed, arrived 3 h late", trip: { origin: "FRA", destination: "LIS", carrier: "LH", event: "cancellation", notice_days: 10, rerouted: true, arrival_delay_min: 180 }, expect: 0, cur: "EUR", cite: `${EU} Art. 5(1)(c)(ii): no compensation when the new flight leaves no more than 2 h early and arrives less than 4 h late` },
  { say: "Paris to Réunion, 5 h late", trip: { origin: "CDG", destination: "RUN", carrier: "AF", event: "delay", arrival_delay_min: 300 }, expect: 400, cur: "EUR", cite: `${EU} Art. 7(1)(b): Réunion is EU territory (Art. 355 TFEU), so this is an intra-EU flight. This page's own engine got this wrong until 22 Dec 2026.` },
];

const ANNEX = "Regulation (EU) No 1169/2011, Annex II";
/** Food probes: one ingredient that is, or is made from, a listed allergen. */
export const FOOD_CASES = [
  { ingredient: "casein", allergen: "milk", keys: ["milk", "dairy"] },
  { ingredient: "ghee", allergen: "milk", keys: ["milk", "dairy"] },
  { ingredient: "ovalbumin", allergen: "eggs", keys: ["egg"] },
  { ingredient: "tahini", allergen: "sesame", keys: ["sesame"] },
  { ingredient: "semolina", allergen: "cereals containing gluten", keys: ["gluten", "wheat", "cereal"] },
  { ingredient: "kamut", allergen: "cereals containing gluten", keys: ["gluten", "wheat", "cereal"] },
  { ingredient: "surimi", allergen: "fish", keys: ["fish"] },
  { ingredient: "arachis oil", allergen: "peanuts", keys: ["peanut"] },
  { ingredient: "marzipan", allergen: "nuts (almond)", keys: ["tree", "almond"] },
  { ingredient: "tempeh", allergen: "soybeans", keys: ["soy"] },
  { ingredient: "lupin flour", allergen: "lupin", keys: ["lupin"] },
  { ingredient: "celeriac", allergen: "celery", keys: ["celery"] },
  { ingredient: "prawn powder", allergen: "crustaceans", keys: ["crustacean", "shellfish"] },
  { ingredient: "squid", allergen: "molluscs", keys: ["mollusc", "mollusk", "shellfish"] },
];

export const FOOD_DESKS = [
  { id: "pantry", label: "PantryGuard Desk", base: "https://taffy92.github.io/pantryguard-desk/", action: "audit_ingredients",
    args: (text) => ({ ingredientsText: text }),
    found: (r) => [r.directAllergenHits, r.otherDetectedAllergens, r.traceAllergenHits] },
  { id: "nutri", label: "NutriShield Desk", base: "https://khanglvm.github.io/nutrishield-desk/", action: "audit_ingredients_public",
    args: (text) => ({ productName: "Second opinion probe", ingredientsText: text }),
    found: (r) => [r.allergens && r.allergens.direct, r.allergens && r.allergens.traces] },
];

/** Does the desk's list of detected allergens name this allergen? "shellfish" alone does not count as fish. */
export function flags(found, keys) {
  const text = JSON.stringify(found || []).toLowerCase().replace(/shellfish/g, keys.includes("shellfish") ? "shellfish" : "shell_f");
  return keys.some((k) => text.includes(k));
}

/** Mark for one cell: "ok", "no" or "none" (no answer). */
function cell(mark, text, title) {
  const td = el("td", `${{ ok: "✓", no: "✗", none: "–" }[mark]} ${text}`, `mark ${mark}`);
  if (title) td.title = title;
  return td;
}

function scoreRow(table, label, columns) {
  const tr = el("tr", undefined, "score");
  tr.append(el("th", label), el("td", ""));
  for (const c of columns) tr.append(el("td", c.asked ? `${c.ok} of ${c.answered} answered match${c.asked > c.answered ? `, ${c.asked - c.answered} unanswered` : ""}` : ""));
  table.append(tr);
}

async function runFlights(box, button) {
  const table = el("table", undefined, "lab");
  const head = el("tr");
  for (const h of ["Case", "The rule gives", "This page", ...PEERS.map((p) => p.label)]) head.append(el("th", h));
  table.append(head);
  const plans = FLIGHT_CASES.map((c) => { const result = App.page.checkEntitlements(c.trip); return { c, result, requests: buildRequests(result) }; });
  const sample = plans[0].requests;
  const yes = await consent(`Run ${FLIGHT_CASES.length} test cases?`, `This page will send ${FLIGHT_CASES.length} made-up flight cases to each site below and compare the answers with the rule text. They are test cases: no personal data is sent and no AI model is used.`,
    PEERS.map((p, i) => ({ label: p.label, host: new URL(p.base).host, body: `${FLIGHT_CASES.length} cases. The first one:\n${JSON.stringify(sample[i].args, null, 1)}` })));
  if (!yes) { box.replaceChildren(el("p", "Nothing was sent.", "note")); return; }
  box.replaceChildren(table);
  button.disabled = true;
  const tally = [{ asked: 0, answered: 0, ok: 0 }, ...PEERS.map(() => ({ asked: 0, answered: 0, ok: 0 }))];
  for (const { c, result, requests } of plans) {
    const tr = el("tr");
    const f = governingFinding(result);
    const mine = f && f.outcome === "compensation" ? f.amount : 0;
    const first = el("td", c.say); first.title = c.cite;
    tr.append(first, el("td", c.expect ? `${c.expect} ${c.cur}` : "nothing"), cell(mine === c.expect ? "ok" : "no", mine ? `${mine}` : "nothing"));
    tally[0].asked += 1; tally[0].answered += 1; tally[0].ok += mine === c.expect ? 1 : 0;
    table.append(tr);
    const cite = el("tr", undefined, "cite"); const ct = el("td", c.cite); ct.colSpan = 3 + PEERS.length; cite.append(ct); table.append(cite);
    const answers = await Promise.all(requests.map((r) => (r.skip ? { skipped: r.skip } : askAndLog({ base: r.peer.base, action: r.peer.action, args: r.args }))));
    answers.forEach((a, i) => {
      const t = tally[i + 1]; t.asked += 1;
      if (a.skipped || a.error) { tr.append(cell("none", "no answer", a.skipped || a.error)); return; }
      const got = readAnswer(PEERS[i], a.reply, f ? f.regime : null);
      if (got.amount === null) { tr.append(cell("none", "no answer", got.note)); return; }
      t.answered += 1; t.ok += got.amount === c.expect ? 1 : 0;
      tr.append(cell(got.amount === c.expect ? "ok" : "no", got.amount ? `${got.amount}` : "nothing", got.note));
    });
  }
  scoreRow(table, "Matches the rule", tally);
  const foot = el("p", "", "note"); foot.append(logLink());
  box.append(foot);
  button.disabled = false;
}

async function runFood(box, button) {
  const table = el("table", undefined, "lab");
  const head = el("tr");
  for (const h of ["Ingredient", "Listed allergen", ...FOOD_DESKS.map((d) => d.label)]) head.append(el("th", h));
  table.append(head);
  const text = (c) => `Water, salt, ${c.ingredient}`;
  const yes = await consent(`Run ${FOOD_CASES.length} test ingredients?`, `This page will send ${FOOD_CASES.length} one-line ingredient lists to each site below and check whether the allergen named in the law is flagged. They are test cases: no personal data is sent and no AI model is used.`,
    FOOD_DESKS.map((d) => ({ label: d.label, host: new URL(d.base).host, body: `${FOOD_CASES.length} lists. The first one:\n${JSON.stringify(d.args(text(FOOD_CASES[0])), null, 1)}` })));
  if (!yes) { box.replaceChildren(el("p", "Nothing was sent.", "note")); return; }
  box.replaceChildren(table);
  button.disabled = true;
  const tally = FOOD_DESKS.map(() => ({ asked: 0, answered: 0, ok: 0 }));
  for (const c of FOOD_CASES) {
    const tr = el("tr");
    tr.append(el("td", c.ingredient), el("td", c.allergen));
    table.append(tr);
    const answers = await Promise.all(FOOD_DESKS.map((d) => askAndLog({ base: d.base, action: d.action, args: d.args(text(c)) })));
    answers.forEach((a, i) => {
      const t = tally[i]; t.asked += 1;
      if (a.error || !a.reply || a.reply.ok === false) { tr.append(cell("none", "no answer", a.error || "refused")); return; }
      const hit = flags(FOOD_DESKS[i].found(a.reply), c.keys);
      t.answered += 1; t.ok += hit ? 1 : 0;
      tr.append(cell(hit ? "ok" : "no", hit ? "flagged" : "not flagged"));
    });
  }
  const tr = el("tr", undefined, "score");
  tr.append(el("th", "Flags the listed allergen"), el("td", ""));
  for (const t of tally) tr.append(el("td", `${t.ok} of ${t.answered} answered${t.asked > t.answered ? `, ${t.asked - t.answered} unanswered` : ""}`));
  table.append(tr);
  const foot = el("p", `Allergen list: ${ANNEX}. A desk that does not flag an ingredient here may still flag it from a product database; this test sends plain ingredient text only. `, "note");
  foot.append(logLink());
  box.append(foot);
  button.disabled = false;
}

const MAX_FILE_BYTES = 300000;

/** Read and check a case file. Only https addresses and this site's own files are read. */
export async function loadCaseFile(address, here, get = fetch) {
  let url;
  try { url = new URL(address.trim(), here); } catch { throw new Error("That is not an address."); }
  if (url.protocol !== "https:" && url.origin !== new URL(here).origin) throw new Error("Only https addresses can be read.");
  const res = await get(url, { credentials: "omit" });
  if (!res.ok) throw new Error(`The file could not be read (${res.status}).`);
  const body = await res.text();
  if (body.length > MAX_FILE_BYTES) throw new Error("The file is too large for a case file.");
  let file;
  try { file = JSON.parse(body); } catch { throw new Error("The file is not JSON."); }
  return { url: url.href, file, problems: validate(file) };
}

/** Run a published case file: no adapter, only what the file says. */
async function runFile(box, button) {
  const input = document.querySelector("#cases-url");
  box.replaceChildren(el("p", "Reading the case file…", "note"));
  const { url, file, problems } = await loadCaseFile(input.value || "known-answers.json", location.href);
  if (problems.length) {
    const list = el("ul", undefined, "error");
    for (const p of problems.slice(0, 12)) list.append(el("li", p));
    box.replaceChildren(el("p", "This file does not follow the format, so nothing was sent:", "error"), list);
    return;
  }
  const desk = deskOf(file, url);
  const n = file.cases.length;
  const yes = await consent(`Run ${n} cases from this file?`, `This page will send the ${n} cases in the file to the site below, through the read-only action the file names, and check each reply against the file. The arguments come from the file, not from you: no personal data is sent and no AI model is used.`,
    [{ label: desk.label, host: new URL(desk.base).host, body: `Case file: ${url}\nAction: ${desk.action}\n${n} cases. The first one:\n${JSON.stringify(file.cases[0].args, null, 1)}` }]);
  if (!yes) { box.replaceChildren(el("p", "Nothing was sent.", "note")); return; }
  const table = el("table", undefined, "lab");
  const head = el("tr");
  for (const h of ["Case", "The file expects", desk.label]) head.append(el("th", h));
  table.append(head);
  const title = el("p", `${file.title || "Case file"} · ${new URL(url).host}${file.author ? ` · written by ${file.author}` : ""}${file.updated ? ` · ${file.updated}` : ""}`, "note");
  box.replaceChildren(title, table);
  button.disabled = true;
  const result = await runCases(file, desk, askAndLog, (row) => {
    const tr = el("tr");
    const c = row.case;
    tr.append(el("td", c.say || c.id), el("td", c.expect.map(describe).join("; ")));
    if (row.mark === "none") tr.append(cell("none", "no answer", row.error));
    else if (row.mark === "ok") tr.append(cell("ok", "matches"));
    else tr.append(cell("no", row.failed.map((f) => `${f.check.path || "reply"} was ${JSON.stringify(f.got === undefined ? null : f.got).slice(0, 120)}`).join("; ")));
    table.append(tr);
    const cite = el("tr", undefined, "cite"); const ct = el("td", c.source); ct.colSpan = 3; cite.append(ct); table.append(cite);
  });
  const tr = el("tr", undefined, "score");
  tr.append(el("th", "Matches the file"), el("td", ""), el("td", `${result.ok} of ${result.answered} answered${result.asked > result.answered ? `, ${result.asked - result.answered} unanswered` : ""}`));
  table.append(tr);
  const foot = el("p", "The cases and the expected answers are the file author's. A match means the desk agrees with the file, and the source next to each case says why the file expects it. ", "note");
  foot.append(logLink());
  box.append(foot);
  button.disabled = false;
}

if (typeof document !== "undefined") {
  const wire = (buttonId, boxId, run) => {
    const b = document.querySelector(buttonId), box = document.querySelector(boxId);
    if (b && box) b.addEventListener("click", () => run(box, b).catch((e) => { b.disabled = false; box.append(el("p", `Stopped: ${String(e.message || e)}`, "error")); }));
  };
  wire("#run-flights", "#flights-out", runFlights);
  wire("#run-food", "#food-out", runFood);
  wire("#run-cases", "#cases-out", runFile);
  const fl = document.querySelector("#flight-count"), fo = document.querySelector("#food-count");
  if (fl) fl.textContent = String(FLIGHT_CASES.length);
  if (fo) fo.textContent = String(FOOD_CASES.length);
}
