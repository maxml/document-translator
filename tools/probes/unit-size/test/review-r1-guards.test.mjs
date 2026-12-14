// Review round 1 of the unit-size probe: pins for the two verdict guards of the
// probe (green on the candidate). No test of the author goes red when either is removed.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { runProbe } from "../probe.mjs";

const phrases = JSON.parse(readFileSync(new URL("../samples/phrases.json", import.meta.url), "utf8"));

let server;
let url;
let mode = "add";
before(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const j = JSON.parse(body);
      let out = `${j.q} 4242`;
      if (mode === "pad") out = j.q.length > 1000 ? `${j.q} ${j.q.replace(/\d/g, "")}` : j.q;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ translatedText: out }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

test("guard: a row whose output adds digit groups fails the verdict", async () => {
  mode = "add";
  const r = await runProbe({ url, phrases, pairs: ["en-en"], lengths: [5000], units: [300], totalChars: 5000, seed: 1 });
  assert.equal(r.units[0].digitsMissing.length, 0);
  assert.ok(r.units[0].digitsAdded.length > 0);
  assert.equal(r.units[0].pass, false);
});

test("guard: a row whose ratio is far above the pair's reference fails the verdict with digits intact", async () => {
  mode = "pad";
  const r = await runProbe({ url, phrases, pairs: ["en-en"], lengths: [100, 3000], units: [3000], totalChars: 3000, seed: 1 });
  const long = r.sweep.find((row) => row.length === 3000);
  assert.equal(long.digitsOk, true);
  assert.ok(long.ratio > 1.5, `ratio ${long.ratio}`);
  assert.equal(long.pass, false);
  assert.equal(r.largestPass["en-en"], 100);
});
