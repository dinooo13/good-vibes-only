# csvpeek internal specification

## Architecture & Module Graph
`src/cli.js` implements a synchronous UTF-8 line splitter using `node:fs`
`readFileSync` followed by a positional array reducer that maps header tokens to
record object entries via `Object.fromEntries`. Argument parsing scans
`process.argv.slice(2)` linearly for `--rows` and `--json` flags without
external dependencies.

## Internal Invariants
- Delimiter tokenization is strictly comma-based with zero external runtime dependencies.
- Output formatting branches between `console.table` and indented `JSON.stringify`.
- Exit code 0 is returned on `--help` or successful parse.

## Development Setup
Requires Node.js >= 20. Run `node src/cli.js sample.csv --rows 5 --json`.
