// The actions this site shares with other agent sites, through its action bridge.
// The bridge loads this file in a hidden frame on this site's origin, which has no visitor
// page state. Only the names in the manifest's "actions.agentTools" reach a partner's agents.
import { App } from "../script.js";
import { TRIP_SCHEMA } from "../site-actions.js";

/**
 * Shares the entitlement calculation with every agent site. It returns only what the
 * public page computes for the same input, takes no personal data and keeps nothing.
 */
class BridgeActions {
  /** Every site on the web: the calculation is public, like the page's own form. */
  static EVERY_SITE = ["*"];

  static registerActions(actions) {
    actions.register(BridgeActions.computeAction());
    actions.register(BridgeActions.infoAction());
  }

  static computeAction() {
    return {
      name: "compute_entitlements",
      description: "Compute what EU261, UK261, the US DOT refund rule and Canada APPR give for one trip, with reasons, legal sources and caveats, strongest first. The ONLY source of amounts: never state an amount that is not in its result. Changes nothing. Returns ok false with a reason for bad input.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: TRIP_SCHEMA,
      execute: (args) => App.page.checkEntitlements(args),
    };
  }

  static infoAction() {
    return {
      name: "get_desk_info",
      description: "Read what this desk covers and does not cover, today's date and the engine version. The page's form and result are not visible from here. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => {
        const s = App.page.getState();
        delete s.form_on_page; delete s.result_on_page; delete s.version;
        return s;
      },
    };
  }
}

export const registerActions = BridgeActions.registerActions;
