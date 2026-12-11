// This file is the single source of the design tokens. The stylesheet
// src/styles.css is generated from it by scripts/build-css.mjs. Values were
// observed on the company's public site on 2026-12-10 and are our own choice
// of tokens; see docs/design/brand.md.

export const tokens = {
  color: {
    page: '#242424',
    header: '#000000',
    surface: '#1e1e1e',
    overlay: '#ffffff29',
    fg: '#e0e0e0',
    'fg-muted': '#b0b0b0',
    'fg-inverse': '#000000',
    border: '#ffffff29',
    accent: '#ffffff',
    'accent-fg': '#000000',
    focus: '#41c87f',
    success: '#41c87f',
    warning: '#f15a24',
    danger: '#ff1717',
    'danger-fg': '#ff6b6b',
    info: '#4bf9ef',
  },
  font: {
    display: "'Montserrat', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
    body: "'Montserrat', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
    mono: "ui-monospace, Menlo, Monaco, 'Cascadia Mono', monospace",
  },
  fontWeight: {
    regular: 400,
    medium: 500,
    semibold: 600,
  },
  fontSize: {
    label: '14px',
    button: '14px',
    body: '16px',
    h2: '40px',
    h1: '56px',
  },
  tracking: {
    label: '1.6px',
    button: '0.35px',
  },
  radius: {
    xs: '4px',
    sm: '8px',
    md: '12px',
    lg: '16px',
    pill: '160px',
  },
  space: {
    unit: '4px',
    '1': '4px',
    '2': '8px',
    '3': '12px',
    '4': '16px',
    '6': '24px',
    '8': '32px',
    '12': '48px',
  },
  size: {
    'header-height': '80px',
    'content-max': '1100px',
  },
} as const;

export type ColorToken = keyof typeof tokens.color;

export function tokenVariables(): Record<string, string> {
  return {
    '--color-page': tokens.color.page,
    '--color-header': tokens.color.header,
    '--color-surface': tokens.color.surface,
    '--color-overlay': tokens.color.overlay,
    '--color-fg': tokens.color.fg,
    '--color-fg-muted': tokens.color['fg-muted'],
    '--color-fg-inverse': tokens.color['fg-inverse'],
    '--color-border': tokens.color.border,
    '--color-accent': tokens.color.accent,
    '--color-accent-fg': tokens.color['accent-fg'],
    '--color-focus': tokens.color.focus,
    '--color-success': tokens.color.success,
    '--color-warning': tokens.color.warning,
    '--color-danger': tokens.color.danger,
    '--color-danger-fg': tokens.color['danger-fg'],
    '--color-info': tokens.color.info,
    '--font-display': tokens.font.display,
    '--font-body': tokens.font.body,
    '--font-mono': tokens.font.mono,
    '--font-weight-regular': String(tokens.fontWeight.regular),
    '--font-weight-medium': String(tokens.fontWeight.medium),
    '--font-weight-semibold': String(tokens.fontWeight.semibold),
    '--text-label': tokens.fontSize.label,
    '--text-button': tokens.fontSize.button,
    '--text-body': tokens.fontSize.body,
    '--text-h2': tokens.fontSize.h2,
    '--text-h1': tokens.fontSize.h1,
    '--tracking-label': tokens.tracking.label,
    '--tracking-button': tokens.tracking.button,
    '--radius-xs': tokens.radius.xs,
    '--radius-sm': tokens.radius.sm,
    '--radius-md': tokens.radius.md,
    '--radius-lg': tokens.radius.lg,
    '--radius-pill': tokens.radius.pill,
    '--spacing': tokens.space.unit,
    '--space-1': tokens.space['1'],
    '--space-2': tokens.space['2'],
    '--space-3': tokens.space['3'],
    '--space-4': tokens.space['4'],
    '--space-6': tokens.space['6'],
    '--space-8': tokens.space['8'],
    '--space-12': tokens.space['12'],
    '--size-header-height': tokens.size['header-height'],
    '--size-content-max': tokens.size['content-max'],
  };
}

export const fontFaces: readonly {
  family: string;
  weight: number;
  subset: 'cyrillic' | 'latin';
  file: string;
  unicodeRange: string;
}[] = [
  {
    family: 'Montserrat',
    weight: 400,
    subset: 'cyrillic',
    file: 'fonts/montserrat-cyrillic-400-normal.woff2',
    unicodeRange: 'U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116',
  },
  {
    family: 'Montserrat',
    weight: 400,
    subset: 'latin',
    file: 'fonts/montserrat-latin-400-normal.woff2',
    unicodeRange: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD',
  },
  {
    family: 'Montserrat',
    weight: 500,
    subset: 'cyrillic',
    file: 'fonts/montserrat-cyrillic-500-normal.woff2',
    unicodeRange: 'U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116',
  },
  {
    family: 'Montserrat',
    weight: 500,
    subset: 'latin',
    file: 'fonts/montserrat-latin-500-normal.woff2',
    unicodeRange: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD',
  },
  {
    family: 'Montserrat',
    weight: 600,
    subset: 'cyrillic',
    file: 'fonts/montserrat-cyrillic-600-normal.woff2',
    unicodeRange: 'U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116',
  },
  {
    family: 'Montserrat',
    weight: 600,
    subset: 'latin',
    file: 'fonts/montserrat-latin-600-normal.woff2',
    unicodeRange: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD',
  },
];
