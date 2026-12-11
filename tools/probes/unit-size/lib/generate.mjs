const mulberry32 = (initialSeed) => {
  let seed = initialSeed;
  return () => {
    let t = (seed += 0x6D2B79F5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export function makeInput(phrases, { lang, length, seed }) {
  const random = mulberry32(seed);
  const { connectors, clauses } = phrases[lang];
  const choose = (items) => items[Math.floor(random() * items.length)];
  const render = (clause) => clause.toLowerCase().replace(/\{(int|dec|thou|id)\}/g, (_, name) => {
    switch (name) {
      case "int": return String(2 + Math.floor(random() * 9998));
      case "dec": {
        const value = `${1 + Math.floor(random() * 99)}.${1 + Math.floor(random() * 9)}`;
        return lang === "en" ? value : value.replace(".", ",");
      }
      case "thou": {
        const value = String(1000 + Math.floor(random() * 99000));
        const separator = lang === "en" ? "," : lang === "de" ? "." : "\u00a0";
        return value.replace(/\B(?=(\d{3})+(?!\d))/g, separator);
      }
      case "id":
        if (random() < 0.5) {
          const letters = String.fromCharCode(65 + Math.floor(random() * 26), 65 + Math.floor(random() * 26));
          const digits = Array.from({ length: 4 }, () => Math.floor(random() * 10)).join("");
          return `${letters}-${digits}`;
        }
        return `v${1 + Math.floor(random() * 9)}.${1 + Math.floor(random() * 9)}.${1 + Math.floor(random() * 9)}`;
    }
    return "";
  });
  let text = render(choose(clauses));
  while (text.length < Math.max(6000, length)) {
    text += ` ${choose(connectors)} ${render(choose(clauses))}`;
  }
  const cut = text.slice(0, length);
  if (length < text.length && text[length] !== " " && cut.at(-1) !== " ") {
    const boundary = cut.lastIndexOf(" ");
    return (boundary < 0 ? "" : cut.slice(0, boundary)).trim();
  }
  return cut.trim();
}

export function splitAtWords(text, max) {
  if (!text) return [];
  const parts = [];
  let current = "";
  for (const word of text.split(" ").filter(Boolean)) {
    if (word.length > max) {
      if (current) parts.push(current);
      current = "";
      for (let i = 0; i < word.length; i += max) parts.push(word.slice(i, i + max));
      continue;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= max) current = candidate;
    else {
      parts.push(current);
      current = word;
    }
  }
  if (current) parts.push(current);
  return parts;
}
