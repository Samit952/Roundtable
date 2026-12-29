// A14 rule 6: .env files and anything that looks like a secret never go into
// prompts, notes or the saved log. The patterns are in shared/secrets.ts.
export { HIDDEN, redactSecrets } from "../shared/secrets.js";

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

/** True when a shell command mentions a secret file (cat .env, type .env.local ...). */
export function mentionsSecretFile(command: string): boolean {
  return command.split(/[\s"'`|;&<>()]+/).some((word) => word.length > 0 && isSecretFile(word));
}
