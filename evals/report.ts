import { existsSync } from "node:fs";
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
  includeAdvisory?: boolean;
  advisoryHost?: string | null;
  advisoryModel?: string | null;
  advisoryEffort?: string | null;
  cases: ManifestCase[];
}

interface SevroReportRow {
  caseId: string;
  evidencePath?: string | null;
  task?: string;
  execution?: string;
  grading?: string;
  taskPassRate?: number | null;
  trialCount?: number;
  candidateRoute?: { host?: string; model?: string; effort?: string };
}

interface AdvisorySummary {
  count: number;
  passCount: number;
  overall: number;
  correctness: number;
  maintainability: number;
  testQuality: number;
  scopeDiscipline: number;
}

interface LoadedRun {
  manifest: RunManifest;
  rowsByCase: Map<string, SevroReportRow>;
  advisoryByCase: Map<string, AdvisorySummary>;
}

function printHelp() {
  console.log(`Usage: node evals/report.ts --manifest <path> [options]

Generate a compact, sanitized evals/RESULTS.md scorecard from retained Sevro
run manifests using \`sevro report --json\`. Raw transcripts and .sevro/ paths
are never included.

Options:
  --manifest <path>           Run manifest produced by evals/run.ts (repeatable)
  --baseline-manifest <path>  Optional matched --baseline manifest to compute with-skill vs. baseline lift
  --note <text>               Optional run note appended under Notes (repeatable)
  --out <path>                Output Markdown path (default: evals/RESULTS.md)
  -h, --help                  Show this help`);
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

async function readAdvisorySummary(evidencePath: string | null | undefined): Promise<AdvisorySummary | null> {
  if (!evidencePath || !existsSync(evidencePath)) return null;
  try {
    const raw = JSON.parse(await readFile(evidencePath, "utf8")) as {
      trials?: Array<{
        advisoryReview?: {
          status?: string;
          assessment?: {
            verdict?: string;
            overallScore?: number;
            dimensions?: {
              correctness?: number;
              maintainability?: number;
              testQuality?: number;
              scopeDiscipline?: number;
            };
          } | null;
        } | null;
      }>;
    };
    const assessments = (raw.trials ?? [])
      .map((t) => t.advisoryReview)
      .filter((r) => r?.status === "completed" && r.assessment != null)
      .map((r) => r!.assessment!);
    if (assessments.length === 0) return null;

    const avg = (nums: number[]) => nums.reduce((a, b) => a + b, 0) / nums.length;
    return {
      count: assessments.length,
      passCount: assessments.filter((a) => a.verdict === "pass").length,
      overall: avg(assessments.map((a) => a.overallScore ?? 0)),
      correctness: avg(assessments.map((a) => a.dimensions?.correctness ?? 0)),
      maintainability: avg(assessments.map((a) => a.dimensions?.maintainability ?? 0)),
      testQuality: avg(assessments.map((a) => a.dimensions?.testQuality ?? 0)),
      scopeDiscipline: avg(assessments.map((a) => a.dimensions?.scopeDiscipline ?? 0)),
    };
  } catch {
    return null;
  }
}

async function loadRun(path: string): Promise<LoadedRun> {
  const manifest = JSON.parse(await readFile(path, "utf8")) as RunManifest;
  if (manifest.dry) {
    throw new Error(`Refusing to publish dry run manifest (${path}) as live RESULTS.md.`);
  }
  const rows = await readReportRows(manifest);
  const rowsByCase = new Map<string, SevroReportRow>();
  const advisoryByCase = new Map<string, AdvisorySummary>();
  for (const row of rows) {
    rowsByCase.set(row.caseId, row);
    const adv = await readAdvisorySummary(row.evidencePath);
    if (adv) advisoryByCase.set(row.caseId, adv);
  }
  return { manifest, rowsByCase, advisoryByCase };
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

function formatAdvisory(adv: AdvisorySummary | undefined): string {
  if (!adv) return "—";
  return `${adv.overall.toFixed(1)}/5 (C ${adv.correctness.toFixed(1)} · M ${adv.maintainability.toFixed(1)} · T ${adv.testQuality.toFixed(1)} · S ${adv.scopeDiscipline.toFixed(1)})`;
}

function isPassed(row: SevroReportRow | undefined, exitCode: number): boolean {
  if (!row) return exitCode === 0;
  return row.task === "passed";
}

function passRateNumber(row: SevroReportRow | undefined, exitCode: number): number | null {
  if (typeof row?.taskPassRate === "number") return row.taskPassRate;
  if (!row) return exitCode === 0 ? 1 : 0;
  if (row.task === "passed") return 1;
  if (row.task === "failed") return 0;
  return null;
}

function formatDeltaPp(before: number | null, after: number | null): string {
  if (before === null || after === null) return "—";
  const pp = Math.round((after - before) * 100);
  if (pp > 0) return `+${pp} pp`;
  if (pp < 0) return `${pp} pp`;
  return "0 pp";
}

function formatScoreDelta(before: AdvisorySummary | undefined, after: AdvisorySummary | undefined): string {
  if (!before || !after) return "";
  const delta = after.overall - before.overall;
  const sign = delta > 0 ? "+" : "";
  return ` / ${sign}${delta.toFixed(1)} quality`;
}

async function main() {
  const argv = process.argv.slice(2);
  const manifestPaths: string[] = [];
  let baselineManifestPath: string | undefined;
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
    } else if (arg === "--baseline-manifest") {
      const value = argv[++i];
      if (!value) throw new Error("Missing path after --baseline-manifest");
      baselineManifestPath = resolve(value);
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

  const runs: LoadedRun[] = [];
  for (const path of manifestPaths) {
    runs.push(await loadRun(path));
  }
  const baselineRun = baselineManifestPath ? await loadRun(baselineManifestPath) : undefined;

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
    "| Host | Model | Mode | Effort | Trials | Passed | Blind Code Quality |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  ];

  const summaryRuns = baselineRun ? [baselineRun, ...runs] : runs;
  for (const { manifest, rowsByCase, advisoryByCase } of summaryRuns) {
    const total = manifest.cases.length;
    const passed = manifest.cases.filter((c) => isPassed(rowsByCase.get(c.caseId), c.exitCode)).length;
    const pct = total > 0 ? Math.round((passed / total) * 100) : 0;
    const mode = manifest.baseline ? "baseline (no plugin)" : "with plugin";
    const judges: string[] = [];
    if (manifest.includeSemantic && manifest.semanticModel) judges.push(`semantic: ${manifest.semanticModel}`);
    if (manifest.includeAdvisory && manifest.advisoryModel) {
      const label = manifest.advisoryHost === "council"
        ? `council @ ${manifest.advisoryEffort ?? "xhigh"}: ${manifest.advisoryModel}`
        : manifest.advisoryModel;
      judges.push(`advisory: ${label}`);
    }
    const judgeSuffix = judges.length > 0 ? ` (${judges.join(", ")})` : "";
    const advValues = [...advisoryByCase.values()];
    const avgQuality = advValues.length > 0
      ? `${(advValues.reduce((s, a) => s + a.overall, 0) / advValues.length).toFixed(1)}/5 (${advValues.length} case${advValues.length === 1 ? "" : "s"})`
      : "—";
    lines.push(
      `| ${manifest.host} | \`${manifest.model}\`${judgeSuffix} | ${mode} | ${manifest.effort} | ${manifest.trials} | ${passed}/${total} (${pct}%) | ${avgQuality} |`,
    );
  }

  // Side-by-side Baseline vs. With-Skill Lift section when --baseline-manifest is given.
  if (baselineRun && runs.length > 0) {
    const primaryRun = runs[0]!;
    const matchedCases = primaryRun.manifest.cases.filter((c) =>
      baselineRun.manifest.cases.some((b) => b.caseId === c.caseId),
    );
    if (matchedCases.length > 0) {
      const hasAdv = matchedCases.some(
        (c) => baselineRun.advisoryByCase.has(c.caseId) || primaryRun.advisoryByCase.has(c.caseId),
      );
      lines.push(
        "",
        "## Baseline vs. With-Skill Lift",
        "",
        hasAdv
          ? "| Case | Skill | Baseline | Baseline Quality | With Plugin | With-Plugin Quality | Lift |"
          : "| Case | Skill | Baseline | With Plugin | Lift |",
        hasAdv
          ? "| --- | --- | --- | --- | --- | --- | --- |"
          : "| --- | --- | --- | --- | --- |",
      );
      for (const c of matchedCases) {
        const bCase = baselineRun.manifest.cases.find((item) => item.caseId === c.caseId)!;
        const bRow = baselineRun.rowsByCase.get(c.caseId);
        const wRow = primaryRun.rowsByCase.get(c.caseId);
        const bRate = formatPassRate(bRow, baselineRun.manifest.trials, bCase.exitCode);
        const wRate = formatPassRate(wRow, primaryRun.manifest.trials, c.exitCode);
        const bAdv = baselineRun.advisoryByCase.get(c.caseId);
        const wAdv = primaryRun.advisoryByCase.get(c.caseId);
        const lift =
          formatDeltaPp(passRateNumber(bRow, bCase.exitCode), passRateNumber(wRow, c.exitCode)) +
          formatScoreDelta(bAdv, wAdv);
        if (hasAdv) {
          lines.push(
            `| \`${c.caseId}\` | \`${c.skill}\` | ${bRate} | ${formatAdvisory(bAdv)} | ${wRate} | ${formatAdvisory(wAdv)} | ${lift} |`,
          );
        } else {
          lines.push(`| \`${c.caseId}\` | \`${c.skill}\` | ${bRate} | ${wRate} | ${lift} |`);
        }
      }
    }
  }

  // Layer breakdown across all unique cases present in the provided manifests.
  const seenCaseIds = new Set<string>();
  const allCases: ManifestCase[] = [];
  for (const run of runs) {
    for (const c of run.manifest.cases) {
      if (!seenCaseIds.has(c.caseId)) {
        seenCaseIds.add(c.caseId);
        allCases.push(c);
      }
    }
  }

  for (const layer of ["routing", "guardrails", "workspace", "coding"]) {
    const layerCases = allCases.filter((c) => c.layer === layer);
    if (layerCases.length === 0) continue;
    const relevantRuns = runs.filter((r) =>
      r.manifest.cases.some((c) => c.layer === layer),
    );
    const layerHasAdvisory = relevantRuns.some((r) =>
      layerCases.some((c) => r.advisoryByCase.has(c.caseId)),
    );
    const title = layer.charAt(0).toUpperCase() + layer.slice(1);
    const headers: string[] = [];
    for (const r of relevantRuns) {
      const tag = r.manifest.baseline ? " baseline" : "";
      headers.push(`${r.manifest.host} (\`${r.manifest.model}\`${tag})`);
      if (layerHasAdvisory) headers.push("Blind Code Quality (1–5)");
    }
    lines.push(
      "",
      `## ${title}`,
      "",
      `| Case | Skill | ${headers.join(" | ")} |`,
      `| --- | --- | ${headers.map(() => "---").join(" | ")} |`,
    );
    for (const c of layerCases) {
      const cells: string[] = [];
      for (const { manifest, rowsByCase, advisoryByCase } of relevantRuns) {
        const mc = manifest.cases.find((item) => item.caseId === c.caseId);
        if (!mc) {
          cells.push("—");
          if (layerHasAdvisory) cells.push("—");
          continue;
        }
        const row = rowsByCase.get(c.caseId);
        const ok = isPassed(row, mc.exitCode);
        const icon = ok ? "PASS" : "FAIL";
        const rate = formatPassRate(row, manifest.trials, mc.exitCode);
        cells.push(`${icon} (${rate})`);
        if (layerHasAdvisory) {
          cells.push(formatAdvisory(advisoryByCase.get(c.caseId)));
        }
      }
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
