import { defineConfig } from 'vitest/config';

// Runs the palette contact-sheet script (dev/palette-sheet.ts) through vitest, which already
// resolves the TS imports; the default test config never picks up dev/.
export default defineConfig({ test: { environment: 'node', include: ['dev/palette-sheet.ts'] } });
