/**
 * CSS named colours (CSS Color Module Level 4) and a scanner for raw colour usage in source text.
 */

export const NAMED_COLORS: readonly string[] = [
  'aliceblue',
  'antiquewhite',
  'aqua',
  'aquamarine',
  'azure',
  'beige',
  'bisque',
  'black',
  'blanchedalmond',
  'blue',
  'blueviolet',
  'brown',
  'burlywood',
  'cadetblue',
  'chartreuse',
  'chocolate',
  'coral',
  'cornflowerblue',
  'cornsilk',
  'crimson',
  'cyan',
  'darkblue',
  'darkcyan',
  'darkgoldenrod',
  'darkgray',
  'darkgreen',
  'darkgrey',
  'darkkhaki',
  'darkmagenta',
  'darkolivegreen',
  'darkorange',
  'darkorchid',
  'darkred',
  'darksalmon',
  'darkseagreen',
  'darkslateblue',
  'darkslategray',
  'darkslategrey',
  'darkturquoise',
  'darkviolet',
  'deeppink',
  'deepskyblue',
  'dimgray',
  'dimgrey',
  'dodgerblue',
  'firebrick',
  'floralwhite',
  'forestgreen',
  'fuchsia',
  'gainsboro',
  'ghostwhite',
  'gold',
  'goldenrod',
  'gray',
  'green',
  'greenyellow',
  'grey',
  'honeydew',
  'hotpink',
  'indianred',
  'indigo',
  'ivory',
  'khaki',
  'lavender',
  'lavenderblush',
  'lawngreen',
  'lemonchiffon',
  'lightblue',
  'lightcoral',
  'lightcyan',
  'lightgoldenrodyellow',
  'lightgray',
  'lightgreen',
  'lightgrey',
  'lightpink',
  'lightsalmon',
  'lightseagreen',
  'lightskyblue',
  'lightslategray',
  'lightslategrey',
  'lightsteelblue',
  'lightyellow',
  'lime',
  'limegreen',
  'linen',
  'magenta',
  'maroon',
  'mediumaquamarine',
  'mediumblue',
  'mediumorchid',
  'mediumpurple',
  'mediumseagreen',
  'mediumslateblue',
  'mediumspringgreen',
  'mediumturquoise',
  'mediumvioletred',
  'midnightblue',
  'mintcream',
  'mistyrose',
  'moccasin',
  'navajowhite',
  'navy',
  'oldlace',
  'olive',
  'olivedrab',
  'orange',
  'orangered',
  'orchid',
  'palegoldenrod',
  'palegreen',
  'paleturquoise',
  'palevioletred',
  'papayawhip',
  'peachpuff',
  'peru',
  'pink',
  'plum',
  'powderblue',
  'purple',
  'rebeccapurple',
  'red',
  'rosybrown',
  'royalblue',
  'saddlebrown',
  'salmon',
  'sandybrown',
  'seagreen',
  'seashell',
  'sienna',
  'silver',
  'skyblue',
  'slateblue',
  'slategray',
  'slategrey',
  'snow',
  'springgreen',
  'steelblue',
  'tan',
  'teal',
  'thistle',
  'tomato',
  'turquoise',
  'violet',
  'wheat',
  'white',
  'whitesmoke',
  'yellow',
  'yellowgreen',
];

const COLOR_PROPERTIES: readonly string[] = [
  'color',
  'background',
  'background-color',
  'border-color',
  'outline-color',
  'fill',
  'stroke',
  'stop-color',
  'caret-color',
  'accent-color',
  'backgroundColor',
  'borderColor',
  'outlineColor',
  'stopColor',
  'caretColor',
  'accentColor',
];

function byLengthDesc(a: string, b: string): number {
  if (a.length !== b.length) {
    return b.length - a.length;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

const NAME_PATTERN = [...NAMED_COLORS].sort(byLengthDesc).join('|');
const PROPERTY_PATTERN = [...COLOR_PROPERTIES].sort(byLengthDesc).join('|');

// A whole string literal that holds nothing but a colour name (same quote on both sides).
// The opening quote must not follow a word character, so the closing quote of one literal is
// never taken for the opening quote of the next one.
const STRING_LITERAL = new RegExp(`(?<![A-Za-z0-9_])(["'\`])(\\s*)(${NAME_PATTERN})\\s*\\1`, 'gi');

// The value of a colour property: `color: white`, `fill="red"`, `backgroundColor: 'black'`.
const PROPERTY_VALUE = new RegExp(
  `(?<![A-Za-z0-9_-])(?:${PROPERTY_PATTERN})\\s*[:=]\\s*` +
    `["'\`]?(${NAME_PATTERN})(?![A-Za-z0-9_-])`,
  'gi',
);

function lineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function lineOf(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if ((starts[mid] ?? 0) <= offset) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return low + 1;
}

export function findNamedColors(source: string): { line: number; value: string }[] {
  const found = new Map<number, string>();
  for (const match of source.matchAll(STRING_LITERAL)) {
    const [, , ws = '', name = ''] = match;
    found.set((match.index ?? 0) + 1 + ws.length, name);
  }
  for (const match of source.matchAll(PROPERTY_VALUE)) {
    const [whole = '', name = ''] = match;
    found.set((match.index ?? 0) + whole.length - name.length, name);
  }
  const starts = lineStarts(source);
  return [...found.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([offset, value]) => ({ line: lineOf(starts, offset), value }));
}
