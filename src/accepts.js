// Reads claude-hud's own words for what a config key accepts (the `accepts` of `hud schema`) and turns
// them into a control spec. Pure JavaScript with no imports, so the page, the build and the tests share it.
// A shape it does not recognise comes back as { type: "json" }: the page then offers raw JSON for that
// key instead of breaking, and the drift report names it.

const STRING = /^"(?:[^"\\]|\\.)*"/;
const NUMBER = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/;
const WORD = /^(?:true|false|null)\b/;
const SEPARATOR = " | ";

/** The value a literal spells, or undefined when it is no JSON (`08`, `"\d"`) or no finite number (`1e999`). */
function literal(text) {
  try {
    const value = JSON.parse(text);
    return typeof value === "number" && !Number.isFinite(value) ? undefined : value;
  } catch {
    return undefined;
  }
}

/** `"a" | 1 | true` as [ "a", 1, true ], or null when the text is anything else. */
function literals(text) {
  const values = [];
  let rest = text;
  while (true) {
    const match = STRING.exec(rest) ?? NUMBER.exec(rest) ?? WORD.exec(rest);
    if (!match) return null;
    const value = literal(match[0]);
    if (value === undefined) return null;
    values.push(value);
    rest = rest.slice(match[0].length);
    if (rest === "") return values;
    if (!rest.startsWith(SEPARATOR)) return null;
    rest = rest.slice(SEPARATOR.length);
  }
}

const strings = (values) => (values && values.length > 0 && values.every((value) => typeof value === "string") ? values : null);

const NUM = "(-?\\d+(?:\\.\\d+)?)";
const RANGE = new RegExp(`^a (whole )?number from ${NUM} to ${NUM}$`);
const AT_LEAST = new RegExp(`^a (whole )?number, ${NUM} or more$`);
const POSITIVE = /^a positive (whole )?number(, or null)?$/;
const TEXT = /^text, up to (\d+) characters$/;
const GROUPS = /^a list of groups, each (\d+) or more of (.+), each element in one group$/;
const COLOR = /^(.+), a 256-color number 0-255, or "#rrggbb"$/;

export function parseAccepts(accepts) {
  if (typeof accepts !== "string") return { type: "json" };
  const text = accepts.trim();

  const union = literals(text);
  if (union) return { type: "enum", values: union };

  let match = RANGE.exec(text);
  if (match) return { type: "number", min: Number(match[2]), max: Number(match[3]), integer: Boolean(match[1]) };
  match = AT_LEAST.exec(text);
  if (match) return { type: "number", min: Number(match[2]), max: undefined, integer: Boolean(match[1]) };
  match = POSITIVE.exec(text);
  if (match) {
    const spec = { min: 0, exclusiveMin: true, integer: Boolean(match[1]) };
    return match[2] ? { type: "optionalNumber", ...spec } : { type: "number", max: undefined, ...spec };
  }
  match = TEXT.exec(text);
  if (match) return { type: "text", maxLength: Number(match[1]) };
  if (text === "one visible character") return { type: "char" };
  if (text.startsWith("an absolute path")) return { type: "path" };

  match = GROUPS.exec(text);
  if (match) {
    const names = strings(literals(match[2]));
    if (names) return { type: "groups", names, minSize: Number(match[1]) };
    return { type: "json" };
  }
  if (text.startsWith("a list of ")) {
    const listed = literals(text.slice("a list of ".length));
    if (listed) return strings(listed) ? { type: "order", names: listed } : { type: "json" };
    return { type: "list" };
  }
  match = COLOR.exec(text);
  if (match) {
    const named = strings(literals(match[1]));
    if (named) return { type: "color", named };
  }
  return { type: "json" };
}
