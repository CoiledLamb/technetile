// Palette generator types (spec docs/superpowers/specs/2026-12-08-palette-generator-design.md §4, §7).
// Pure data, no DOM.

export interface OKLCH { L: number; C: number; h: number }

export interface SlotInfo {
  id: string;
  /** Share of the period's area, 0–1. Grout excluded. */
  area: number;
  /** mm: median over the slot's pieces of 2 × inradius. 0 = unknown. */
  pieceSize: number;
  role?: 'separator';
}
export interface SlotEdge { a: string; b: string; /** mm of shared boundary per period */ length: number }
export interface PlacementInfo { slots: SlotInfo[]; adjacency: SlotEdge[] }

export type Band = 'very-light' | 'light' | 'mid-light' | 'mid' | 'mid-dark' | 'dark';
export const BANDS: readonly Band[] = ['very-light', 'light', 'mid-light', 'mid', 'mid-dark', 'dark'];
export const MID_BANDS: readonly Band[] = ['mid-light', 'mid', 'mid-dark'];
export type Range = [number, number];
export interface Loosen<T> { strict: T; loose: T }
export type Spacing = 'analogous' | 'split' | 'opposed' | 'free';
export type SeparatorMode = 'ground-like' | 'dark' | 'none';
export type CapKey = Band | 'farFamily';

export interface RuleSet {
  id: string; name: string; about: string; version: number; evidence: string[];
  ground: { band: Band; chroma: Loosen<Range> };
  bands: Partial<Record<Band, Loosen<Range>>>;
  mids?: Loosen<Range>;
  caps?: Partial<Record<CapKey, number>>;
  hues: { families: Loosen<Range>; spacing: Spacing; familyWidth: Loosen<number>; range?: Range; wells?: number; farSecond?: number };
  chroma: { body: Loosen<Range> };
  accent?: { count: Loosen<Range>; band: Band; chroma: Range; hueRange?: Range };
  neighbours: { minDL: Loosen<number>; smallPiece?: { belowMm: number; factor: number }; bodyDL?: number; bodyDE?: number };
  minDE?: number;
  separator?: SeparatorMode;
  /** grout L minus ground L (signed). Default: darker on light grounds, lighter on dark ones. */
  separatorDL?: number;
  /** Up to this many slots in the darkest band become near-black and near-neutral (research §1.3: black pieces). */
  neutralDark?: number;
}

export interface Resolved {
  groundBand: Band; groundChroma: Range;
  bands: Partial<Record<Band, Range>>; midsMax: number; caps: Partial<Record<CapKey, number>>;
  families: Range; familiesLoose: Range; spacing: Spacing; familyWidth: number; hueRange?: Range; wells: number; farSecond: number;
  body: Range; accentCount: Range; accentBand?: Band; accentChroma: Range; accentHueRange?: Range;
  minDL: number; smallPiece: { belowMm: number; factor: number }; minDE: number;
  separator: SeparatorMode;
  separatorDL?: number;
  /** body↔body pairs (neither is the ground) pass with this lightness gap, or with ΔE ≥ bodyDE */
  bodyDL: number; bodyDE: number;
  neutralDark: number;
}

export type Layer = 'ground' | 'lightness' | 'hue' | 'chroma' | 'contrast';
export const LAYERS: readonly Layer[] = ['ground', 'lightness', 'hue', 'chroma', 'contrast'];
export type Wildness = number | Partial<Record<Layer, number>>;

export interface GenerateOptions {
  wildness: Wildness;
  hueGrowth: boolean;
  hueFamilies?: number;
  accent: boolean;
  accentLoudness: number;
  /** Pull hue families toward the historical colourants (research §1.1). Default on; the rule-set sets the strength. */
  pigmentWells?: boolean;
  /** hue-conditioned chroma/hue limits (envelope.ts). Default on. */
  mineralEnvelope?: boolean;
  locked?: Record<string, OKLCH>;
  avoid?: Record<string, OKLCH>[];
}

export interface Gap { a: string; b: string; dL: number; required: number; edge: number }

export interface PaletteResult {
  colours: Record<string, { oklch: OKLCH; srgb8: [number, number, number] }>;
  seed: number;
  ground: string;
  accents: string[];
  report: { unmetGaps: Gap[]; clamped: string[]; notes: string[] };
}
