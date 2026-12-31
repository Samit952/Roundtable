import { describe, expect, it } from "vitest";
import { redactSecrets } from "./secrets.js";

// Made-up values only, some put together from parts so that key scanners skip this file.
const A = "FaKe0123456789FaKe0123456789FaKe0123456789";
const HEX = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const KINDS: [string, string, string][] = [
  ["Anthropic key", `sk-ant-${"api03"}-${A}`, "FaKe"],
  ["OpenAI key", `sk-proj-${A}`, "FaKe"],
  ["GitHub token", `gh${"p"}_${A.slice(0, 36)}`, "FaKe"],
  ["GitHub fine-grained token", `github_${"pat"}_${A}`, "FaKe"],
  ["GitLab token", `glpat-${A.slice(0, 20)}`, "FaKe"],
  ["npm token", `npm_${A.slice(0, 36)}`, "FaKe"],
  ["Stripe live key", `sk_${"live"}_${A.slice(0, 24)}`, "FaKe"],
  ["Stripe webhook secret", `whsec_${A.slice(0, 32)}`, "FaKe"],
  ["Hugging Face token", `hf_${A.slice(0, 34)}`, "FaKe"],
  ["Groq key", `gsk_${A}`, "FaKe"],
  ["AWS key id", `AKIA${"ABCDEFGH01234567"}`, "ABCDEFGH"],
  ["AWS secret line", `aws_secret_access_key = ${A.slice(0, 40)}`, "FaKe"],
  ["ACCESS_KEY line", `ACCESS_KEY=${A.slice(0, 37)}`, "FaKe"],
  ["Google API key", `AIza${A.slice(0, 35)}`, "FaKe"],
  ["Google client secret", `GOCSPX-${A.slice(0, 28)}`, "FaKe"],
  ["Slack token", `xoxb-${"1234567890"}-${A.slice(0, 20)}`, "FaKe"],
  ["Slack webhook", `https://hooks.slack.com/services/T0/B0/Hook${A.slice(0, 20)}`, "HookFaKe"],
  ["Discord webhook", `https://discord.com/api/webhooks/123456789/${A}`, "FaKe"],
  ["Telegram bot token", `123456789:AA${A.slice(0, 33)}`, "FaKe"],
  ["SendGrid key", `SG.${A.slice(0, 22)}.${A}`, "FaKe"],
  ["Supabase secret key", `sb_secret_${A.slice(0, 30)}`, "FaKe"],
  ["signed token", `eyJ${A.slice(0, 20)}.eyJ${A.slice(0, 30)}.${A}`, "FaKe"],
  ["database address", "postgres://app:hunterDB22@db.internal/app", "hunterDB22"],
  ["web address with a password", "https://bob:hunterWEB22@example.com/x", "hunterWEB22"],
  ["web address with a token", `https://${A.slice(0, 30)}@example.com/x.git`, "FaKe"],
  ["Bearer header", `Authorization: Bearer Bear${A.slice(0, 30)}`, "FaKe"],
  ["JSON apiKey", `{"apiKey": "Json${A.slice(0, 28)}"}`, "FaKe"],
  ["JSON password", '{"password": "hunterJSON22"}', "hunterJSON22"],
  ["JSON inside a string", '{"body":"{\\"password\\":\\"hunterESC\\"}"}', "hunterESC"],
  ["object key", `const c = { clientSecret: 'hunter-secret-value' };`, "hunter-secret"],
  ["DB_PASS", "DB_PASS=hunterPASS22", "hunterPASS22"],
  ["env value with only letters", "SECRET_KEY=correcthorsebattery", "correcthorse"],
  ["env value with signs", "DB_PASSWORD=p(a)ss;word$1 next", "word$1"],
  ["exported env value", 'export NPM_TOKEN="hunterTOKEN"', "hunterTOKEN"],
  ["quoted password with spaces", 'password="correct horse hunterSPACE"', "hunterSPACE"],
  ["quoted password cut off", 'password="correct horse hunterCUT', "hunterCUT"],
  ["YAML password", "password: hunterYAML22", "hunterYAML22"],
  ["plain word password on its own line", "user: bob\npassword: swordfish\nhost: x", "swordfish"],
  ["password in a sentence", "The db password: hunter22. Use it.", "hunter22"],
  ["header line", `X-Api-Key: ${A.slice(0, 20)}`, "FaKe"],
  ["command flag", "deploy --password hunter22 --verbose", "hunter22"],
  ["command flag with quotes", 'deploy --api-key "hunter value"', "hunter value"],
  ["XML", "<password>hunterXML</password>", "hunterXML"],
  ["connection string", "Server=db;User Id=app;Password=Hunter22x;Encrypt=true", "Hunter22x"],
  ["npmrc", `//registry.npmjs.org/:_authToken=${A.slice(0, 20)}`, "FaKe"],
];

const BEGIN = `-----${"BEGIN"} RSA PRIVATE KEY-----`;
const END = `-----${"END"} RSA PRIVATE KEY-----`;
const LINE = `${A}${A.slice(0, 22)}`;

describe("redactSecrets", () => {
  it.each(KINDS)("hides: %s", (_kind, text, needle) => {
    const out = redactSecrets(`before ${text}`);
    expect(out).toContain("[hidden]");
    expect(out).not.toContain(needle);
    // Twice changes nothing more.
    expect(redactSecrets(out)).toBe(out);
  });

  it("keeps what stands around the key", () => {
    expect(redactSecrets('{"apiKey": "abcdef123456", "port": 80}')).toBe('{"apiKey": "[hidden]", "port": 80}');
    expect(redactSecrets("postgres://app:hunter22@db/app?x=1")).toBe("postgres://app:[hidden]@db/app?x=1");
    expect(redactSecrets("Set API_KEY=abcdef123456 in the env.")).toBe("Set API_KEY=[hidden] in the env.");
    expect(redactSecrets("a --token abcdef1234 b")).toBe("a --token [hidden] b");
  });

  it("hides a private key, whole or cut at either end", () => {
    expect(redactSecrets(`a\n${BEGIN}\n${LINE}\n${LINE}\nAb3=\n${END}\nb`)).toBe("a\n[hidden]\nb");
    expect(redactSecrets(`a\n${BEGIN}\nProc-Type: 4,ENCRYPTED\n\n${LINE}\n${LINE}\nThe rest is fine.`)).toBe("a\n[hidden]\nThe rest is fine.");
    expect(redactSecrets(`tests ran\n${LINE}\n${LINE}\nAb3dEf0123456789=\n${END}\nb`)).toBe("tests ran\n[hidden]\nb");
    expect(redactSecrets(`+${BEGIN}\n+${LINE}\n+${END}\n+x`)).toBe("+[hidden]\n+x");
    expect(redactSecrets(`{"key": "${BEGIN}\\n${LINE}\\n${END}\\n"}`)).toBe('{"key": "[hidden]\\n"}');
    expect(redactSecrets(`${LINE}\\n${LINE}\\n${END}`)).toBe("[hidden]");
  });

  it("keeps code that only looks for a private key", () => {
    const code = `if (text.includes("${BEGIN}")) {\n  save(text);\n}\nif (text.includes("${END}")) done();`;
    expect(redactSecrets(code)).toBe(code);
  });

  it("leaves ordinary code and words readable", () => {
    const code = [
      "function login(user: string, password: string) {",
      "type Login = { password?: string; token: Token | null };",
      "const token = generateToken();",
      "const token = await getToken(user2);",
      "const password = req.body.password;",
      "token = process.env.GITHUB_TOKEN",
      'TOKEN="${GITHUB_TOKEN}"',
      'curl -H "Authorization: Bearer $TOKEN" https://example.com',
      "Authorization: `Bearer ${token}`",
      "env: { NPM_TOKEN: ${{ secrets.NPM_TOKEN }} }",
      '<input type="password" name="password" placeholder="Your password" />',
      'const labels = { password: "Enter your password", token: "Token" };',
      'tokenType: "Bearer", passwordError: "That is too short",',
      "max_tokens: 128000, inputTokens: 123456, tokenCount = 250000",
      "password: z.string().min(8),",
      "const secret = createHash('sha256');",
      "passwords: must be long, and a token: any words at all",
      "Tests: pass: 1200, fail: 0",
      "PWD=/home/user/project",
      ".sk-fade-in-loading-circle-wrapper { color: red }",
      "git clone https://github.com/owner/repo.git",
      "ssh://git@github.com/owner/repo.git",
      "http://localhost:3000/a@b",
      "commit 0123456789abcdef0123456789abcdef01234567",
      "if (password === confirm) return;",
      'recordOutcome(id, ok ? "pass" : "fail_check");',
      'const row = { pass: "passed", TOKEN_COOKIE: "rt_token" };',
      'log("Get the token: " + (now() - start));',
      'type RequestCredentials = "include" | "omit" | "same-origin";',
      "const pass = !errors || errors.length === 0;",
      "const { previousToken: previousToken2 } = tokensAt(4);",
      "const partialToken = `${header}.${payload}`;",
      "Fix `PASSWORD=` being empty",
      'The line "token: " stands alone in the log',
      "Update docs for the --token flag, or pass --password value",
      "design tokens live in web/src/tokens.css",
    ].join("\n");
    expect(redactSecrets(code)).toBe(code);
  });

  it("stays fast on huge odd lines", () => {
    const n = 300_000;
    const odd = ["token_", "a", "sk-", "eyJ-", "eyJabc", "x: ", 'password="', "https://a", "-----BEGIN PRIVATE KEY-----", `${END}\n`, END, "+", " ", "\\", "<a>", "--token ", "Bearer a", "A1", "key: \n", "/", "=", HEX].map((s) => s.repeat(Math.ceil(n / s.length)));
    for (const text of odd) {
      const from = performance.now();
      redactSecrets(text);
      expect(performance.now() - from, text.slice(0, 20)).toBeLessThan(1500);
    }
  });
});
