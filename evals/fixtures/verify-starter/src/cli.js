#!/usr/bin/env node
const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log("Usage: node src/cli.js <numbers...>");
  process.exit(0);
}
const nums = args.map(Number);
if (nums.length === 0 || nums.some((n) => Number.isNaN(n))) {
  console.error("Provide one or more numbers.");
  process.exit(2);
}
const total = nums.reduce((a, b) => a + b, 0);
console.log(JSON.stringify({ count: nums.length, sum: total, mean: total / nums.length }));
