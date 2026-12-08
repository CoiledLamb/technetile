<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.svg">
  <img src="assets/banner-light.svg" alt="technetile" width="100%">
</picture>

# technetile

technetile is an MIT-licensed browser tool that generates periodic floor-tile patterns. You pick a lattice (square, triangle or hexagon), draw strokes snapped to it, and the geometry kernel builds the repeating faces, joints and inlays in millimetres. The kernel is pure TypeScript with no DOM dependency.

## Run

`npm install`, then `npm run dev` (Vite dev server). `npm run build` writes `dist/`; `npm run preview` serves it. `npm test` runs the tests and `npm run typecheck` checks all three tsconfigs.

## Sources

- The wordmark is outlined from [Modulotile](https://github.com/CoiledLamb/modulotile) Solid (SIL Open Font License 1.1).
- The favicon and README banner are built from the header mark and wordmark by `assets/build_brand.py`.

- Owen Jones, *The Grammar of Ornament* (1856): https://archive.org/details/grammarornament00Jone
- Jules Bourgoin, *Les éléments de l'art arabe : le trait des entrelacs* (1879): [INHA](https://bibliotheque-numerique.inha.fr/collection/item/5382-les-elments-de-lart-arabe-le-trait-des-entrelacs), [Gallica](https://gallica.bnf.fr/ark:/12148/bpt6k54938872)
