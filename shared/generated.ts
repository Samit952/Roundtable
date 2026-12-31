// Files that a tool writes and nobody reads line by line: lock files, build output, snapshots.
const NAMES = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|deno\.lock|Cargo\.lock|poetry\.lock|uv\.lock|Pipfile\.lock|composer\.lock|Gemfile\.lock|packages\.lock\.json|go\.sum|pubspec\.lock|Podfile\.lock)$/i;
const FOLDERS = /(^|\/)(dist|build|out|coverage|node_modules|__snapshots__|\.next|\.nuxt)\//i;
const ENDINGS = /\.(min\.(js|mjs|css)|map|snap|tsbuildinfo)$/i;

export function isGenerated(file: string): boolean {
  return NAMES.test(file) || FOLDERS.test(file) || ENDINGS.test(file);
}
