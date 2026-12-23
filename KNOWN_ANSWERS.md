# Known-answer case files (`known-answer-cases/0.1`)

A case file is one JSON file of questions whose answer is written down somewhere: a regulation, a court ruling, a standard, a published table. Each question is sent to one read-only action that an agentic website shares through its action bridge, and the reply is checked against the file.

It exists because agreement between agent sites is not proof. Two desks can share the same mistake. A case with a cited answer can show which desk is right.

- A desk can publish a file **about itself**: put `known-answers.json` next to `agent-manifest.json`. Any site can then test the desk before it trusts it.
- Anyone can write a file **about somebody else's desk** and host it anywhere that serves JSON over https.
- No adapter code is needed on the side that runs the file. The file carries the desk's own argument names.

Runner: [`known-answers.js`](known-answers.js), one file, Apache-2.0. Try it on the [Second Opinion Lab](https://leesm9840.github.io/flight-rights-desk/lab.html#cases). This desk's own file: [`known-answers.json`](known-answers.json).

## The file

```json
{
  "format": "known-answer-cases/0.1",
  "title": "EU261 and UK261 compensation: cases the rule text settles",
  "field": "air-passenger-rights",
  "desk": { "label": "Flight Rights Desk", "action": "compute_entitlements" },
  "author": "Seungmin Lee",
  "updated": "2026-12-23",
  "cases": [
    {
      "id": "paris-to-madrid-3-h-00-late",
      "say": "Paris to Madrid, 3 h 00 late",
      "args": { "origin": "CDG", "destination": "MAD", "carrier": "AF", "event": "delay", "arrival_delay_min": 180 },
      "expect": [
        { "path": "/ok", "equals": true },
        { "path": "/findings", "some": { "regime": "EU261", "outcome": "compensation", "amount": 250, "currency": "EUR" } }
      ],
      "source": "Regulation (EC) No 261/2004 Art. 7(1)(a); CJEU Sturgeon C-402/07 (3 hours or more)"
    }
  ]
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `format` | yes | Always `known-answer-cases/0.1`. |
| `desk.action` | yes | The name of the shared read-only action to call. |
| `desk.base` | no | The https folder that holds the desk's `agent-manifest.json`. Leave it out when the file is about the desk that hosts it. |
| `desk.label` | no | A name to show. The host is shown when it is missing. |
| `title`, `field`, `author`, `updated`, `note` | no | Shown to the person who runs the file. |
| `cases` | yes | 1 to 200 cases. |

Each case:

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | Unique in the file. |
| `say` | no | The case in plain words. |
| `args` | yes | The exact arguments of the action, in the desk's own names. |
| `expect` | yes | One or more checks. Every check must pass. |
| `source` | yes | The text that settles the answer: article, paragraph, ruling, table. |

## Checks

A check has a `path` and exactly one kind. The path is a JSON Pointer (RFC 6901) into the reply; `""` is the whole reply.

| Kind | Passes when |
| --- | --- |
| `equals` | the value at the path is exactly this JSON value |
| `some` | the value is a list, and one item carries every key and value given |
| `none` | the value is a list, and no item carries every key and value given |
| `includes` | the value, read as text, contains this word or phrase (case does not matter) |
| `excludes` | the value, read as text, does not contain it |

A missing path fails `equals`, `some`, `none` and `includes`. A missing list is not treated as an empty list.

The right answer can be to decline. A case can expect `{ "path": "/ok", "equals": false }`.

## How a file is run

1. The runner reads the file (https, or the runner's own site) and checks the format. A file that breaks the format is not run.
2. The person sees a consent card: the desk's host, the action, the number of cases and the first case's arguments. Nothing is sent before they agree.
3. Each case is sent through the desk's action bridge, with no AI model and no key.
4. Each reply is marked as a match, a mismatch (with what the reply had at the failing path) or no answer. No answer is counted apart from a wrong answer.
5. The full exchange can be downloaded as JSON.

A desk's bridge may refuse arguments that break the action's input schema before the action runs. The runner shows that as no answer. To test a refusal, use arguments that fit the schema.

## Check a file before you publish it

```shell
node tools/check-cases.mjs known-answers.json
```

It reads the file only and calls nothing.

## Limits

- The cases and expected answers are the author's. A match means the desk agrees with the file. Read the source next to each case.
- A file tests the cases in it and nothing else. Passing 14 cases does not make a desk right about the 15th.
- A desk can pass its own file and still be wrong. A file written by someone else is stronger evidence than a file a desk writes about itself.
- Checks compare values. They cannot judge free text beyond `includes` and `excludes`.
- Version 0.1 is in use on one site. The format may change; the `format` field says which version a file follows.
