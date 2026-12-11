import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { runProbe } from "../probe.mjs";

const phrases = JSON.parse(readFileSync(new URL("../samples/phrases.json", import.meta.url), "utf8"));

let server;
let url;
let mode = "echo";
const seen = [];

before(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const j = JSON.parse(body);
      seen.push({ path: req.url, method: req.method, ...j, q: undefined, qLength: j.q.length });
      if (mode === "reject" && j.q.length > 600) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "too long" }));
        return;
      }
      let out = j.q;
      if (mode === "truncate") out = j.q.slice(0, 350);
      if (mode === "reformat") out = j.q.replace(/(\d)\.(\d)/g, "$1,$2");
      if (mode === "midgap"&& j.q.length > 250 && j.q.length <= 400) out = j.q.slice(0, 100);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ translatedText: out }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

const base = () => ({ url, phrases, pairs: ["en-en"], lengths: [100, 300, 500, 1000, 5000], units: [300, 500], totalChars: 5000, seed: 1 });

test("a faithful engine passes at every length and every unit size, with ratio 1", async () => {
  mode = "echo";
  const r = await runProbe(base());
  assert.equal(r.sweep.length, 5);
  for (const row of r.sweep) {
    assert.equal(row.ratio, 1);
    assert.equal(row.numbersOk, true);
    assert.equal(row.digitsOk, true);
    assert.deepEqual(row.digitsMissing, []);
    assert.equal(row.pass, true);
    assert.equal(row.error, null);
  }
  assert.equal(r.sweep[4].inputChars, r.sweep[4].outputChars);
  assert.ok(r.sweep[4].inputChars >= 4960 && r.sweep[4].inputChars <= 5000);
  assert.equal(r.units.length, 2);
  assert.ok(r.units.every((u) => u.pass && u.numbersOk && u.ratio === 1));
  assert.ok(r.units[0].parts > r.units[1].parts);
  assert.deepEqual(r.largestPass, { "en-en": 5000 });
});

test("an engine that truncates fails the long inputs, the numbers check sees the loss, and a unit under the cut passes", async () => {
  mode = "truncate";
  const r = await runProbe(base());
  const by = Object.fromEntries(r.sweep.map((x) => [x.length, x]));
  assert.equal(by[100].pass, true);
  assert.equal(by[300].pass, true);
  assert.equal(by[500].pass, false);
  assert.ok(by[500].ratio < 0.8);
  assert.equal(by[5000].numbersOk, false);
  assert.ok(by[5000].missing.length > 0);
  assert.equal(by[5000].digitsOk, false);
  assert.ok(by[5000].digitsMissing.length > 0);
  assert.deepEqual(r.largestPass, { "en-en": 300 });
  const u = Object.fromEntries(r.units.map((x) => [x.unit, x]));
  assert.equal(u[300].pass, true);
  assert.equal(u[500].pass, false);
});

test("a changed separator fails the strict numbers column but not the digits column, and the row still passes", async () => {
  mode = "reformat";
  const r = await runProbe({ ...base(), lengths: [5000], units: [] });
  const row = r.sweep[0];
  assert.equal(row.ratio, 1);
  assert.equal(row.numbersOk, false);
  assert.equal(row.digitsOk, true);
  assert.deepEqual(row.digitsMissing, []);
  assert.deepEqual(row.digitsAdded, []);
  assert.equal(row.pass, true);
  assert.match(r.report, /^en-en\s+5000\s+\d+\s+\d+\s+1\.000\s+0\/[1-9]\d*\s+lost\s+pass\s*$/m);
  assert.ok(row.digitsTotal > 0);
});

test("largestPass stops at the first failure even when a longer input passes again", async () => {
  mode = "midgap";
  const r = await runProbe({ ...base(), lengths: [100, 300, 500], units: [] });
  assert.deepEqual(r.sweep.map((x) => x.pass), [true, false, true]);
  assert.deepEqual(r.largestPass, { "en-en": 100 });
});

test("a request the engine refuses is recorded as an error row and the run goes on", async () => {
  mode = "reject";
  const r = await runProbe(base());
  const by = Object.fromEntries(r.sweep.map((x) => [x.length, x]));
  assert.equal(by[300].error, null);
  assert.match(by[1000].error, /400/);
  assert.equal(by[1000].pass, false);
  assert.equal(by[1000].ratio, null);
  assert.equal(by[500].error, null);
  assert.deepEqual(r.largestPass, { "en-en": 500 });
  assert.match(r.report, /400/);
});

test("the request is a POST to /translate with the pair codes and the text format", async () => {
  mode = "echo";
  seen.length = 0;
  await runProbe({ ...base(), pairs: ["de-en"], lengths: [100], units: [] });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].method, "POST");
  assert.equal(seen[0].path, "/translate");
  assert.equal(seen[0].source, "de");
  assert.equal(seen[0].target, "en");
  assert.equal(seen[0].format, "text");
  assert.ok(seen[0].qLength > 60 && seen[0].qLength <= 100);
});

test("the report is the same on a second run, names pair, length, ratio and the numbers result, and holds no translated text", async () => {
  mode = "truncate";
  const a = await runProbe(base());
  const b = await runProbe(base());
  assert.equal(a.report, b.report);
  assert.match(a.report, /^en-en\s+500\s+\d+\s+\d+\s+0\.\d{3}\s+\d+\/\d+\s+(ok|lost)\s+fail\s*$/m);
  assert.match(a.report, /^en-en\s+300\s+\d+\s+\d+\s+1\.000\s+0\/\d+\s+ok\s+pass\s*$/m);
  const big = a.sweep[4];
  assert.match(a.report, new RegExp(`^en-en\\s+5000\\s+\\d+\\s+\\d+\\s+\\d\\.\\d{3}\\s+${big.digitsMissing.length}\\/${big.digitsTotal}\\s+`, "m"));
  assert.ok(big.digitsTotal >= big.digitsMissing.length && big.digitsMissing.length > 0);
  assert.match(a.report, /largest passing length/i);
  const text = a.sweep[1].inputText;
  assert.ok(typeof text === "string" && text.length > 0);
  assert.ok(!a.report.includes(text.slice(0, 40)));
  assert.ok(typeof a.sweep[1].outputText === "string");
});

test("the samples keep the full texts so a reader can look at what the engine returned", async () => {
  mode = "echo";
  const r = await runProbe({ ...base(), lengths: [300], units: [300] });
  assert.equal(r.sweep[0].outputText, r.sweep[0].inputText);
  assert.equal(r.units[0].outputText.length, r.units[0].outputChars);
});
