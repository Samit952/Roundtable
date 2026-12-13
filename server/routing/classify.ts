// A task's kind and difficulty when the Chair didn't say (a task you made
// yourself, an @seat quick task, an old task). A keyword guess: cheap, no AI
// usage, and good enough to start from; the Chair's own answer always wins.
// Pure code, tested directly.
import type { Difficulty, TaskKind } from "../../shared/models.js";

/** First match wins, so the narrow kinds come before "feature". */
const KIND_WORDS: [TaskKind, RegExp][] = [
  ["tests", /\b(tests?|testing|specs?|unit[- ]tests?|e2e|end[- ]to[- ]end|coverage|vitest|jest|pytest|playwright)\b/i],
  ["docs", /\b(readme|docs?|documentation|changelog|jsdoc|docstrings?|guide|tutorial|comments?)\b/i],
  ["media", /\b(video|videos|images?|audio|captions?|subtitles?|thumbnails?|animation|ffmpeg|media|sound|music|voice[- ]?over)\b/i],
  ["research", /\b(research|investigate|compare|comparison|evaluate|find out|look into|survey|explore options|pros and cons|summari[sz]e)\b/i],
  ["bugfix", /\b(fix|fixes|bug|bugs|crash(es)?|broken|regression|error|errors|exception|doesn'?t work|not working|fails?|failing)\b/i],
  ["refactor", /\b(refactor|clean ?up|rename|restructure|extract|reorgani[sz]e|simplify|dedupe|split up)\b/i],
  ["config", /\b(config|configuration|ci|workflow|github actions|eslint|prettier|tsconfig|package\.json|dependenc(y|ies)|deps|docker|env vars?|build script|lint rules?)\b/i],
  ["ui", /\b(ui|ux|button|page|css|styles?|styling|layout|components?|screens?|modal|dialog|tailwind|front[- ]?end|design|responsive|dark mode|icons?)\b/i],
  ["feature", /\b(add|implement|create|build|support|new|make|enable|introduce|integrate)\b/i],
];

export function guessKind(text: string): TaskKind {
  for (const [kind, re] of KIND_WORDS) if (re.test(text)) return kind;
  return "other";
}

const HARD_WORDS =
  /\b(architecture|migrat(e|ion)|concurren(t|cy)|race condition|security|auth(entication|orization)?|encrypt|performance|optimi[sz]e|across (the|all)|redesign|rewrite|parser|protocol|schema|real[- ]?time|streaming|multi[- ]?(file|step|thread)|state machine|sync(hroni[sz]ation)?|websocket|algorithm)\b/i;
const EASY_WORDS = /\b(typo|rename|small|simple|one[- ]line|bump|tweak|copy change|wording|update the text|minor|trivial|label|color|colour)\b/i;

/** How hard a task looks from its words and how much it asks for. */
export function guessDifficulty(text: string, acceptanceCount: number, kind: TaskKind): Difficulty {
  const long = text.length > 1500 || acceptanceCount > 5;
  if (long || HARD_WORDS.test(text)) return "hard";
  const short = text.length < 240 && acceptanceCount <= 2;
  if (EASY_WORDS.test(text) || (short && (kind === "docs" || kind === "config" || kind === "tests"))) return "easy";
  return "medium";
}

/** Both guesses for a task. */
export function classifyTask(t: { title: string; details: string; acceptance: string[] }): { kind: TaskKind; difficulty: Difficulty } {
  const text = `${t.title}\n${t.details}`;
  const kind = guessKind(text);
  return { kind, difficulty: guessDifficulty(`${text}\n${t.acceptance.join("\n")}`, t.acceptance.length, kind) };
}
