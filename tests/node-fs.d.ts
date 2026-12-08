// The node:fs calls the tests make (the library test reads starters/library/; the palette golden test
// writes tests/palette/golden.json on UPDATE_GOLDEN=1). The project
// carries no @types/node; this keeps `npm run typecheck` honest about what the tests use.
declare module 'node:fs' {
  export function readFileSync(path: string | URL, encoding: 'utf8'): string;
  export function readdirSync(path: string | URL): string[];
  export function writeFileSync(path: string | URL, data: string | Uint8Array): void;
  export function existsSync(path: string | URL): boolean;
  export function mkdirSync(path: string | URL, opts?: { recursive?: boolean }): void;
}
