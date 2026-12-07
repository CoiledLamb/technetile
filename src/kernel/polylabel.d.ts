// Minimal typings for polylabel (ISC), which ships none.
declare module 'polylabel' {
  /** Pole of inaccessibility of polygon = [outer ring, ...holes] (even–odd); `distance` is its distance to the outline. */
  export default function polylabel(polygon: number[][][], precision?: number, debug?: boolean): number[] & { distance: number };
}
