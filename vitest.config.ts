import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { environment: 'node', exclude: ['tests/gpu/**', 'node_modules/**'] } });
