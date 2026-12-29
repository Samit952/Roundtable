// A14 rule 6: .env files and anything that looks like a secret never go into
// prompts, notes or the saved log. The patterns are in shared/secrets.ts.
import { HIDDEN, redactSecrets } from "../shared/secrets.js";

export { HIDDEN, redactSecrets };

/** True for files that can hold secrets: .env, .env.local, foo.env, *.pem, id_rsa, credentials.json ... Not .env.example. */
export function isSecretFile(file: string): boolean {
  if (isPublicEnvFile(file)) return false;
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

/** True when a shell command or a file pattern mentions a secret file (cat .env, type .env.local, **\/.env* ...). */
export function mentionsSecretFile(command: string): boolean {
  return command
    .split(/[\s"'`|;&<>(){}[\],]+/)
    .map((word) => word.replace(/[*?]+$/, ""))
    .some((word) => word.length > 0 && (isSecretFile(word) || /(^|[\\/])\.envrc$/i.test(word)));
}

/** What a tool printed, for the log: without the lines that come from a secret file (a search, a diff, `head` of several files). */
export function hideSecretOutput(text: string): string {
  const out: string[] = [];
  let inSecret = false;
  for (const line of text.split("\n")) {
    const header = /^diff --git (.+)|^==> (.+) <==\r?$/.exec(line);
    if (header) {
      inSecret = mentionsSecretFile(header[1] ?? "") || isSecretFile(header[2] ?? "");
      out.push(inSecret ? `${line.trimEnd()}\n${HIDDEN}` : line);
      continue;
    }
    if (inSecret && /^commit [0-9a-f]{7,64}\b/.test(line)) inSecret = false;
    if (inSecret) continue;
    // ".env:3:NAME=value", ".env:NAME=value", and ".env-4-..." for the lines around a match
    const from = (/^((?:[A-Za-z]:)?[^:]{1,300}):\d+:/.exec(line) ?? /^((?:[A-Za-z]:)?[^:\s]{1,300}):(?=\S)/.exec(line) ?? /^((?:[A-Za-z]:)?[^:]{1,300}?)-\d+-/.exec(line))?.[1];
    out.push(from && mentionsSecretFile(from) ? `${from}: ${HIDDEN}` : line);
  }
  return redactSecrets(out.join("\n"));
}

const KEY_START = /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----(?!.*-----END )/;
const KEY_END = /-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/;
const KEY_TEXT = /[A-Za-z0-9+/=]{16,}\W*$|^\s*[A-Za-z0-9+/=]*\s*$|(?:Proc-Type|DEK-Info|Version|Comment): /;

/** Hides secrets in output that arrives line by line: a private key is spread over many lines. One for each stream. */
export class SecretLines {
  private inKey = false;

  /** The line without secrets, or null when nothing of it is left to show. */
  hide(whole: string): string | null {
    // More than this is never shown.
    const line = whole.slice(0, 20_000);
    if (this.inKey) {
      const end = KEY_END.exec(line);
      if (end) {
        this.inKey = false;
        const rest = line.slice(end.index + end[0].length);
        return rest.trim() ? this.hide(rest) : null;
      }
      if (KEY_TEXT.test(line.slice(-600))) return null;
      this.inKey = false;
    }
    this.inKey = KEY_START.test(line);
    return redactSecrets(line).replace(/-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----\W*$/, HIDDEN);
  }
}
