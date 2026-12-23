# Flight Rights Desk

**An open agentic website that tells delayed, cancelled or bumped air passengers what the rules say they are owed — computed by a deterministic engine in the browser, never guessed by a language model.**

Live: https://leesm9840.github.io/flight-rights-desk/ · Network URL: `https://leesm9840.github.io/flight-rights-desk/flight_rights_desk` · Spec: [Open Agentic Web MVP](https://github.com/cognizant-ai-labs/agentic-web)

## Why

Language models get passenger-rights law wrong. In the Hold the Line benchmark (200 seeded passenger cases, 19 Dec 2026), a model answering on its own named the right entitlement **43.5%** of the time; the same model calling this engine as a tool did **97.0%**. The most common error of the model alone was telling people they were owed compensation when nothing was owed — a mistake that costs passengers time and trust.

So on this site the model only does what it is good at — turning "my Lufthansa flight to New York landed five hours late" into structured facts and explaining the result. Every amount, threshold and rule outcome comes from `engine.js`, and every finding carries the article it rests on.

## What it does

- **Rules computed:** EU Regulation 261/2004 (Art. 3 scope, Art. 5 notice, Art. 7 amounts and halving, Art. 8 refund, CJEU Sturgeon 3-hour rule), the UK retained version with GBP amounts, the US DOT automatic refund rule (14 CFR 260.2), and Canada's Air Passenger Protection Regulations (SOR/2019-150). Regulation (EU) 2026/2202 (in force 22 Oct 2026, applying 12 months later) adds a caveat for flights from 22 Oct 2027.
- **For visitors:** a plain form, and an assistant (bring your own LLM key) that asks for the missing facts, runs the engine, explains each finding with its source and drafts a claim letter with placeholders. It sends nothing and contacts no airline.
- **Two agents:** `flight_rights_assistant` talks to the visitor and runs the engine; `claim_letter_writer` is an internal agent that only drafts the letter. It is the only agent offered `draft_claim_letter`, and it cannot see the chat: it gets the trip facts and nothing else.
- **Second opinion:** after a result, one button asks other people's passenger-rights desks on the open agentic web the same question and puts the answers side by side. It calls each desk's read-only action bridge directly, with no AI model and no key, after a consent card that shows the exact fields sent (route, airline, what happened, delay, notice; never a name or booking). When the amounts differ, the page says which article the difference turns on. A desk that cannot be reached is shown as "no answer". The desks are listed in `crosscheck.js`.
- **Second Opinion Lab** (`lab.html`): known-answer questions for other people's desks. 13 flight cases, each with the article that settles it, and 14 allergen ingredients from Annex II of Regulation (EU) No 1169/2011, sent through each desk's shared read after one consent card. This page's engine sits the same flight test. `second-opinion.js` is the reusable part: one file any site on the reference runtime can import to ask other sites the same question with consent, no model and no key, and a downloadable log of what was sent and received.
- **Known-answer case files** (`known-answers.js`, format in [KNOWN_ANSWERS.md](KNOWN_ANSWERS.md)): the lab's two tests each needed an adapter written here; a case file needs none. One JSON file names a shared read-only action, each case's exact arguments, the checks the reply must pass and the source that settles the answer. A desk can publish one about itself as `known-answers.json` next to its manifest, and anyone can write one about somebody else's desk. This desk publishes [its own](known-answers.json) (14 cases, generated from the lab's cases by `tools/make-known-answers.mjs`), so any site can test it the way the lab tests others. `lab.html#cases` runs any file after a consent card; `node tools/check-cases.mjs <file>` checks one before publishing.
- **The assistant can ask too:** `second_opinion` is a sixth website action. The model never sees more than the amounts and notes that come back, and is told to report them as returned.
- **For other agent websites:** the network `flight_rights_desk` can be called by any agentic travel, booking or airline site after its visitor agrees. The action bridge shares one read with every origin, `compute_entitlements` (plus `get_desk_info`): the same calculation the page does, with no personal data and no state.

| Action | Effect | Wraps |
| --- | --- | --- |
| `get_desk_info` | read | `App.page.getState()` — coverage, limits, today, current page result |
| `find_airports` | read | `App.page.findAirports()` — 4,009 IATA airports (OurAirports, public domain) |
| `compute_entitlements` | read | `App.page.checkEntitlements()` → `engine.js assess()` |
| `show_on_page` | write | `App.page.showOnPage()` — fills the form and result cards |
| `second_opinion` | write (asks first) | `crosscheck.js runSecondOpinion()` — other desks' answers next to this page's |
| `draft_claim_letter` | read | `App.page.draftClaimLetter()` — text only, placeholders for name and booking |

## Correctness

- `engine.js` is a line-by-line port of the Python engine in [Hold the Line](https://github.com/leesm9840/hold-the-line) (hand-written tests tied to articles of each regulation).
- `tests/parity.test.mjs` runs both engines on **5,000 generated trips** (all regimes, band edges, notice and delay boundaries, extraordinary circumstances, re-routing) and requires identical findings: 5,000 / 5,000. Regenerate with `python3 tests/gen_parity_cases.py <hold-the-line> 5000`.
- `tests/agentified.test.mjs` (from the agentify-website skill) checks the network, manifest, actions, bridge and grounding rules with the real runtime and a scripted model; `tests/page.test.mjs` checks the page object.
- `tests/known-answers.test.mjs` checks the case-file format, each kind of check, and that this desk's published file is the generated one and passes on this desk's own engine when asked the way the bridge asks.

```shell
node --test "tests/*.test.mjs"     # 35 tests
node <agentic-web>/skills/agentify-website/scripts/build_network.mjs flight_rights_desk.hocon --manifest agent-manifest.json --check
node <agentic-web>/skills/agentify-website/scripts/serve_site.mjs . --port 8080
```

## Limits

Not legal advice. Not modelled: meals and hotels, baggage, codeshare edge cases, carriers outside the built-in table (treated as non-EU, non-UK and small for Canada), and the new claim procedures of Regulation (EU) 2026/2202. `write` actions run without a dialog (spec section 3.1 gap in the reference runtime). The LLM provider must allow browser (CORS) requests. The network file, including instructions, is public.

## Credits

Runtime: `runtime/` is the patched nsdeploy runtime from the agentify-website skill (Apache-2.0), unchanged. Site, engine port and tests: Seungmin Lee, Apache-2.0.
