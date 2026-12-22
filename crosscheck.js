// Second opinion: ask other, independently built passenger-rights desks on the open agentic
// web the same question this page just answered, and show the answers side by side.
//
// Each desk publishes an action bridge (nsdeploy-actions-v1) that shares a read-only
// calculation with every site. This module calls that read directly, with no AI model and
// no key, after the visitor agrees on a card that shows exactly what is sent and to whom.
// Only trip facts leave the page: airports, airline, what happened, delay and notice.
//
// The pure parts (buildRequests, readAnswer, compare) run in Node for the tests.

import { secondOpinion, el, logLink } from "./second-opinion.js";

/** The desks this page can ask. `base` is the folder that holds the desk's agent-manifest.json. */
export const PEERS = [
  {
    id: "bedir",
    label: "FlightRights Desk (bedir-ai)",
    base: "https://flightrights-desk.bedir-ai.workers.dev/",
    action: "calculate_route_entitlement",
    needsRegime: false,
  },
  {
    id: "zoupeng",
    label: "FlightRights (zoupeng-ai)",
    base: "https://zoupeng-ai.github.io/flightrights/",
    action: "evaluate_disruption",
    // This desk is told which regulation to use; it does not decide whether one applies.
    needsRegime: true,
  },
];

const EVENTS = new Set(["delay", "cancellation", "denied_boarding"]);

/** The regime both sides can be compared on: the EU261 or UK261 finding, if this trip has one. */
export function governingFinding(result) {
  return (result.findings || []).find((f) => f.regime === "EU261" || f.regime === "UK261") || null;
}

/**
 * Turn this page's result into the arguments each desk's action takes.
 *
 * :param result: A successful App.page.checkEntitlements() result.
 * :return: A list of {peer, args} or {peer, skip} entries, one per desk.
 */
export function buildRequests(result) {
  const t = result.trip;
  const finding = governingFinding(result);
  const hours = Math.round(((t.arrival_delay_min || 0) / 60) * 100) / 100;
  return PEERS.map((peer) => {
    if (!EVENTS.has(t.event)) return { peer, skip: "This desk does not take a schedule change." };
    if (peer.id === "bedir") {
      const args = {
        origin: t.origin,
        destination: t.destination,
        carrier: t.carrier,
        disruptionType: t.event,
        delayHours: hours,
        cause: t.extraordinary ? "severe_weather" : t.event === "denied_boarding" ? "denied_boarding_overbooked" : "technical_fault",
      };
      if (t.notice_days !== null && t.notice_days !== undefined) args.noticeDays = t.notice_days;
      if (t.rerouted) args.rerouteDelayHours = hours;
      return { peer, args };
    }
    if (!finding) return { peer, skip: "This desk must be told which regulation applies, and this page found neither EU261 nor UK261 in scope." };
    const args = {
      jurisdiction: finding.regime,
      disruptionType: t.event,
      distanceKm: result.distance_km,
      arrivalDelayHours: hours,
      cause: t.extraordinary ? "weather" : "technical",
      intraEu: Boolean(result.intra_eu),
    };
    if (t.notice_days !== null && t.notice_days !== undefined) args.noticeDays = t.notice_days;
    if (t.rerouted) args.rerouteDelayHours = hours;
    return { peer, args };
  });
}

/**
 * Read a desk's reply as one amount in the regime this page compares on.
 *
 * :param peer: The desk.
 * :param reply: What its action returned.
 * :param regime: "EU261", "UK261" or null when this page found neither in scope.
 * :return: {amount, currency, note}. amount is null when the desk gave no usable answer.
 */
export function readAnswer(peer, reply, regime) {
  if (!reply || typeof reply !== "object") return { amount: null, currency: "", note: "No usable answer." };
  if (peer.id === "bedir") {
    if (reply.ok === false) return { amount: null, currency: "", note: String(reply.reason || reply.error || "The desk refused this trip.").slice(0, 160) };
    const list = Array.isArray(reply.applicableRegimes) ? reply.applicableRegimes : [];
    const g = regime ? list.find((x) => x.code === regime) : list.find((x) => x.code === "EU261" || x.code === "UK261");
    if (!g) return { amount: 0, currency: "", note: regime ? `Does not list ${regime} for this trip.` : "Lists neither EU261 nor UK261 for this trip." };
    const eligible = g.status === "eligible";
    return { amount: eligible ? Number(g.perPassengerAmount) || 0 : 0, currency: String(g.currency || ""), note: eligible ? "" : String(g.status || "").replace(/_/g, " ") };
  }
  const eligible = reply.eligibleForCashCompensation === true;
  return { amount: eligible ? Number(reply.compensationAmount) || 0 : 0, currency: String(reply.currency || ""), note: eligible ? String(reply.tierLabel || "") : "not eligible" };
}

/**
 * Compare this page's amount with the desks' answers.
 *
 * :param result: This page's result.
 * :param answers: A list of {peer, amount, currency, note} (amount null for no answer).
 * :return: {regime, ours, verdict, answered, hints}. verdict is "agree", "differ" or "no_answer".
 */
export function compare(result, answers) {
  const finding = governingFinding(result);
  const ours = finding && finding.outcome === "compensation" ? finding.amount : 0;
  const answered = answers.filter((a) => a.amount !== null);
  const verdict = !answered.length ? "no_answer" : answered.every((a) => a.amount === ours) ? "agree" : "differ";
  const t = result.trip;
  const hints = [];
  if (verdict === "differ") {
    if (!finding) hints.push("Scope (Art. 3): this page finds that neither EU261 nor UK261 covers this flight, because of where it departs and which airline operates it. A desk that is not given the airline or the direction cannot check that.");
    if (t.event === "cancellation" && t.rerouted) hints.push("Re-routing after a cancellation: Art. 5(1)(c) removes compensation when the new flight keeps within set departure and arrival windows, and Art. 7(2) halves it when the arrival is only a little late. Desks differ on which of the two they apply.");
    if (t.event === "cancellation" && !t.rerouted && t.notice_days !== null && t.notice_days !== undefined) hints.push("Notice (Art. 5(1)(c)): compensation depends on whether the airline told you 14 days, 7 to 13 days or less than 7 days before departure.");
    if (t.event === "delay") hints.push("Delay thresholds: compensation starts at 3 hours at the final destination (CJEU Sturgeon), and on routes over 3,500 km it is halved below 4 hours. Check which side of a threshold your delay is on.");
    if (!hints.length) hints.push("Compare the reasons each desk gives on its own page before you rely on any one amount.");
  }
  return { regime: finding ? finding.regime : null, ours, verdict, answered: answered.length, hints };
}

// ---------------------------------------------------------------------------------------
// Running it: one consent card, the bridge calls, and the table.

function money(amount, currency) {
  return amount === null ? "no answer" : amount === 0 ? "nothing owed" : `${amount} ${currency}`.trim();
}

/**
 * Ask the other desks about a result this page computed.
 *
 * :param result: A successful App.page.checkEntitlements() result.
 * :param deps: Test seams passed on to secondOpinion: {consent, ask}.
 * :return: {ok:false, reason} when the visitor declined, else {ok:true, regime, this_page, verdict, desks, where_the_rules_turn}.
 */
export async function askOtherDesks(result, deps = {}) {
  const finding = governingFinding(result);
  const desks = buildRequests(result).map((r) => ({ label: r.peer.label, base: r.peer.base, action: r.peer.action, args: r.args, skip: r.skip, peer: r.peer }));
  const replies = await secondOpinion({
    title: "Ask other sites?",
    why: "This page will send the trip facts below to these sites and show their answers next to its own. No name, booking reference or other personal detail is sent. No AI model is used.",
    desks,
  }, deps);
  if (!replies) return { ok: false, reason: "The visitor declined. Nothing was sent to any other site." };
  const answers = replies.map((r) => {
    if (r.skipped) return { peer: r.desk.peer, amount: null, currency: "", note: r.error };
    if (r.error) return { peer: r.desk.peer, amount: null, currency: "", note: `Could not be reached (${r.error.slice(0, 80)})` };
    return { peer: r.desk.peer, ...readAnswer(r.desk.peer, r.reply, finding ? finding.regime : null) };
  });
  const c = compare(result, answers);
  return {
    ok: true,
    regime: c.regime,
    this_page: { amount: c.ours, currency: finding ? finding.currency : "", text: money(c.ours, finding ? finding.currency : "") },
    verdict: c.verdict,
    desks: answers.map((a) => ({ desk: a.peer.label, site: a.peer.base, amount: a.amount, currency: a.currency, text: money(a.amount, a.currency), note: a.note, same_as_this_page: a.amount === null ? null : a.amount === c.ours })),
    where_the_rules_turn: c.hints,
    note: "Each desk is built and run by someone else. Agreement is not proof and none of this is legal advice.",
  };
}

/** Draw an askOtherDesks() outcome into `box`. */
export function drawOpinions(outcome, box) {
  if (!outcome.ok) { box.replaceChildren(el("p", "Nothing was sent.", "note")); return; }
  const answered = outcome.desks.filter((d) => d.amount !== null).length;
  const verdict = {
    agree: `${answered === 1 ? "The desk that answered agrees" : `All ${answered} desks that answered agree`} with this page.`,
    differ: "The desks do not all give the same amount. Here is where the rules turn:",
    no_answer: "No other desk answered, so there is nothing to compare. This page's own result stands on its sources above.",
  }[outcome.verdict];
  box.replaceChildren(el("p", verdict, `verdict ${outcome.verdict}`));
  if (outcome.where_the_rules_turn.length) { const ul = el("ul"); for (const hint of outcome.where_the_rules_turn) ul.append(el("li", hint)); box.append(ul); }
  const table = el("table", undefined, "opinions");
  const head = el("tr");
  for (const hd of ["Desk", outcome.regime ? `${outcome.regime} compensation` : "EU261 / UK261 compensation", "Note"]) head.append(el("th", hd));
  const mine = el("tr");
  mine.append(el("td", "This page"), el("td", outcome.this_page.text), el("td", outcome.regime ? "Computed by the rules engine; sources above." : "Neither regulation covers this flight."));
  table.append(head, mine);
  for (const d of outcome.desks) {
    const tr = el("tr", undefined, d.same_as_this_page === null ? "" : d.same_as_this_page ? "same" : "other");
    const link = el("a", d.desk);
    link.href = d.site; link.rel = "noopener"; link.target = "_blank";
    const first = el("td"); first.append(link);
    tr.append(first, el("td", d.text), el("td", d.note));
    table.append(tr);
  }
  const foot = el("p", `${outcome.note} A difference tells you which rule to read before you claim. `, "note");
  foot.append(logLink());
  box.append(table, foot);
}

/** Ask and draw. Used by the page's button and by the assistant's action. */
export async function runSecondOpinion(result, box, deps = {}) {
  if (box) box.replaceChildren(el("p", "Waiting for your answer on the card…", "note"));
  const outcome = await askOtherDesks(result, deps);
  if (box) drawOpinions(outcome, box);
  return outcome;
}
