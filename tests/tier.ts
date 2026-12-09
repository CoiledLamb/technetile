// Test tiers. PR CI runs the fast tier; the nightly run and pushes to main set TEST_TIER=full.
// A slow test may cut its work in the fast tier, but the full tier always runs it as written.

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

export const FULL_TIER = env.TEST_TIER === 'full';
