// Registers Flight Rights Desk's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
// Every action wraps a method of App.page in script.js; no rule is copied here.
import { App } from "./script.js";

/** The trip fields every calculation takes. Shared by three actions and the bridge. */
export const TRIP_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["origin", "destination", "carrier", "event"],
  properties: {
    origin: { type: "string", minLength: 3, maxLength: 3, description: "IATA code, first departure of the booking." },
    destination: { type: "string", minLength: 3, maxLength: 3, description: "IATA code, final destination (not a connection)." },
    carrier: { type: "string", minLength: 2, maxLength: 2, description: "IATA code of the operating airline, such as LH." },
    event: { type: "string", enum: ["delay", "cancellation", "denied_boarding", "schedule_change"], description: "What happened." },
    arrival_delay_min: { type: "integer", minimum: 0, maximum: 10080, description: "Minutes late at the final destination." },
    departure_shift_min: { type: "integer", minimum: 0, maximum: 10080, description: "Schedule change: minutes moved earlier." },
    notice_days: { type: "integer", minimum: 0, maximum: 400, description: "Days of notice before departure. Omit if unknown." },
    rerouted: { type: "boolean", description: "Took the airline's re-routing." },
    reroute_depart_early_min: { type: "integer", minimum: 0, maximum: 10080, description: "Re-route left this many minutes early." },
    accepted_alternative: { type: "boolean", description: "Accepted voucher or rebooking instead of refund." },
    extraordinary: { type: "boolean", description: "Airline cites extraordinary circumstances. Omit if not said." },
    within_control: { type: "boolean", description: "Canada: within airline control. Omit if not said." },
    voluntary: { type: "boolean", description: "Gave up the seat voluntarily." },
    fare_paid: { type: "number", minimum: 0, maximum: 1000000, description: "Ticket price, if given." },
    currency: { type: "string", maxLength: 3, description: "Currency of fare_paid." },
    flight_date: { type: "string", format: "date", description: "Scheduled departure date, if known." },
  },
};

/** The same fields without descriptions, for actions whose description points to compute_entitlements.
 * Each model call sends every tool's schema, so this keeps the call small enough for free-tier limits. */
const TRIP_SCHEMA_BRIEF = {
  ...TRIP_SCHEMA,
  properties: Object.fromEntries(Object.entries(TRIP_SCHEMA.properties).map(([k, v]) => {
    const { description, ...rest } = v;
    return [k, rest];
  })),
};

class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.infoAction());
    actions.register(SiteActions.findAction());
    actions.register(SiteActions.computeAction());
    actions.register(SiteActions.showAction());
    actions.register(SiteActions.letterAction());
    actions.register(SiteActions.askOthersAction());
  }

  static infoAction() {
    return {
      name: "get_desk_info",
      description: "Read what this desk covers and does not cover, today's date, and the trip and result shown on the page. Call it before answering what the desk can do.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.getState(),
    };
  }

  static findAction() {
    return {
      name: "find_airports",
      description: "Find airport IATA codes by city, airport name or code. Call it when the visitor names a city or airport instead of a code, and confirm the match with the visitor if several fit. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object", additionalProperties: false, required: ["query"],
        properties: { query: { type: "string", minLength: 2, maxLength: 60, description: "A city, airport name or 3-letter code the visitor gave." } },
      },
      execute: (args) => App.page.findAirports(args.query),
    };
  }

  static computeAction() {
    return {
      name: "compute_entitlements",
      description: "Compute what EU261, UK261, the US DOT refund rule and Canada APPR give for one trip, with reasons, legal sources and caveats, strongest first. The ONLY source of amounts: never state an amount or rule outcome that is not in its result. Call it once you have origin, destination, carrier and event; ask the visitor for any other fact that could change the outcome (arrival delay, notice days, re-routing, extraordinary circumstances). Changes nothing on the page. Returns ok false with a reason for bad input.",
      effect: "read",
      inputSchema: TRIP_SCHEMA,
      execute: (args) => App.page.checkEntitlements(args),
    };
  }

  static showAction() {
    return {
      name: "show_on_page",
      description: "Fill the page's form with the trip and show the result cards there. Call it only when the visitor asks to see the result on the page. Same trip fields as website_compute_entitlements; returns its result and the new page version.",
      effect: "write",
      inputSchema: TRIP_SCHEMA_BRIEF,
      execute: (args) => App.page.showOnPage(args),
    };
  }

  static letterAction() {
    return {
      name: "draft_claim_letter",
      description: "Draft claim letter text for the strongest entitlement, with placeholders for flight number, booking reference and name (do not ask for them). Sends nothing. Call it when the visitor asks for a letter or how to claim. Same trip fields as website_compute_entitlements. Returns ok false when nothing is owed.",
      effect: "read",
      inputSchema: TRIP_SCHEMA_BRIEF,
      execute: (args) => App.page.draftClaimLetter(args),
    };
  }
}

SiteActions.askOthersAction = () => ({
  name: "second_opinion",
  description: "Second opinion: ask other people's passenger-rights websites the same trip and return each one's EU261 or UK261 amount next to this page's. The visitor sees a card with the exact fields first and may decline. Call it only when the visitor asks whether other sites agree or wants a second opinion. Same trip fields as website_compute_entitlements.",
  // "write": it fills the page's form with the trip and, once the visitor agrees, contacts other sites.
  effect: "write",
  inputSchema: TRIP_SCHEMA_BRIEF,
  execute: async (args) => {
    const shown = App.page.showOnPage(args);
    if (!shown.ok) return shown;
    const { runSecondOpinion } = await import("./crosscheck.js");
    return runSecondOpinion(App.page.lastResult, typeof document === "undefined" ? null : document.querySelector("#opinions"), SiteActions.secondOpinionDeps);
  },
});
/** Test seam: {consent, ask} replacements for the consent card and the bridge call. */
SiteActions.secondOpinionDeps = {};
export { SiteActions };

export const registerActions = SiteActions.registerActions;
