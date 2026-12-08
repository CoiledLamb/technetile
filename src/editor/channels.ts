// The map channels shown in the status bar, bound to keys 1 to 6 and listed for the 3D floor.
// Pure data, no DOM.

export type Channel = 'lit' | 'albedo' | 'normal' | 'height' | 'roughness' | 'ao';

export const CHANNELS: { ch: Channel; label: string; key: string; name: string }[] = [
  { ch: 'lit', label: 'lit', key: '1', name: 'lit' },
  { ch: 'albedo', label: 'ALB', key: '2', name: 'albedo' },
  { ch: 'normal', label: 'NRM', key: '3', name: 'normal' },
  { ch: 'height', label: 'HGT', key: '4', name: 'height' },
  { ch: 'roughness', label: 'RGH', key: '5', name: 'roughness' },
  { ch: 'ao', label: 'AO', key: '6', name: 'ambient occlusion' },
];
