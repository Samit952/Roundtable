// Recognizes keys by their own shape (a vendor's prefix and length), for the look
// before a push. Strict on purpose: `apiKey = config.key` must never match, so the
// NAME=value rule in secrets.ts isn't used here.

type KeyKind = { what: string; re: RegExp; ok?: (match: string) => boolean };

/** A made-up value in docs or an example file. */
const PLACEHOLDER = /x{6,}|example|placeholder|your[-_]/i;

/** Random-looking: a CSS class like `sk-loading-spinner-container` has no digits and capitals. */
const random = (s: string) => /\d/.test(s) && (/[A-Z]/.test(s) || /[0-9a-f]{32}/.test(s));

/** A sign-in token that ran out, one its maker calls public (Supabase's "anon" key), or the sample on jwt.io is no secret. */
function liveToken(jwt: string, now = Date.now()): boolean {
  try {
    const claims = JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString("utf8")) as { role?: unknown; exp?: unknown; sub?: unknown };
    if (claims.role === "anon" || claims.sub === "1234567890") return false;
    return !(typeof claims.exp === "number" && claims.exp * 1000 < now);
  } catch {
    return false;
  }
}

const KINDS: KeyKind[] = [
  { what: "an Anthropic key", re: /\bsk-ant-[A-Za-z0-9_-]{16,}/g },
  { what: "an OpenAI key", re: /\bsk-(?!ant-)[A-Za-z0-9_-]{20,}/g, ok: random },
  { what: "a GitHub token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g },
  { what: "a GitLab token", re: /\bglpat-[A-Za-z0-9_-]{20,}/g },
  { what: "an npm token", re: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { what: "an AWS key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { what: "a Google key", re: /\bAIza[0-9A-Za-z_-]{30,}/g },
  { what: "a Google sign-in secret", re: /\bGOCSPX-[A-Za-z0-9_-]{20,}/g },
  { what: "a Slack token", re: /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/g, ok: (s) => /\d/.test(s) },
  { what: "a Slack webhook", re: /hooks\.slack\.com\/services\/T[A-Z0-9]{6,}\/B[A-Z0-9]{6,}\/[A-Za-z0-9]{20,}/g },
  { what: "a Stripe key", re: /\b[rs]k_live_[A-Za-z0-9]{16,}/g },
  { what: "a SendGrid key", re: /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{32,}/g },
  { what: "a Hugging Face token", re: /\bhf_[A-Za-z0-9]{30,}/g },
  {
    what: "a secret key",
    // Vendors with a prefix of their own: PyPI, RubyGems, Docker, Shopify, Square, Groq, xAI, Perplexity,
    // Supabase, DigitalOcean, Linear, Notion, Databricks, Figma, Atlassian, New Relic, Sentry, Postman, age.
    re: /\b(?:pypi-[\w-]{40,}|rubygems_[0-9a-f]{40,}|dckr_[a-z]{3,4}_[\w-]{20,}|shp(?:at|ca|pa|ss|ua)_[0-9a-fA-F]{32,}|sq0[a-z]{3}-[\w-]{20,}|gsk_[A-Za-z0-9]{40,}|xai-[A-Za-z0-9]{40,}|pplx-[A-Za-z0-9]{40,}|sb_secret_[\w-]{20,}|sbp_[0-9a-f]{40}|do[opr]_v1_[0-9a-f]{40,}|lin_(?:api|oauth)_[A-Za-z0-9]{30,}|ntn_[A-Za-z0-9]{40,}|dapi[0-9a-f]{32}|figd_[\w-]{30,}|ATATT3[\w=-]{50,}|NRAK-[A-Z0-9]{20,}|sntry[su]_[\w=+/-]{30,}|PMAK-[0-9a-f-]{40,}|AGE-SECRET-KEY-1[0-9A-Z]{40,})/g,
  },
  { what: "a sign-in token", re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{16,}/g, ok: (s) => liveToken(s) },
];

/** One quick look, so long files cost little. */
const MAYBE = /sk-|gh[pousr]_|github_pat_|glpat-|npm_|AKIA|ASIA|AIza|GOCSPX-|xox[abeoprs]-|hooks\.slack|k_live_|SG\.|hf_|eyJ|PRIVATE KEY-----|pypi-|rubygems_|dckr_|shp(?:at|ca|pa|ss|ua)_|sq0|gsk_|xai-|pplx-|sb_secret_|sbp_|do[opr]_v1_|lin_|ntn_|dapi|figd_|ATATT3|NRAK-|sntry|PMAK-|AGE-SECRET/;

export type KnownKey = { what: string; match: string };

/** The keys on one line of text. */
export function knownKeys(line: string): KnownKey[] {
  if (!MAYBE.test(line)) return [];
  const found: KnownKey[] = [];
  for (const kind of KINDS) {
    for (const m of line.matchAll(kind.re)) {
      if (PLACEHOLDER.test(m[0]) || (kind.ok && !kind.ok(m[0]))) continue;
      found.push({ what: kind.what, match: m[0] });
    }
  }
  // The whole key on one line, its line breaks written as \n.
  const pem = /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:\\r)?\\n([A-Za-z0-9+/=]{30,})/.exec(line);
  if (pem?.[1] && !PLACEHOLDER.test(pem[1])) found.push({ what: "a private key", match: pem[1] });
  return found;
}

/** The first line of a private key block. The next lines decide (see isKeyBody): code often names just this line. */
export function startsPrivateKey(line: string): boolean {
  return /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:\\r)?(?:\\n)?["'`]?\s*[+,]?\s*$/.test(line);
}

/** A line of a private key's own text. */
export function isKeyBody(line: string): boolean {
  return /^[\s"'`+]*[A-Za-z0-9+/=]{30,}/.test(line) && !PLACEHOLDER.test(line);
}
