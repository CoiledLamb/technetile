// The two node:fs calls the library test makes (it reads starters/library/ from disk). The project
// carries no @types/node; this keeps `npm run typecheck` honest about what the tests use.
declare module 'node:fs' {
  export function readFileSync(path: string | URL, encoding: 'utf8'): string;
  export function readdirSync(path: string | URL): string[];
}
