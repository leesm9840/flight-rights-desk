// known-answers.js: a small file format for questions whose answer is written down, and a
// runner that asks them through a desk's public action bridge.
//
// The lab's two built-in tests each needed an adapter written on this site. A case file
// needs none: it names one shared read-only action, gives each case's exact arguments in the
// desk's own argument names, the checks the reply must pass, and the source that settles the
// answer. A desk can publish one for itself as known-answers.json next to its
// agent-manifest.json. Anyone can also write one for somebody else's desk.
//
// The pure parts (at, judge, validate, deskOf, runCases) run in Node. Apache-2.0.
// Nothing here is specific to flights. The format is described in KNOWN_ANSWERS.md.

export const FORMAT = "known-answer-cases/0.1";

/** The kinds of check a case can make on a reply. Each check has a path and exactly one of these. */
export const KINDS = ["equals", "some", "none", "includes", "excludes"];

const MAX_CASES = 200;

/**
 * Read a value out of a reply with a JSON Pointer (RFC 6901).
 *
 * :param value: The reply.
 * :param path: "" for the whole reply, or "/a/0/b".
 * :return: The value there, or undefined when the path does not exist.
 */
export function at(value, path) {
  if (path === "") return value;
  let here = value;
  for (const raw of path.slice(1).split("/")) {
    if (here === null || typeof here !== "object") return undefined;
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (!Object.prototype.hasOwnProperty.call(here, key)) return undefined;
    here = here[key];
  }
  return here;
}

function same(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && same(a[k], b[k]));
}

/** Does `item` carry every key of `want` with the same value? */
function carries(item, want) {
  return item !== null && typeof item === "object" && Object.keys(want).every((k) => same(item[k], want[k]));
}

function text(value) {
  return (typeof value === "string" ? value : JSON.stringify(value === undefined ? null : value)).toLowerCase();
}

/**
 * Apply one check to a reply.
 *
 * :param reply: What the desk's action returned.
 * :param check: {path, equals | some | none | includes | excludes}.
 * :return: true when the reply passes.
 */
export function passes(reply, check) {
  const got = at(reply, check.path);
  if ("equals" in check) return same(got, check.equals);
  if ("some" in check) return Array.isArray(got) && got.some((item) => carries(item, check.some));
  if ("none" in check) return Array.isArray(got) && !got.some((item) => carries(item, check.none));
  if ("includes" in check) return got !== undefined && text(got).includes(String(check.includes).toLowerCase());
  if ("excludes" in check) return !text(got).includes(String(check.excludes).toLowerCase());
  return false;
}

/**
 * Judge a reply against a case's checks. Every check must pass.
 *
 * :param reply: What the desk's action returned.
 * :param expect: The case's list of checks.
 * :return: {ok, failed}, where failed lists each failed check with what the reply had at its path.
 */
export function judge(reply, expect) {
  const failed = expect.filter((c) => !passes(reply, c)).map((c) => ({ check: c, got: at(reply, c.path) }));
  return { ok: failed.length === 0, failed };
}

function pairs(want) {
  return Object.entries(want).map(([k, v]) => `${k} ${JSON.stringify(v)}`).join(", ");
}

/** Say one check in words, for the table and for error messages. */
export function describe(check) {
  const where = check.path === "" ? "the reply" : check.path;
  if ("equals" in check) return `${where} is ${JSON.stringify(check.equals)}`;
  if ("some" in check) return `${where} has an item with ${pairs(check.some)}`;
  if ("none" in check) return `${where} has no item with ${pairs(check.none)}`;
  if ("includes" in check) return `${where} mentions "${check.includes}"`;
  if ("excludes" in check) return `${where} does not mention "${check.excludes}"`;
  return `${where}: unknown check`;
}

function isObject(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }

/**
 * Check that a parsed case file follows the format. Reads nothing from the network.
 *
 * :param file: The parsed JSON.
 * :return: A list of problems in plain words. Empty when the file is usable.
 */
export function validate(file) {
  const problems = [];
  if (!isObject(file)) return ["The file is not a JSON object."];
  if (file.format !== FORMAT) problems.push(`"format" must be "${FORMAT}".`);
  if (!isObject(file.desk) || typeof file.desk.action !== "string" || !file.desk.action) problems.push('"desk.action" must name the shared action to call.');
  if (isObject(file.desk) && file.desk.base !== undefined) {
    let ok = false;
    try { const u = new URL(file.desk.base); ok = u.protocol === "https:" || u.hostname === "localhost" || u.hostname === "127.0.0.1"; } catch { ok = false; }
    if (!ok) problems.push('"desk.base" must be an https address (the folder that holds the desk\'s agent-manifest.json).');
  }
  if (!Array.isArray(file.cases) || file.cases.length === 0) return [...problems, '"cases" must be a list with at least one case.'];
  if (file.cases.length > MAX_CASES) problems.push(`A file may hold at most ${MAX_CASES} cases.`);
  const seen = new Set();
  file.cases.slice(0, MAX_CASES).forEach((c, i) => {
    const name = isObject(c) && typeof c.id === "string" && c.id ? `Case "${c.id}"` : `Case ${i + 1}`;
    if (!isObject(c)) { problems.push(`${name} is not an object.`); return; }
    if (typeof c.id !== "string" || !c.id) problems.push(`${name} needs an "id".`);
    else if (seen.has(c.id)) problems.push(`${name}: the id is used twice.`);
    else seen.add(c.id);
    if (!isObject(c.args)) problems.push(`${name} needs "args": the exact arguments of the action.`);
    if (typeof c.source !== "string" || c.source.trim().length < 5) problems.push(`${name} needs a "source": the text that settles the answer.`);
    if (!Array.isArray(c.expect) || c.expect.length === 0) { problems.push(`${name} needs "expect": at least one check.`); return; }
    c.expect.forEach((k, j) => {
      if (!isObject(k) || typeof k.path !== "string" || (k.path !== "" && !k.path.startsWith("/"))) { problems.push(`${name}, check ${j + 1}: "path" must be "" or start with "/".`); return; }
      const kinds = KINDS.filter((kind) => kind in k);
      if (kinds.length !== 1) { problems.push(`${name}, check ${j + 1}: use exactly one of ${KINDS.join(", ")}.`); return; }
      if ((kinds[0] === "some" || kinds[0] === "none") && !isObject(k[kinds[0]])) problems.push(`${name}, check ${j + 1}: "${kinds[0]}" takes an object of keys and values.`);
      if ((kinds[0] === "includes" || kinds[0] === "excludes") && (typeof k[kinds[0]] !== "string" || !k[kinds[0]])) problems.push(`${name}, check ${j + 1}: "${kinds[0]}" takes a word or phrase.`);
    });
  });
  return problems;
}

/**
 * The desk a case file is about. A file that names no base is about the desk that hosts it.
 *
 * :param file: A valid case file.
 * :param fileUrl: The address the file was read from.
 * :return: {label, base, action}.
 */
export function deskOf(file, fileUrl) {
  const base = file.desk.base ? new URL(file.desk.base).href : new URL(".", fileUrl).href;
  return { label: file.desk.label || new URL(base).host, base, action: file.desk.action };
}

/**
 * Ask every case of a file, one after another, and judge each reply.
 *
 * :param file: A valid case file.
 * :param desk: {base, action}, from deskOf().
 * :param ask: async ({base, action, args}) => {reply, error}. Never throws.
 * :param onRow: Called with each row as it is judged.
 * :return: {rows, asked, answered, ok}. A row is {case, mark, failed, error}, mark "ok", "no" or "none".
 */
export async function runCases(file, desk, ask, onRow = () => {}) {
  const rows = [];
  for (const c of file.cases) {
    const a = await ask({ base: desk.base, action: desk.action, args: c.args });
    let row;
    if (a.error || a.reply === null || a.reply === undefined) row = { case: c, mark: "none", failed: [], error: a.error || "no reply" };
    else { const verdict = judge(a.reply, c.expect); row = { case: c, mark: verdict.ok ? "ok" : "no", failed: verdict.failed, error: null }; }
    rows.push(row);
    onRow(row);
  }
  const answered = rows.filter((r) => r.mark !== "none").length;
  return { rows, asked: rows.length, answered, ok: rows.filter((r) => r.mark === "ok").length };
}
