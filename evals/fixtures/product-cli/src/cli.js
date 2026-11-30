#!/usr/bin/env node
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
if (args.length === 0 || args.includes("--help")) {
  console.log("Usage: csvpeek <file.csv> [--rows N] [--json]");
  process.exit(0);
}
const file = args[0];
const rowsIdx = args.indexOf("--rows");
const maxRows = rowsIdx >= 0 ? Number(args[rowsIdx + 1]) : 10;
const asJson = args.includes("--json");
const lines = readFileSync(file, "utf8").trim().split(/\r?\n/);
const headers = (lines[0] ?? "").split(",");
const records = lines.slice(1, 1 + maxRows).map((line) => {
  const cols = line.split(",");
  return Object.fromEntries(headers.map((h, i) => [h, cols[i] ?? ""]));
});
if (asJson) {
  console.log(JSON.stringify(records, null, 2));
} else {
  console.table(records);
}
