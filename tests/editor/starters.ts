/// <reference types="vite/client" />
import type { Geometry } from '../../src/kernel';

export const starters = Object.entries(import.meta.glob<{ geometry: Geometry }>('../../starters/geometry/*.json', { eager: true, import: 'default' }))
  .map(([path, s]) => ({ name: path.slice(path.lastIndexOf('/') + 1), geometry: s.geometry }));
