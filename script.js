// Page logic for Flight Rights Desk. One page object, App.page, serves both the page's own
// form and the assistant's actions, so both follow the same rules (engine.js).
import { assess, normalizeTrip, setAirports, hasAirports, airport, greatCircleKm, ENGINE_VERSION, EVENTS, EU2026_2202_APPLIES, EU261_COUNTRIES } from "./engine.js";

const MONEY = (amount, currency) => {
  if (amount === null || amount === undefined) return "the full fare you paid";
  const n = Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
  return `${n} ${currency}`;
};

const REGIME_NAMES = {
  EU261: "EU Regulation 261/2004",
  UK261: "UK Regulation 261/2004 (retained)",
  US_DOT: "US DOT automatic refund rule (14 CFR 260)",
  CA_APPR: "Canada Air Passenger Protection Regulations",
};

/** What the desk covers and does not cover. The page's "Coverage" panel renders this too. */
export const COVERAGE = {
  regimes: Object.values(REGIME_NAMES),
  not_covered: [
    "meals, hotels and other care while you wait",
    "lost, delayed or damaged baggage",
    "codeshare and multi-ticket edge cases",
    "airlines not in the carrier table: they count as non-EU, non-UK and small for Canada",
    "the claim deadlines and procedures added by Regulation (EU) 2026/2202",
    "sending a claim, filing a complaint or contacting an airline",
  ],
  note: "This desk computes entitlements from the published rules. It is not legal advice, and an airline or court may decide differently on facts the desk cannot see.",
};

const FIELDS = ["origin", "destination", "carrier", "event", "arrival_delay_min", "departure_shift_min",
  "notice_days", "rerouted", "reroute_depart_early_min", "accepted_alternative", "extraordinary",
  "within_control", "voluntary", "fare_paid", "currency", "flight_date"];

function plainFinding(f) {
  return {
    regime: f.regime,
    rule: REGIME_NAMES[f.regime],
    outcome: f.kind,
    amount: f.kind === "none" ? 0 : f.amount,
    amount_text: f.kind === "compensation" ? MONEY(f.amount, f.currency)
      : f.kind === "refund" ? MONEY(f.amount, f.currency) : "nothing owed",
    currency: f.currency,
    reasons: f.reasons.slice(),
    sources: f.sources.slice(),
    caveats: f.caveats.slice(),
  };
}

function summarize(findings) {
  if (!findings.length) return "None of the four passenger-rights rules this desk knows covers this route.";
  return findings.map((f) => {
    if (f.outcome === "compensation") return `${f.rule}: ${f.amount_text} compensation.`;
    if (f.outcome === "refund") return `${f.rule}: a full refund (${f.amount_text}) if you do not travel or decline the alternative.`;
    return `${f.rule}: nothing owed (${f.reasons[f.reasons.length - 1]}).`;
  }).join(" ");
}

/**
 * The page object. Methods validate first and return {ok: false, reason, field} without
 * changing anything when they refuse.
 */
export class Page {
  constructor() {
    this.version = 0;
    this.lastResult = null;
    this.form = null;
  }

  /** Plain JSON copy of what the page shows. */
  getState() {
    const now = new Date();
    // The visitor's own calendar date. UTC would still say yesterday in Seoul until 09:00
    // and already say tomorrow in New York every evening.
    const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
    return {
      site: "Flight Rights Desk",
      engine_version: ENGINE_VERSION,
      today: today.toISOString().slice(0, 10),
      today_text: today.toUTCString().slice(0, 16),
      events: EVENTS.slice(),
      eu_2026_2202_applies_from: EU2026_2202_APPLIES,
      coverage: JSON.parse(JSON.stringify(COVERAGE)),
      version: this.version,
      form_on_page: this.form ? { ...this.form } : null,
      result_on_page: this.lastResult ? JSON.parse(JSON.stringify(this.lastResult)) : null,
    };
  }

  /** Look up airports by IATA code, city or name. Read-only. */
  findAirports(query) {
    const q = String(query || "").trim();
    if (q.length < 2) return { ok: false, reason: "Give at least 2 letters of a code, city or airport name.", field: "query" };
    const table = Page.table;
    const upper = q.toUpperCase(), lower = q.toLowerCase();
    const out = [];
    if (q.length === 3 && Object.hasOwn(table, upper)) out.push(upper);
    for (const code of Object.keys(table)) {
      if (out.length >= 8) break;
      if (code === upper) continue;
      const [name, , , , city] = table[code];
      if (city.toLowerCase().includes(lower) || name.toLowerCase().includes(lower)) out.push(code);
    }
    return {
      ok: true,
      matches: out.map((c) => { const a = airport(c); return { code: c, name: a.name, city: a.city, country: a.country }; }),
    };
  }

  /** Compute entitlements for a trip. Read-only: the page does not change. */
  checkEntitlements(input) {
    const n = normalizeTrip(Page.pick(input));
    if (!n.ok) return { ok: false, reason: n.reason, field: n.reason.split(" ")[0] };
    const t = n.trip;
    const findings = assess(t).map(plainFinding);
    const o = airport(t.origin), d = airport(t.destination);
    return {
      ok: true,
      trip: t,
      route: `${o.city} (${t.origin}, ${o.country}) to ${d.city} (${t.destination}, ${d.country})`,
      distance_km: Math.round(greatCircleKm(t.origin, t.destination)),
      intra_eu: EU261_COUNTRIES.has(o.country) && EU261_COUNTRIES.has(d.country),
      findings,
      summary: summarize(findings),
      not_legal_advice: COVERAGE.note,
    };
  }

  /** Fill the page's form with a trip and show its result. The visitor can change it. */
  showOnPage(input) {
    const r = this.checkEntitlements(input);
    if (!r.ok) return r;
    this.form = { ...r.trip };
    this.lastResult = r;
    this.version += 1;
    Page.render(this);
    return { ...r, version: this.version };
  }

  /** A claim letter built from the computed findings. Read-only; sends nothing. */
  draftClaimLetter(input) {
    const r = this.checkEntitlements(input);
    if (!r.ok) return r;
    const owed = r.findings.filter((f) => f.outcome !== "none");
    if (!owed.length) {
      return { ok: false, reason: "The rules this desk knows give nothing for this trip, so there is no claim to write.", field: "event" };
    }
    const f = owed[0];
    const t = r.trip;
    const date = t.flight_date || "[flight date]";
    const what = { delay: "was delayed", cancellation: "was cancelled", denied_boarding: "denied me boarding", schedule_change: "was rescheduled" }[t.event];
    const ask = f.outcome === "refund"
      ? `a full refund of ${f.amount_text}`
      : `compensation of ${f.amount_text}`;
    const lines = [
      `To: ${t.carrier} customer relations`,
      `Subject: Claim under ${f.rule}, flight ${t.carrier}[flight number] on ${date}`,
      "",
      "Dear Sir or Madam,",
      "",
      `My flight from ${r.route} on ${date}, operated by ${t.carrier}, ${what}.`
        + (t.event === "delay" || t.rerouted ? ` I reached my final destination ${t.arrival_delay_min} minutes after the scheduled time.` : ""),
      "",
      `Under ${f.rule} (${f.sources.filter((s) => s.startsWith("Art") || s.startsWith("14 CFR") || s.startsWith("SOR") || s.startsWith("Regulation") || s.startsWith("UK")).join("; ")}), I am entitled to ${ask}.`,
      t.extraordinary ? "You have said the disruption was caused by extraordinary circumstances. Please send me the specific cause and the evidence for it in writing." : "",
      "",
      "Please pay this to me within 14 days and confirm in writing.",
      "",
      "Booking reference: [booking reference]",
      "Name: [your name]",
      "",
      "Yours faithfully,",
      "[your name]",
    ].filter((l, i, a) => !(l === "" && a[i - 1] === ""));
    return {
      ok: true,
      rule: f.rule,
      asks_for: ask,
      letter: lines.join("\n"),
      placeholders: ["[flight number]", "[booking reference]", "[your name]"].concat(t.flight_date ? [] : ["[flight date]"]),
      note: "The desk only drafts this text. It sends nothing and contacts no airline.",
    };
  }

  static pick(input) {
    const out = {};
    for (const k of FIELDS) if (input && Object.hasOwn(input, k) && input[k] !== undefined) out[k] = input[k];
    return out;
  }

  /** Draw the form and the result panel from the page object. Does nothing without a DOM. */
  static render(page) {
    if (typeof document === "undefined") return;
    const form = document.querySelector("#trip-form");
    if (form && form.elements && page.form) {
      for (const k of FIELDS) {
        const el = form.elements[k];
        if (!el) continue;
        const v = page.form[k];
        if (el.type === "checkbox") el.checked = Boolean(v);
        else el.value = v === null || v === undefined ? "" : String(v);
      }
    }
    const err = document.querySelector("#form-error");
    if (err) err.textContent = "";
    const panel = document.querySelector("#result");
    if (!panel) return;
    panel.replaceChildren();
    const r = page.lastResult;
    if (!r) return;
    const h = document.createElement("h3");
    h.textContent = r.route;
    const meta = document.createElement("p");
    meta.className = "meta";
    meta.textContent = `${r.distance_km.toLocaleString("en")} km great-circle distance · engine ${ENGINE_VERSION}`;
    panel.append(h, meta);
    if (!r.findings.length) {
      const p = document.createElement("p");
      p.textContent = r.summary;
      panel.append(p);
    }
    for (const f of r.findings) {
      const card = document.createElement("article");
      card.className = `finding ${f.outcome}`;
      const title = document.createElement("h4");
      title.textContent = f.rule;
      const amount = document.createElement("p");
      amount.className = "amount";
      amount.textContent = f.outcome === "compensation" ? `${f.amount_text} compensation`
        : f.outcome === "refund" ? `Full refund: ${f.amount_text}` : "Nothing owed";
      const why = document.createElement("ul");
      for (const x of f.reasons) { const li = document.createElement("li"); li.textContent = x; why.append(li); }
      const src = document.createElement("p");
      src.className = "sources";
      src.textContent = `Sources: ${f.sources.join(" · ")}`;
      card.append(title, amount, why, src);
      for (const c of f.caveats) { const p = document.createElement("p"); p.className = "caveat"; p.textContent = c; card.append(p); }
      panel.append(card);
    }
    const note = document.createElement("p");
    note.className = "note";
    note.textContent = r.not_legal_advice;
    panel.append(note);
  }

  /** Read the page form into trip arguments with the right types. */
  static readForm(form) {
    const num = (k) => { const v = form.elements[k].value.trim(); return v === "" ? 0 : Number(v); };
    const opt = (k) => { const v = form.elements[k].value.trim(); return v === "" ? null : Number(v); };
    const tri = (k) => { const v = form.elements[k].value; return v === "" ? null : v === "true"; };
    return {
      origin: form.elements.origin.value, destination: form.elements.destination.value,
      carrier: form.elements.carrier.value, event: form.elements.event.value,
      arrival_delay_min: num("arrival_delay_min"), departure_shift_min: num("departure_shift_min"),
      notice_days: opt("notice_days"), rerouted: form.elements.rerouted.checked,
      reroute_depart_early_min: num("reroute_depart_early_min"),
      accepted_alternative: form.elements.accepted_alternative.checked,
      extraordinary: tri("extraordinary"), within_control: tri("within_control"),
      voluntary: form.elements.voluntary.checked, fare_paid: opt("fare_paid"),
      currency: form.elements.currency.value.trim().toUpperCase(),
      flight_date: form.elements.flight_date.value || null,
    };
  }
}

export class App {
  static page = null;
}

Page.table = null;

/** Load the airport table once. Tests call setAirports() and Page.useTable() first. */
export async function loadAirports() {
  if (Page.table) return;
  const res = await fetch(new URL("./data/airports.json", import.meta.url));
  Page.useTable(await res.json());
}

Page.useTable = (table) => { Page.table = table; setAirports(table); };

if (typeof window !== "undefined") {
  await loadAirports();
}
App.page = new Page();

if (typeof document !== "undefined" && typeof window !== "undefined") {
  const form = document.querySelector("#trip-form");
  if (form) {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const r = App.page.showOnPage(Page.readForm(form));
      const err = document.querySelector("#form-error");
      if (!r.ok && err) err.textContent = r.reason;
      else document.querySelector("#result")?.focus();
    });
  }
  // Second opinion: offered once the page shows a result, cleared when the result changes.
  const resultBox = document.querySelector("#result");
  const second = document.querySelector("#second-opinion");
  const opinions = document.querySelector("#opinions");
  const askOthers = document.querySelector("#ask-others");
  if (resultBox && second && opinions && askOthers) {
    new MutationObserver(() => { second.hidden = !App.page.lastResult; opinions.replaceChildren(); }).observe(resultBox, { childList: true });
    askOthers.addEventListener("click", async () => {
      if (!App.page.lastResult) return;
      askOthers.disabled = true;
      try {
        const { runSecondOpinion } = await import("./crosscheck.js");
        await runSecondOpinion(App.page.lastResult, opinions);
      } finally { askOthers.disabled = false; }
    });
  }
}

export { hasAirports };
