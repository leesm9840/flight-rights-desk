// Second opinion: ask other, independently built passenger-rights desks on the open agentic
// web the same question this page just answered, and show the answers side by side.
//
// Each desk publishes an action bridge (nsdeploy-actions-v1) that shares a read-only
// calculation with every site. This module calls that read directly, with no AI model and
// no key, after the visitor agrees on a card that shows exactly what is sent and to whom.
// Only trip facts leave the page: airports, airline, what happened, delay and notice.
//
// The pure parts (buildRequests, readAnswer, compare) run in Node for the tests.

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
// Browser part: consent card, bridge calls and the table.

function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

/** Ask the visitor before anything is sent. Resolves true on Allow. */
function consent(requests) {
  return new Promise((resolve) => {
    const d = el("dialog", undefined, "consent");
    d.setAttribute("aria-labelledby", "consent-title");
    const h = el("h3", "Ask other sites?");
    h.id = "consent-title";
    d.append(h, el("p", "This page will send the trip facts below to these sites and show their answers next to its own. No name, booking reference or other personal detail is sent. No AI model is used."));
    for (const r of requests) {
      const box = el("div", undefined, "consent-peer");
      box.append(el("strong", `${r.peer.label} · ${new URL(r.peer.base).host}`));
      box.append(r.skip ? el("p", `Not asked: ${r.skip}`, "note") : el("pre", JSON.stringify(r.args, null, 1)));
      d.append(box);
    }
    const row = el("p", undefined, "consent-buttons");
    const allow = el("button", "Allow and ask");
    const cancel = el("button", "Cancel", "secondary");
    allow.type = cancel.type = "button";
    row.append(allow, cancel);
    d.append(row);
    const done = (v) => { d.close(); d.remove(); resolve(v); };
    allow.onclick = () => done(true);
    cancel.onclick = () => done(false);
    d.addEventListener("cancel", (e) => { e.preventDefault(); done(false); });
    document.body.append(d);
    d.showModal();
    allow.focus();
  });
}

/** Call one desk's shared read through its action bridge. */
async function askPeer(peer, args) {
  const { ActionBridgeClient } = await import("./runtime/action-transport.js");
  const manifest = await (await fetch(new URL("agent-manifest.json", peer.base))).json();
  const bridge = new URL(manifest.actions.bridge, peer.base);
  if (bridge.origin !== new URL(peer.base).origin) throw new Error("The desk's bridge is on another origin.");
  const client = new ActionBridgeClient(bridge.href, peer.label);
  try {
    await client.connect();
    return await client.request("execute", { name: peer.action, args, requestId: `fr-${Date.now()}-${Math.random().toString(36).slice(2)}`, slyData: {} });
  } finally {
    client.dispose();
  }
}

function money(amount, currency) {
  return amount === null ? "no answer" : amount === 0 ? "nothing owed" : `${amount} ${currency}`.trim();
}

/** Run the whole second opinion for a result and draw it into `box`. */
export async function runSecondOpinion(result, box) {
  const requests = buildRequests(result);
  box.replaceChildren();
  if (!(await consent(requests))) { box.append(el("p", "Nothing was sent.", "note")); return null; }
  box.append(el("p", "Asking…", "note"));
  const finding = governingFinding(result);
  const answers = await Promise.all(requests.map(async (r) => {
    if (r.skip) return { peer: r.peer, amount: null, currency: "", note: r.skip };
    try {
      return { peer: r.peer, ...readAnswer(r.peer, await askPeer(r.peer, r.args), finding ? finding.regime : null) };
    } catch (error) {
      return { peer: r.peer, amount: null, currency: "", note: `Could not be reached (${String(error.message || error).slice(0, 80)})` };
    }
  }));
  const c = compare(result, answers);
  const table = el("table", undefined, "opinions");
  const head = el("tr");
  for (const hd of ["Desk", c.regime ? `${c.regime} compensation` : "EU261 / UK261 compensation", "Note"]) head.append(el("th", hd));
  table.append(head);
  const mine = el("tr");
  mine.append(el("td", "This page"), el("td", money(c.ours, finding ? finding.currency : "")), el("td", finding ? "" : "Neither regulation covers this flight."));
  table.append(mine);
  for (const a of answers) {
    const tr = el("tr", undefined, a.amount === null ? "" : a.amount === c.ours ? "same" : "other");
    const link = el("a", a.peer.label);
    link.href = a.peer.base; link.rel = "noopener"; link.target = "_blank";
    const first = el("td"); first.append(link);
    tr.append(first, el("td", money(a.amount, a.currency)), el("td", a.note));
    table.append(tr);
  }
  const verdict = {
    agree: `All ${c.answered} ${c.answered === 1 ? "desk that answered agrees" : "desks that answered agree"} with this page.`,
    differ: "The desks do not all give the same amount. Here is where the rules turn:",
    no_answer: "No other desk answered, so there is nothing to compare. This page's own result stands on its sources above.",
  }[c.verdict];
  box.replaceChildren(el("p", verdict, `verdict ${c.verdict}`));
  if (c.hints.length) { const ul = el("ul"); for (const hint of c.hints) ul.append(el("li", hint)); box.append(ul); }
  box.append(table, el("p", "Each desk is built and run by someone else. Agreement is not proof and none of this is legal advice; a difference tells you which rule to read before you claim.", "note"));
  return { answers, comparison: c };
}
