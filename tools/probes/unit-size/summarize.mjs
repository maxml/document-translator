import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const reportName = /^report(-seed-\d+)?\.txt$/;
const pairName = /^[a-z]{2}-[a-z]{2}$/;

export function readReports(dir) {
  const names = readdirSync(dir)
    .filter((name) => reportName.test(name))
    .sort((a, b) => {
      if (a === b) return 0;
      if (a === "report.txt") return -1;
      if (b === "report.txt") return 1;
      return Number(a.match(reportName)[1]) - Number(b.match(reportName)[1]);
    });

  return names.map((name) => ({
    name,
    text: readFileSync(join(dir, name), "utf8"),
  }));
}

export function summarize(files) {
  let rowCount = 0;
  let belowCount = 0;
  const notBelow = [];

  for (const { name, text } of files) {
    const firstLine = text.split(/\r?\n/, 1)[0];
    const inputs = firstLine.match(/^inputs: seed ([^,\s]+),/);
    if (!inputs) {
      throw new Error(`${name} has no inputs line`);
    }
    const seed = inputs[1];

    for (const line of text.split(/\r?\n/)) {
      if (line.startsWith("units:")) {
        break;
      }
      const cells = line.trim().split(/\s+/);
      if (cells.length !== 8 || !pairName.test(cells[0])) {
        continue;
      }

      const length = Number(cells[1]);
      if (length >= 2000) {
        const ratio = Number(cells[4]);
        rowCount += 1;
        if (ratio < 0.6) {
          belowCount += 1;
        } else {
          notBelow.push(
            `${cells[0]} ${length} ratio ${cells[4]} (seed ${seed})`,
          );
        }
      }
    }
  }

  const names = files.map(({ name }) => name).join(", ");
  const list = notBelow.length > 0 ? notBelow.join("; ") : "none";
  return [
    `Counts computed by summarize.mjs from ${names} (sweep rows only, four pairs per report)`,
    `sweep rows of 2000 characters and more: ${rowCount}`,
    `of them with a ratio below 0.6: ${belowCount}`,
    `not below 0.6: ${list}`,
  ].join("\n") + "\n";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2] ?? process.cwd();
  try {
    const files = readReports(dir);
    if (files.length === 0) {
      process.stderr.write(`error: no report files in ${dir}\n`);
      process.exitCode = 2;
    } else {
      process.stdout.write(summarize(files));
    }
  } catch (error) {
    process.stderr.write(`error: ${error.message}\n`);
    process.exitCode = 2;
  }
}
