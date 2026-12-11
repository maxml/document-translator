import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeInput, splitAtWords } from "./lib/generate.mjs";
import { extractTokens, extractDigitGroups, compareTokens } from "./lib/tokens.mjs";

// Allowed output/input ratio range, as factors of the first sweep row's ratio.
const RATIO_FACTORS = { min: 0.8, max: 1.25 };

async function translate(url, source, target, text) {
  try {
    const res = await fetch(`${url.replace(/\/+$/, "")}/translate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ q: text, source, target, format: "text" }),
    });
    if (res.status !== 200) return { error: `HTTP ${res.status}` };
    const data = await res.json().catch(() => null);
    if (typeof data?.translatedText !== "string") return { error: "HTTP 200 without translatedText" };
    return { output: data.translatedText };
  } catch (err) {
    return { error: String(err?.message ?? err) };
  }
}

async function timedTranslate(log, label, url, source, target, text) {
  const start = Date.now();
  const result = await translate(url, source, target, text);
  log(`${label} ${Date.now() - start}`);
  return result;
}

function scoreRow(text, output, error, reference, source, target) {
  const failed = {
    inputChars: text.length, outputChars: 0, ratio: null, numbersOk: false,
    missing: [], added: [], pass: false, error, inputText: text, outputText: "",
    digitsOk: false, digitsMissing: [], digitsAdded: [],
    digitsTotal: 0,
  };
  if (error) return failed;
  const ratio = Math.round((output.length / text.length) * 1000) / 1000;
  const cmp = compareTokens(extractTokens(text, source), extractTokens(output, target));
  const groups = extractDigitGroups(text);
  const digits = compareTokens(groups, extractDigitGroups(output));
  const ref = reference === undefined ? ratio : reference;
  const inRange = ref !== null && ratio >= ref * RATIO_FACTORS.min && ratio <= ref * RATIO_FACTORS.max;
  return {
    ...failed, outputChars: output.length, ratio, numbersOk: cmp.ok, missing: cmp.missing,
    added: cmp.added, digitsOk: digits.ok, digitsMissing: digits.missing, digitsAdded: digits.added,
    pass: digits.ok && inRange, error: null, outputText: output,
    digitsTotal: groups.length,
  };
}

async function translateParts(log, pair, unit, url, source, target, parts) {
  const outputs = [];
  for (const part of parts) {
    const r = await timedTranslate(log, `${pair} ${unit}`, url, source, target, part);
    if (r.error) return { error: r.error, output: "" };
    outputs.push(r.output);
  }
  return { error: null, output: outputs.join(" ") };
}

function findLargestPass(sweep, pairs) {
  const result = {};
  for (const pair of pairs) {
    result[pair] = 0;
    for (const row of sweep.filter((r) => r.pair === pair)) {
      if (!row.pass) break;
      result[pair] = row.length;
    }
  }
  return result;
}

function verdictCells(row) {
  const ratio = row.ratio === null ? "n/a" : row.ratio.toFixed(3);
  const added = row.digitsAdded.length > 0 ? `+${row.digitsAdded.length}` : "";
  return [row.inputChars, row.outputChars, ratio, row.error ? "n/a" : `${row.digitsMissing.length}/${row.digitsTotal}${added}`, row.numbersOk ? "ok" : "lost", row.pass ? "pass" : "fail"];
}

function formatRow(row, leading) {
  const line = [...leading, ...verdictCells(row)].join("  ");
  return row.error ? `${line}  error: ${row.error.replace(/\s+/g, " ")}` : line;
}

function formatReport(sweep, units, largestPass, inputs) {
  return [
    `inputs: seed ${inputs.seed}, pairs ${inputs.pairs.join(",")}, sweep lengths ${inputs.lengths.join(",")}, unit sizes ${inputs.unitSizes.join(",")}, total ${inputs.totalChars}`,
    "digits cell: lost/total, then +N when the output has N digit groups the input does not",
    "",
    "sweep: one request per input, no punctuation",
    "pair length in out ratio digits-lost numbers verdict",
    ...sweep.map((r) => formatRow(r, [r.pair, r.length])),
    "",
    "units: the same text cut at word boundaries, one request per unit",
    "pair unit parts in out ratio digits-lost numbers verdict",
    ...units.map((r) => formatRow(r, [r.pair, r.unit, r.parts])),
    "",
    ...Object.entries(largestPass).map(([pair, n]) => `largest passing length: ${pair} ${n}`),
  ].join("\n");
}

export async function runProbe({ url, phrases, pairs, lengths, units, totalChars, seed, log = () => {} }) {
  const sweep = [];
  const unitRows = [];
  const reference = {};
  for (const pair of pairs) {
    const [source, target] = pair.split("-");
    for (const length of lengths) {
      const text = makeInput(phrases, { lang: source, length, seed });
      const r = await timedTranslate(log, `${pair} ${length}`, url, source, target, text);
      const row = { pair, length, ...scoreRow(text, r.output, r.error ?? null, reference[pair], source, target) };
      if (!(pair in reference)) reference[pair] = row.ratio;
      sweep.push(row);
    }
  }
  for (const pair of pairs) {
    const [source, target] = pair.split("-");
    const text = makeInput(phrases, { lang: source, length: totalChars, seed });
    for (const unit of units) {
      const parts = splitAtWords(text, unit);
      const r = await translateParts(log, pair, unit, url, source, target, parts);
      const scored = scoreRow(text, r.output, r.error, reference[pair], source, target);
      unitRows.push({ pair, unit, parts: parts.length, ...scored });
    }
  }
  const largestPass = findLargestPass(sweep, pairs);
  const inputs = { seed, pairs, lengths, unitSizes: units, totalChars };
  return { inputs, sweep, units: unitRows, largestPass, report: formatReport(sweep, unitRows, largestPass, inputs) };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) args[argv[i].slice(2)] = argv[++i];
  }
  return args;
}

const list = (value, fallback) => (value ?? fallback).split(",").map((s) => s.trim()).filter(Boolean);

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.url || !args.out) {
    console.error("usage: node probe.mjs --url <engine-url> --out <result.json> [--seed n] [--pairs a-b,...] [--lengths n,...] [--units n,...] [--total n] [--phrases file]");
    process.exit(2);
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const phrases = JSON.parse(readFileSync(args.phrases ?? resolve(here, "samples/phrases.json"), "utf8"));
  const result = await runProbe({
    url: args.url,
    phrases,
    pairs: list(args.pairs, "en-uk,uk-en,en-de,de-en"),
    lengths: list(args.lengths, "100,200,300,400,500,600,700,800,900,1000,1500,2000,3000,4000,5000").map(Number),
    units: list(args.units, "100,150,200,250,300,500,700").map(Number),
    totalChars: Number(args.total ?? 5000),
    seed: Number(args.seed ?? 20261211),
    log: (line) => console.error(line),
  });
  console.log(result.report);
  const { inputs, sweep, units, largestPass } = result;
  mkdirSync(dirname(resolve(args.out)), { recursive: true });
  writeFileSync(args.out, JSON.stringify({ ...inputs, sweep, units, largestPass }, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
