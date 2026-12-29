// A14 rule 6: anything that looks like a key or password is hidden before it
// goes into a title, prompt, note or the saved log. Shared, because the page
// also shortens titles, and a shortened key is no longer recognised.
// Every pattern here starts at a fixed word or is bounded, so a huge line stays fast.

export const HIDDEN = "[hidden]";

/** Keys that are recognised by their own shape, wherever they stand. */
const KEY_PATTERNS: RegExp[] = [
  // Anthropic, OpenAI, OpenRouter and others: a digit or capital keeps CSS names like sk-fade-in-loading-circle readable.
  /\bsk-ant-[\w-]{10,}/g,
  /\bsk-(?=[\w-]{0,200}[A-Z0-9])[\w-]{20,}/g,
  // GitHub, GitLab
  /\bgh[pousr]_[A-Za-z0-9_-]{20,}(?:\.[\w-]{10,}){0,4}/g,
  /\bgithub_pat_\w{20,}/g,
  /\bgl(?:pat|dt|rt|rtr|ptt|ft|oas|cbt|imt|agent|soat)-[\w-]{16,}(?:\.[\w-]{2,}){0,3}/g,
  // npm, PyPI, RubyGems, Docker
  /\bnpm_[A-Za-z0-9]{30,}/g,
  /\bpypi-[\w-]{40,}/g,
  /\brubygems_[0-9a-f]{40,}/g,
  /\bdckr_[a-z]{3,4}_[\w-]{20,}/g,
  // Stripe, Shopify, Square
  /\b[spr]k_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /\bwhsec_[A-Za-z0-9+/=]{20,}/g,
  /\bshp(?:at|ca|pa|ss|ua)_[0-9a-fA-F]{32,}/g,
  /\bsq0[a-z]{3}-[\w-]{20,}/g,
  // AWS, Google, Azure
  /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g,
  /\bAIza[\w-]{30,}/g,
  /\bGOCSPX-[\w-]{20,}/g,
  /\bya29\.[\w-]{20,}/g,
  /\b1\/\/0[\w-]{30,}/g,
  // Slack, Discord, Telegram
  /\bx(?:ox[abceoprs]|app)-[A-Za-z0-9-]{10,}/g,
  /\b[MNO][\w-]{23,27}\.[\w-]{6}\.[\w-]{27,}/g,
  /\b\d{8,10}:AA[\w-]{33}(?![\w-])/g,
  // Hugging Face, Groq, xAI, Replicate, Perplexity
  /\bhf_[A-Za-z0-9]{30,}/g,
  /\bgsk_[A-Za-z0-9]{20,}/g,
  /\bxai-[A-Za-z0-9]{20,}/g,
  /\br8_[A-Za-z0-9]{30,}/g,
  /\bpplx-[A-Za-z0-9]{30,}/g,
  // SendGrid, Mailgun, Mailchimp, Twilio
  /\bSG\.[\w-]{16,}\.[\w-]{16,}/g,
  /\bkey-[0-9a-f]{32}\b/g,
  /\b[0-9a-f]{32}-us\d{1,2}\b/g,
  /\bSK[0-9a-f]{32}\b/g,
  // Supabase, DigitalOcean, Linear, Notion, Databricks, Figma, Airtable, Atlassian, New Relic, Sentry, Postman, Grafana, age
  /\bsb_secret_[\w-]{20,}/g,
  /\bsbp_[0-9a-f]{40}/g,
  /\bdo[opr]_v1_[0-9a-f]{40,}/g,
  /\blin_(?:api|oauth)_[A-Za-z0-9]{20,}/g,
  /\bntn_[A-Za-z0-9]{30,}/g,
  /\bdapi[0-9a-f]{32}/g,
  /\bfigd_[\w-]{20,}/g,
  /\bpat[A-Za-z0-9]{14}\.[0-9a-f]{40,}/g,
  /\bATATT3[\w=-]{50,}/g,
  /\bNRAK-[A-Z0-9]{20,}/g,
  /\bsntry[su]_[\w=+/-]{30,}/g,
  /\bPMAK-[0-9a-f-]{40,}/g,
  /\bgl(?:sa|c)_[\w=+/-]{30,}/g,
  /\bAGE-SECRET-KEY-1[0-9A-Z]{40,}/g,
  // A signed token (JWT)
  /(?<![\w-])eyJ[\w-]{10,}\.[\w-]{10,}(?:\.[\w-]{10,})?/g,
];

/** Addresses whose path is the key. The address stays, the key goes. */
const KEY_ADDRESSES = /(\bhooks\.slack\.com\/(?:services|workflows|triggers)\/|\bdiscord(?:app)?\.com\/api\/webhooks\/)[\w/-]{12,}/g;

/** `Bearer abc123...` and `Basic abc123...`, with a digit so plain words stay. */
const AUTH_HEADER = /\b(Bearer|Basic)([ \t]{1,4})(?=[\w.~+/=-]{0,400}\d)[\w.~+/=-]{12,}/gi;

/** scheme://user:password@host (a database address, a proxy, a git remote). */
const ADDRESS_PASSWORD = /\b([a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@"'`<>]{0,200}:)([^\s/@"'`<>]{1,300})(?=@[\w[])/gi;
/** scheme://token@host, with no user name. */
const ADDRESS_TOKEN = /\b(https?:\/\/)[\w-]{20,300}(?=@[\w[])/gi;

// ---- NAME=value ----

/** A name, maybe in quotes, then = or :. Only the start of a word counts, so one endless word costs nothing. */
const NAME_AND_SIGN = /(?<![\w-])(-{0,2}[A-Za-z_][\w-]{0,80})(\\{0,3}["'`])?\]?[?!]?([ \t]{0,20}(?::=|=>|={1,3}|:)[ \t]{0,20}(?:\r?\n[ \t]{0,20})?)/g;
/** `--password value`: a space is the sign. */
const FLAG = /(?<![\w-])(--([A-Za-z][\w-]{0,60})[ \t]{1,4})("[^"\r\n]{1,4000}"|'[^'\r\n]{1,4000}'|[^\s"'`-][^\s"'`]{0,4000})/g;
/** <password>value</password> */
const TAG = /(<([A-Za-z_][\w.-]{0,60})>)([^<>\s]{4,300})(?=<\/)/g;

const SECRET_WORD = /api_?key|secret|token|passw(?:or)?d|private_?key|access_?key|account_?key|(?:^|_)(?:pass|pwd|passphrase|passcode|credentials?|auth_?key|encryption_?key|signing_?key|master_?key|db_?pw)(?=_|\d|$)/;
const PASSWORD_WORD = /passw(?:or)?d|passphrase|passcode|(?:^|_)(?:pass|pwd)(?=_|\d|$)/;
/** Names that talk about a secret without holding one: tokenType, max_tokens, passwordError, API_KEY_NAME. */
const ABOUT_A_SECRET =
  /(?:tokens|passwords|secrets|keys|_(?:types?|errors?|labels?|names?|fields?|inputs?|urls?|uris?|endpoints?|counts?|length|len|size|limits?|usage|used|budget|total|min|max|placeholder|hints?|messages?|msg|text|title|expir\w*|ttl|at|ids?|pattern|regex|schema|form|reset|required|valid|invalid|strength|path|file|dir|header|param|class|style|icon|visible|manager|service|provider|store|status|state|index|env|var|kind|format|prefix))$/;

/** Words that stand where a value would: types, keywords, and the secret words themselves. */
const PLAIN_WORD =
  /^(?:string|str|text|varchar|char|number|int|integer|float|boolean|bool|bytes?|buffer|any|unknown|object|array|list|dict|never|void|null|nil|none|undefined|true|false|yes|no|on|off|required|optional|missing|invalid|valid|expired|empty|unset|hidden|redacted|changeme|example|placeholder|bearer|basic|password|passwd|pass|secret|token|(?:api|access|private)[ _-]?key|credentials?|env|default|flags?|options?|arguments?|args?|param(?:eter)?s?|values?|support|this|self|await|async|new|return|function|const|let|var)$/i;

/** True when a value only points at a secret kept elsewhere: ${KEY}, $KEY, %KEY%, <your key>, process.env.KEY. */
function isReference(v: string): boolean {
  return (
    /^\$\{[^}]*\}+$/.test(v) ||
    /^\{\{.*\}\}$/.test(v) ||
    /^\$\(.*\)$/.test(v) ||
    /^\$[A-Z_][A-Z0-9_]*$/.test(v) ||
    /^%\w+%$/.test(v) ||
    /^<[^<>]*>$/.test(v) ||
    /^\[[\w ]*\]$/.test(v) ||
    /^(?:x+|\*+|\.+|•+|…|_+|-+)$/i.test(v) ||
    /^your[-_ ]/i.test(v) ||
    /^(?:process\.env|import\.meta|os\.environ|env)\b/.test(v)
  );
}

/** api-key, apiKey and API_KEY all become api_key. */
function plainName(name: string): string {
  return name
    .replace(/^-+/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/-/g, "_")
    .toLowerCase();
}

/** Letters and digits mixed, with no spaces: more like a key than a word. */
function looksRandom(v: string, min: number): boolean {
  return v.length >= min && !/\s/.test(v) && /\d/.test(v) && /[A-Za-z]/.test(v);
}

function isSecretValue(name: string, value: string, how: "quoted" | "env" | "flag" | "bare" | "own line"): boolean {
  const v = how === "flag" ? value.replace(/[.,;:)]+$/, "") : value.trim();
  if (v === HIDDEN || PLAIN_WORD.test(v) || isReference(v)) return false;
  if (/^0x[0-9a-f]{1,8}$/i.test(v) || /^!+[\w$.]+$/.test(v)) return false;
  // `${start}.${end}`: nothing but parts put together elsewhere.
  if (v.includes("${") && !/\w{4}/.test(v.replace(/\$\{[^}]*\}/g, " "))) return false;
  const password = PASSWORD_WORD.test(name);
  if (ABOUT_A_SECRET.test(name)) return looksRandom(v, 20) && !/[/:]/.test(v);
  // Bare pwd is the current folder in every shell.
  if (/^(?:old_?)?pwd$/.test(name) && /^(?:[A-Za-z]:)?[\\/~.]/.test(v)) return false;
  if (how === "quoted") {
    // A label or a message ("Enter your password"), not a value.
    if (/\s/.test(v) && !/\d/.test(v) && (/password|token|secret|key/i.test(v) || /^\S+(?:\s+\S+){2,}[.!?]$/.test(v))) return false;
    // The name of a cookie or header, and `pass: "passed"`.
    if (!password && /^[a-z]+[_-](?:token|key|secret)$/i.test(v)) return false;
    if (/(?:^|_)pass$/.test(name) && /^[a-z ]*$/i.test(v)) return false;
    return v.length >= 4;
  }
  if (how === "env") return v.length >= 4 && !/^\d{1,5}$/.test(v);
  // "pass: 1200" counts tests.
  if (/^\d+$/.test(v)) return password && name !== "pass" && v.length >= 4;
  // user.password, config.apiKey2: code that reads a value.
  if (/^[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)+$/.test(v)) return false;
  if (how === "flag") return v.length >= 4;
  if (looksRandom(v, password ? 5 : 6)) return true;
  // Letters with signs in them (p@ss!word), or one lower case word that ends its line.
  if (password && v.length >= 6 && /[!@#%^&*~]/.test(v)) return true;
  return how === "own line" && password && /^[a-z]{6,}$/.test(v);
}

/** Finds the end of a quoted value, or -1. Skips escaped quotes; gives up at the end of the line. */
function closingQuote(text: string, from: number, quote: string): number {
  const end = Math.min(text.length, from + 4000);
  for (let i = from; i < end; i++) {
    const ch = text[i];
    if (ch === "\n") return -1;
    if (text.startsWith(quote, i)) return i;
    if (ch === "\\" && quote.length === 1) i++;
  }
  return -1;
}

function hideNamedValues(text: string): string {
  let out = "";
  let copied = 0;
  const cover = (from: number, to: number) => {
    out += text.slice(copied, from) + HIDDEN;
    copied = to;
  };
  NAME_AND_SIGN.lastIndex = 0;
  for (let m = NAME_AND_SIGN.exec(text); m; m = NAME_AND_SIGN.exec(text)) {
    const rawName = m[1] ?? "";
    const sign = m[3] ?? "";
    const name = plainName(rawName);
    if (!SECRET_WORD.test(name)) continue;
    // ok ? "pass" : "fail"
    if (m[2] && /\?\s{0,5}["'`]$/.test(text.slice(Math.max(0, m.index - 8), m.index))) continue;
    const at = NAME_AND_SIGN.lastIndex;
    const quote = /^(?:[bfru]{0,2})(\\{0,3}["'`])/.exec(text.slice(at, at + 8));
    if (quote?.[1]) {
      const from = at + quote[0].length;
      // `PASSWORD=` in the middle of a sentence: this quote closes the one before the name.
      if (!m[2] && text[m.index - 1] === quote[1] && /^(?:$|[\s.,;:!?)\]}])/.test(text.slice(from, from + 1))) continue;
      const close = closingQuote(text, from, quote[1]);
      // The quote ends a sentence like "The token: " + value, or the value is one of a list of types.
      if (close < 0 && /^\s*(?:$|[+,;)\]}])/.test(text.slice(from, from + 20))) continue;
      if (close >= 0 && /^["'`]\s?\|\s?["'`]/.test(text.slice(close, close + 5))) continue;
      // A value cut off before its closing quote ends with its line.
      const to = close >= 0 ? close : from + (/^[^\r\n"'`]{0,4000}/.exec(text.slice(from, from + 4000))?.[0].length ?? 0);
      if (isSecretValue(name, text.slice(from, to), "quoted")) cover(from, to);
      NAME_AND_SIGN.lastIndex = Math.max(at, close >= 0 ? to : at);
      continue;
    }
    const env = /^[A-Z][A-Z0-9_]*$/.test(rawName) && sign === "=";
    const value = (env ? /^[^\s"'`]{1,4000}/ : /^[^\s"'`,;()[\]{}<>]{1,4000}/).exec(text.slice(at, at + 4000))?.[0] ?? "";
    if (!value) continue;
    const next = text[at + value.length] ?? "";
    // name(...), list[0], Promise<T>: code, not a value.
    if (!env && /[([<{]/.test(next)) continue;
    const alone = next === "" || next === "\n" || next === "\r";
    const how = env ? "env" : rawName.startsWith("--") ? "flag" : alone && !sign.includes("\n") && /^[=:]/.test(sign) ? "own line" : "bare";
    // The full stop that ends a sentence isn't part of the value.
    const kept = value.replace(/[.:;,)]+$/, "");
    // const token = user2Token; is a variable, not a key.
    if (!env && /[;,)\]} ]/.test(next) && !PASSWORD_WORD.test(name) && /^[A-Za-z][a-z]*\d{0,2}(?:[A-Z][a-z]+\d{0,2})+(?:\$\d)?$/.test(kept)) continue;
    if (!isSecretValue(name, kept, how)) continue;
    cover(at, at + kept.length);
    NAME_AND_SIGN.lastIndex = at + kept.length;
  }
  return out + text.slice(copied);
}

// ---- Private keys ----

const KEY_EDGE = /-----(BEGIN|END) [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/g;
/** One line of a key's body, with what a diff, a string or a JSON file puts around it. */
const KEY_LINE = /(?:\s|\\[nr]|["'`,>|]|[+-](?=[\sA-Za-z0-9]))*(?:(?:Proc-Type|DEK-Info|Version|Comment): [^\r\n]{0,200}|[A-Za-z0-9+/]{16,}={0,2}|[A-Za-z0-9+/]{1,64}={1,2}(?![\w=]))/y;
const KEY_TEXT = /^(?:[A-Za-z0-9+/=\s"'`,.:>|-]|\\[nr])*$/;
const KEY_LINE_ABOVE = /^[\s"'`,>|+-]*[A-Za-z0-9+/=]{16,}(?:\\[nr]|["'`,\s])*$/;

/** Where the line that holds this place starts, or null when that is more than 400 characters back. */
function lineStart(text: string, at: number): number | null {
  const from = Math.max(0, at - 401);
  const start = text.slice(from, at).lastIndexOf("\n") + 1;
  return start > 0 ? from + start : from === 0 ? 0 : null;
}

/** Hides private keys, also when the start or the end was cut off. Code between two markers stays. */
function hidePrivateKeys(text: string): string {
  if (!text.includes("PRIVATE KEY")) return text;
  const edges = [...text.matchAll(KEY_EDGE)].map((m) => ({ begin: m[1] === "BEGIN", from: m.index, to: m.index + m[0].length }));
  let out = "";
  let copied = 0;
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i] as (typeof edges)[number];
    if (e.from < copied) continue;
    let from = e.from;
    let to = e.to;
    if (e.begin) {
      const end = edges[i + 1];
      if (end && !end.begin && end.from - e.to < 40_000 && KEY_TEXT.test(text.slice(e.to, end.from))) to = end.to;
      else {
        KEY_LINE.lastIndex = to;
        while (KEY_LINE.test(text)) to = KEY_LINE.lastIndex;
        if (to === e.to) continue; // only the marker, as in code that looks for one
      }
    } else {
      // Only the end is left: the key text right before it goes too, on this line (\n written out) and above it.
      while (from > copied && e.from - from < 40_000 && /[A-Za-z0-9+/=\\]/.test(text[from - 1] ?? "")) from--;
      for (let line = lineStart(text, from); line !== null && line > copied; ) {
        const start = lineStart(text, line - 1);
        const above = start === null ? null : Math.max(copied, start);
        if (above === null || !KEY_LINE_ABOVE.test(text.slice(above, line))) break;
        from = line = above;
      }
      if (from === e.from) continue;
    }
    out += text.slice(copied, from) + HIDDEN;
    copied = to;
  }
  return out + text.slice(copied);
}

/** Replaces anything that looks like a secret with [hidden]. Safe to run twice. */
export function redactSecrets(text: string): string {
  let out = hidePrivateKeys(text);
  for (const re of KEY_PATTERNS) out = out.replace(re, HIDDEN);
  out = out
    .replace(KEY_ADDRESSES, `$1${HIDDEN}`)
    .replace(AUTH_HEADER, (_w, word: string, space: string) => `${word}${space}${HIDDEN}`)
    .replace(ADDRESS_PASSWORD, (whole, start: string, pass: string) => (isReference(pass) || pass === HIDDEN ? whole : `${start}${HIDDEN}`))
    .replace(ADDRESS_TOKEN, `$1${HIDDEN}`)
    .replace(TAG, (whole, tag: string, name: string, value: string) => (SECRET_WORD.test(plainName(name)) && isSecretValue(plainName(name), value, "quoted") ? `${tag}${HIDDEN}` : whole))
    .replace(FLAG, (whole, start: string, name: string, value: string) => {
      const quote = /^["']/.exec(value)?.[0] ?? "";
      const plain = plainName(name);
      return SECRET_WORD.test(plain) && isSecretValue(plain, quote ? value.slice(1, -1) : value, quote ? "quoted" : "flag") ? `${start}${quote}${HIDDEN}${quote}` : whole;
    });
  return hideNamedValues(out);
}
