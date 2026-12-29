// A14 rule 6: .env files and anything that looks like a secret never go into
// prompts, notes or the saved log.

/** True for files that can hold secrets: .env, .env.local, foo.env, *.pem, id_rsa, credentials.json ... */
export function isSecretFile(file: string): boolean {
  const name = file.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  return (
    /^\.env(\..*)?$/.test(name) ||
    /\.env$/.test(name) ||
    /\.(pem|key|p12|pfx)$/.test(name) ||
    /^id_(rsa|ed25519|ecdsa|dsa)$/.test(name) ||
    /^(credentials|secrets?|service[-_]?account(?:[-_]?key)?)\.(json|ya?ml|toml)$/.test(name) ||
    name === ".npmrc" ||
    name === ".netrc"
  );
}

/** .env.example and its kind: a list of names without the values, made to be shared. */
export function isPublicEnvFile(file: string): boolean {
  return /(^|[\\/])[^\\/]*\.env(\.[^\\/]*)?\.(example|sample|template|dist|defaults?)$/i.test(file);
}

/** .env and .env.local (also per mode): by custom never committed, only kept beside the code. */
export function isLocalEnvFile(file: string): boolean {
  return /(^|[\\/])\.env(\.local|\.[^\\/]+\.local)?$/i.test(file);
}

/** True when a shell command mentions a secret file (cat .env, type .env.local ...). */
export function mentionsSecretFile(command: string): boolean {
  return command.split(/[\s"'`|;&<>()]+/).some((word) => word.length > 0 && isSecretFile(word));
}

const SECRET_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bsk-ant-[A-Za-z0-9_-]{10,}/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
];

/** NAME=value or name: value where the name says it's a secret. */
const ASSIGNMENT = /\b([A-Za-z0-9_]*(?:api[_-]?key|secret|token|passw(?:or)?d|private[_-]?key)[A-Za-z0-9_]*)(\s*[=:]\s*)(["']?)[^\s"']{6,}\3/gi;

/** Replaces anything that looks like a secret with [hidden]. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const re of SECRET_PATTERNS) out = out.replace(re, "[hidden]");
  return out.replace(ASSIGNMENT, (_whole, name: string, sep: string) => `${name}${sep}[hidden]`);
}
