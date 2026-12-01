import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSevro } from "./run.ts";

const EVALS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(EVALS_DIR, "..");

interface ManifestCase {
  caseId: string;
  layer: string;
  skill: string;
  resultFile: string;
  exitCode: number;
}

interface RunManifest {
  pluginVersion: string;
  generatedAt: string;
  host: string;
  model: string;
  effort: string;
  condition: string;
  trials: number;
  threshold: number;
  dry: boolean;
  baseline: boolean;
  includeSemantic: boolean;
  semanticHost: string | null;
  semanticModel: string | null;
  cases: ManifestCase[];
}

interface SevroReportRow {
  caseId: string;
  task?: string;
  execution?: string;
  grading?: string;
  taskPassRate?: number | null;
  trialCount?: number;
  candidateRoute?: { host?: string; model?: string; effort?: string };
}

function printHelp() {
  console.log(`Usage: node evals/report.ts --manifest <path> [--manifest <path> ...] [--out <path>]

Generate a compact, sanitized evals/RESULTS.md scorecard from retained Sevro
run manifests using \`sevro report --json\`. Raw transcripts and .sevro/ paths
are never included.

Options:
  --manifest <path>   Run manifest produced by evals/run.ts (repeatable)
  --note <text>       Optional run note appended under Notes (repeatable)
  --out <path>        Output Markdown path (default: evals/RESULTS.md)
  -h, --help          Show this help`);
}

async function readReportRows(manifest: RunManifest) {
  const files = manifest.cases.map((c) => c.resultFile);
  const res = await spawnSevro([
    "report",
    "--json",
    ...files.flatMap((file) => ["--result-file", file]),
  ]);
  if (res.code !== 0) {
    throw new Error(`sevro report failed for ${manifest.host}: ${res.stderr}`);
  }
  const doc = JSON.parse(res.stdout) as {
    rows?: SevroReportRow[];
    cases?: SevroReportRow[];
  };
  return doc.rows ?? doc.cases ?? [];
}

function formatPassRate(row: SevroReportRow | undefined, fallbackTrials: number, exitCode: number): string {
  if (!row) return exitCode === 0 ? "pass" : "fail";
  const trials = typeof row.trialCount === "number" ? row.trialCount : fallbackTrials;
  const rate = row.taskPassRate;
  if (typeof rate === "number") {
    const passed = Math.round(rate * trials);
    return `${passed}/${trials}, ${Math.round(rate * 100)}%`;
  }
  return row.task ?? (exitCode === 0 ? "passed" : "failed");
}

function isPassed(row: SevroReportRow | undefined, exitCode: number): boolean {
  if (!row) return exitCode === 0;
  return row.task === "passed";
}

async function main() {
  const argv = process.argv.slice(2);
  const manifestPaths: string[] = [];
  const notes: string[] = [];
  let outPath = join(EVALS_DIR, "RESULTS.md");

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      printHelp();
      return;
    }
    if (arg === "--manifest") {
      const value = argv[++i];
      if (!value) throw new Error("Missing path after --manifest");
      manifestPaths.push(resolve(value));
    } else if (arg === "--note") {
      const value = argv[++i];
      if (!value) throw new Error("Missing text after --note");
      notes.push(value);
    } else if (arg === "--out") {
      const value = argv[++i];
      if (!value) throw new Error("Missing path after --out");
      outPath = resolve(value);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (manifestPaths.length === 0) {
    throw new Error("Pass at least one --manifest <path>.");
  }

  const pluginJson = JSON.parse(
    await readFile(join(REPO_ROOT, "plugins", "good-vibes-only", "plugin.json"), "utf8"),
  ) as { version: string };

  const runs: Array<{ manifest: RunManifest; rowsByCase: Map<string, SevroReportRow> }> = [];
  for (const path of manifestPaths) {
    const manifest = JSON.parse(await readFile(path, "utf8")) as RunManifest;
    if (manifest.dry) {
      throw new Error(`Refusing to publish dry run manifest (${path}) as live RESULTS.md.`);
    }
    const rows = await readReportRows(manifest);
    const rowsByCase = new Map<string, SevroReportRow>();
    for (const row of rows) {
      rowsByCase.set(row.caseId, row);
    }
    runs.push({ manifest, rowsByCase });
  }

  const dateUtc = new Date().toISOString().slice(0, 10);
  const lines: string[] = [
    "# Skill Evaluation Results",
    "",
    `Latest sanitized summary from [Sevro](https://github.com/BjRo/sevro) for \`good-vibes-only\` **v${pluginJson.version}** (${dateUtc}).`,
    "Previous runs live in Git history; raw transcripts and trial logs remain gitignored under `evals/.sevro/`.",
    "",
    "> **Scope note:** Sevro natively evaluates Claude Code and Codex in offline sandboxes. Antigravity and live GitHub / T3 Code MCP flows (`ship-it` merging, `fan-out` thread orchestration, live `project-digest`, preview browser / simulator `verify`) are outside these runs and are scoped here to passive routing and boundary compliance.",
    "",
    "## Run summary",
    "",
    "| Host | Model | Effort | Condition | Trials | Passed |",
    "| --- | --- | --- | --- | --- | --- |",
  ];

  for (const { manifest, rowsByCase } of runs) {
    const total = manifest.cases.length;
    const passed = manifest.cases.filter((c) => isPassed(rowsByCase.get(c.caseId), c.exitCode)).length;
    const pct = total > 0 ? Math.round((passed / total) * 100) : 0;
    const semNote = manifest.includeSemantic && manifest.semanticModel
      ? ` (+ ${manifest.semanticModel} judge)`
      : "";
    lines.push(
      `| ${manifest.host} | \`${manifest.model}\`${semNote} | ${manifest.effort} | ${manifest.condition} | ${manifest.trials} | ${passed}/${total} (${pct}%) |`,
    );
  }

  // Layer breakdown + per-case table.
  const allCaseOrder = runs[0]!.manifest.cases;
  const hostHeaders = runs.map((r) => `${r.manifest.host} (\`${r.manifest.model}\`)`);

  for (const layer of ["routing", "guardrails", "workspace"]) {
    const layerCases = allCaseOrder.filter((c) => c.layer === layer);
    if (layerCases.length === 0) continue;
    const title = layer.charAt(0).toUpperCase() + layer.slice(1);
    lines.push(
      "",
      `## ${title}`,
      "",
      `| Case | Skill | ${hostHeaders.join(" | ")} |`,
      `| --- | --- | ${hostHeaders.map(() => "---").join(" | ")} |`,
    );
    for (const c of layerCases) {
      const cells = runs.map(({ manifest, rowsByCase }) => {
        const mc = manifest.cases.find((item) => item.caseId === c.caseId);
        if (!mc) return "—";
        const row = rowsByCase.get(c.caseId);
        const ok = isPassed(row, mc.exitCode);
        const icon = ok ? "PASS" : "FAIL";
        const rate = formatPassRate(row, manifest.trials, mc.exitCode);
        return `${icon} (${rate})`;
      });
      lines.push(`| \`${c.caseId}\` | \`${c.skill}\` | ${cells.join(" | ")} |`);
    }
  }

  if (notes.length > 0) {
    lines.push("", "## Notes", "");
    for (const note of notes) {
      lines.push(`- ${note}`);
    }
  }

  lines.push("");
  await writeFile(outPath, lines.join("\n"));
  console.log(`Wrote sanitized summary to ${outPath}`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Error: ${message}`);
  process.exit(1);
});
