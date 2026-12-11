import type { ColorToken } from './tokens/tokens.ts';

export type ContrastKind = 'body' | 'large';

export interface ContrastPair {
  name: string;
  fg: ColorToken;
  bg: ColorToken;
  over?: ColorToken;
  kind: ContrastKind;
}

export interface ContrastResult {
  name: string;
  fg: string;
  bg: string;
  ratio: number;
  required: number;
  ok: boolean;
}

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseColor(value: string): Rgba {
  if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) {
    throw new Error(
      `Invalid colour value "${value}": expected #rgb, #rgba, #rrggbb or #rrggbbaa`,
    );
  }

  const hex = value.slice(1);
  const expanded = hex.length <= 4
    ? Array.from(hex, (digit) => digit + digit).join('')
    : hex;

  return {
    r: parseInt(expanded.slice(0, 2), 16) / 255,
    g: parseInt(expanded.slice(2, 4), 16) / 255,
    b: parseInt(expanded.slice(4, 6), 16) / 255,
    a: expanded.length === 8 ? parseInt(expanded.slice(6, 8), 16) / 255 : 1,
  };
}

function sourceOver(source: Rgba, destination: Rgba): Rgba {
  const alpha = source.a + destination.a * (1 - source.a);
  if (alpha === 0) {
    return { r: 0, g: 0, b: 0, a: 0 };
  }

  const remaining = 1 - source.a;
  return {
    r: (source.r * source.a + destination.r * destination.a * remaining) / alpha,
    g: (source.g * source.a + destination.g * destination.a * remaining) / alpha,
    b: (source.b * source.a + destination.b * destination.a * remaining) / alpha,
    a: alpha,
  };
}

function linearise(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(color: Rgba): number {
  return (
    0.2126 * linearise(color.r) +
    0.7152 * linearise(color.g) +
    0.0722 * linearise(color.b)
  );
}

export function contrastRatio(fg: string, bg: string, over?: string): number {
  const foreground = parseColor(fg);
  const background = parseColor(bg);
  let flattenedBackground = background;

  if (over !== undefined) {
    flattenedBackground = sourceOver(background, parseColor(over));
  } else if (background.a < 1) {
    throw new Error(`Transparent background "${bg}" requires an over colour`);
  }

  const flattenedForeground = sourceOver(foreground, flattenedBackground);
  const fgLuminance = relativeLuminance(flattenedForeground);
  const bgLuminance = relativeLuminance(flattenedBackground);
  const lighter = Math.max(fgLuminance, bgLuminance);
  const darker = Math.min(fgLuminance, bgLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

function lookupColor(name: string, colors: Record<string, string>): string {
  const value = colors[name];
  if (typeof value !== 'string') {
    throw new Error(`Unknown colour name "${name}"`);
  }
  return value;
}

export function checkPairs(
  pairs: readonly ContrastPair[],
  colors: Record<string, string>,
): ContrastResult[] {
  return pairs.map((pair) => {
    const fg = lookupColor(pair.fg, colors);
    const bg = lookupColor(pair.bg, colors);
    const over = pair.over === undefined ? undefined : lookupColor(pair.over, colors);
    const ratio = contrastRatio(fg, bg, over);
    const required = pair.kind === 'body' ? 4.5 : 3;
    return {
      name: pair.name,
      fg: pair.fg,
      bg: pair.bg,
      ratio,
      required,
      ok: ratio >= required,
    };
  });
}
