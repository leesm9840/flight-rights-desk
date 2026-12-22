// second-opinion.js: ask other people's agentic websites the same question, with consent.
//
// A reusable part for any open agentic website that uses the reference runtime. It calls
// the read-only actions other sites share through their action bridge (nsdeploy-actions-v1),
// with no AI model and no key, after the visitor agrees on a card that shows every field
// that will leave the page and the host it goes to. It keeps a log of what was sent and
// what came back, which the visitor can download.
//
// Use it on your own site:
//
//   import { secondOpinion } from "./second-opinion.js";
//   const answers = await secondOpinion({
//     title: "Ask other sites?",
//     why: "This page will send the facts below and show the answers next to its own.",
//     desks: [{ label: "Some Desk", base: "https://some-desk.example/", action: "their_read", args: { ... } }],
//   });
//   // answers: [{ desk, reply, error, ms }]  (null when the visitor declined)
//
// Apache-2.0. Nothing here is specific to flights.

/** Create an element with text and a class. */
export function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

/**
 * Show the consent card. Nothing is sent before the visitor presses Allow.
 *
 * :param title: The card's heading.
 * :param why: One or two sentences on what happens and what is not sent.
 * :param items: A list of {label, host, body} where body is the exact data to send, or {label, host, skip}.
 * :return: A promise of true (Allow) or false.
 */
export function consent(title, why, items) {
  return new Promise((resolve) => {
    const d = el("dialog", undefined, "consent");
    d.setAttribute("aria-labelledby", "consent-title");
    const h = el("h3", title);
    h.id = "consent-title";
    d.append(h, el("p", why));
    for (const it of items) {
      const box = el("div", undefined, "consent-peer");
      box.append(el("strong", `${it.label} · ${it.host}`));
      box.append(it.skip ? el("p", `Not asked: ${it.skip}`, "note") : el("pre", typeof it.body === "string" ? it.body : JSON.stringify(it.body, null, 1)));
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

const bridges = new Map();

/** Find a site's action bridge page from its manifest. The bridge must be on the site's own origin. */
async function bridgeUrl(base) {
  if (!bridges.has(base)) {
    bridges.set(base, (async () => {
      const manifest = await (await fetch(new URL("agent-manifest.json", base))).json();
      if (!manifest.actions || !manifest.actions.bridge) throw new Error("The site publishes no action bridge.");
      const bridge = new URL(manifest.actions.bridge, base);
      if (bridge.origin !== new URL(base).origin) throw new Error("The site's bridge is on another origin.");
      return bridge.href;
    })());
  }
  try { return await bridges.get(base); } catch (error) { bridges.delete(base); throw error; }
}

/**
 * Call one read-only action another site shares through its action bridge.
 *
 * :param base: The folder that holds the other site's agent-manifest.json.
 * :param action: The action's name.
 * :param args: Its arguments.
 * :param transport: The runtime's action-transport module path, when it is not next to this file.
 * :return: What the action returned.
 */
export async function askBridge(base, action, args, transport = "./runtime/action-transport.js") {
  const { ActionBridgeClient } = await import(transport);
  const client = new ActionBridgeClient(await bridgeUrl(base), new URL(base).host);
  try {
    await client.connect();
    return await client.request("execute", { name: action, args, requestId: `so-${Date.now()}-${Math.random().toString(36).slice(2)}`, slyData: {} });
  } finally {
    client.dispose();
  }
}

/** The log of every call this page made: what was sent, to whom, and what came back. */
export const LOG = [];

/** Ask one desk and record the exchange. Never throws. */
export async function askAndLog(desk, ask = askBridge) {
  const started = Date.now();
  const entry = { at: new Date(started).toISOString(), host: new URL(desk.base).host, action: desk.action, sent: desk.args };
  try {
    const reply = await ask(desk.base, desk.action, desk.args);
    entry.received = reply; entry.ms = Date.now() - started;
    LOG.push(entry);
    return { desk, reply, error: null, ms: entry.ms };
  } catch (error) {
    entry.error = String(error.message || error).slice(0, 200); entry.ms = Date.now() - started;
    LOG.push(entry);
    return { desk, reply: null, error: entry.error, ms: entry.ms };
  }
}

/**
 * Ask several desks the same question after one consent card.
 *
 * :param request: {title, why, desks}, each desk {label, base, action, args} or {label, base, skip}.
 * :param deps: Test seams: {consent, ask}.
 * :return: A list of {desk, reply, error, ms}, or null when the visitor declined.
 */
export async function secondOpinion(request, deps = {}) {
  const agree = deps.consent || consent;
  const items = request.desks.map((d) => ({ label: d.label, host: new URL(d.base).host, body: d.args, skip: d.skip }));
  if (!(await agree(request.title, request.why, items))) return null;
  return Promise.all(request.desks.map((d) => (d.skip ? { desk: d, reply: null, error: d.skip, ms: 0, skipped: true } : askAndLog(d, deps.ask))));
}

/** A link that downloads the log as JSON, so the visitor can inspect or keep the exchange. */
export function logLink(text = "Download what was sent and received (JSON)") {
  const a = el("a", text, "log-link");
  a.href = "#";
  a.addEventListener("click", (e) => {
    e.preventDefault();
    const url = URL.createObjectURL(new Blob([JSON.stringify(LOG, null, 1)], { type: "application/json" }));
    const dl = el("a"); dl.href = url; dl.download = "second-opinion-log.json";
    document.body.append(dl); dl.click(); dl.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  return a;
}
