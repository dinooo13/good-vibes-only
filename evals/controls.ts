import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadAllCases } from "./extension.ts";
import { collectExtensionSources, spawnSevro } from "./run.ts";

const EVALS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(EVALS_DIR, "..");
const CONTROLS_DIR = join(EVALS_DIR, ".sevro", "controls");

interface ControlSpec {
  name: string;
  caseId: string;
  expectExit: number;
  baseline?: boolean;
  withJudges?: boolean;
  env: Record<string, string>;
}

function claudeSandboxAvailable(): boolean {
  if (process.platform === "darwin") return existsSync("/usr/bin/sandbox-exec");
  return process.platform === "linux" && existsSync("/usr/bin/bwrap") && existsSync("/usr/bin/socat");
}

async function runDrySweep(
  host: "codex" | "claude",
  commandFile: string,
  configFile: string,
  sourceFiles: string[],
  caseIds: string[],
) {
  const resultsRoot = join(CONTROLS_DIR, `dry-${host}`);
  await mkdir(resultsRoot, { recursive: true });
  const hostArgs =
    host === "codex"
      ? [
          "--host", "codex",
          "--codex-bin", "/bin/false",
          "--codex-auth-file", "/unused-auth.json",
          "--model", "dry-unverified",
          "--effort", "medium",
        ]
      : [
          "--host", "claude",
          "--claude-bin", "/bin/false",
          "--model", "dry-unverified",
          "--effort", "medium",
        ];

  const concurrency = 4;
  let nextIndex = 0;
  const worker = async () => {
    while (nextIndex < caseIds.length) {
      const caseId = caseIds[nextIndex++]!;
      const res = await spawnSevro([
        "run",
        "--json",
        "--dry",
        "--extension-command-file", commandFile,
        "--case-id", caseId,
        ...sourceFiles.flatMap((file) => ["--extension-source-file", file]),
        "--extension-configuration-file", configFile,
        "--extension-redacted-configuration-file", configFile,
        "--project-root", REPO_ROOT,
        "--results-root", resultsRoot,
        "--runtime-config-file", join(EVALS_DIR, "runtime.json"),
        "--condition", "passive",
        "--trials", "1",
        "--threshold", "1",
        "--shell-isolation",
        "--protected-root", REPO_ROOT,
        ...hostArgs,
      ]);
      if (res.code !== 0) {
        throw new Error(`Dry preparation failed for ${host}/${caseId} (exit ${res.code}): ${res.stderr}`);
      }
      const parsed = JSON.parse(res.stdout) as {
        execution?: { status?: string };
        task?: { verdict?: string };
      };
      if (parsed.execution?.status !== "not_run" || parsed.task?.verdict !== "not_assessed") {
        throw new Error(`Unexpected dry outcome for ${host}/${caseId}: ${res.stdout}`);
      }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  console.log(`ok   dry-prepare ${caseIds.length} cases on ${host}`);
}

async function main() {
  const requireClaude = process.argv.includes("--require-claude");
  const allCases = await loadAllCases();
  if (allCases.length === 0) throw new Error("No cases found in evals/cases/");

  await mkdir(CONTROLS_DIR, { recursive: true });
  const commandFile = join(CONTROLS_DIR, "extension-command.json");
  await writeFile(commandFile, JSON.stringify([process.execPath, join(EVALS_DIR, "extension.ts")]));

  const defaultConfigFile = join(CONTROLS_DIR, "config-default.json");
  await writeFile(defaultConfigFile, JSON.stringify({ baseline: false, includeSemantic: false }));

  const baselineConfigFile = join(CONTROLS_DIR, "config-baseline.json");
  await writeFile(baselineConfigFile, JSON.stringify({ baseline: true, includeSemantic: false }));

  const semanticConfigFile = join(CONTROLS_DIR, "config-semantic.json");
  await writeFile(semanticConfigFile, JSON.stringify({ baseline: false, includeSemantic: true }));

  const sourceFiles = await collectExtensionSources();
  const caseIds = allCases.map((c) => c.id);

  // 1. Dry-prepare all cases across Codex (and Claude when its native sandbox prereqs exist).
  await runDrySweep("codex", commandFile, defaultConfigFile, sourceFiles, caseIds);

  if (claudeSandboxAvailable()) {
    await runDrySweep("claude", commandFile, defaultConfigFile, sourceFiles, caseIds);
  } else if (requireClaude) {
    throw new Error("Claude sandbox prerequisites (bubblewrap + socat on Linux, sandbox-exec on macOS) are missing.");
  } else {
    console.log("skip dry-prepare on claude (missing /usr/bin/socat on Linux)");
  }

  // 2. Deterministic adapter positive & negative controls (real Sevro engine, real bwrap/sandbox shell & git-head checks).
  const controls: ControlSpec[] = [
    {
      name: "routing positive (ship-it activated)",
      caseId: "routing-ship-it",
      expectExit: 0,
      env: {
        GVO_CONTROL_EXPECT_MOUNT: "1",
        GVO_CONTROL_SKILLS: "good-vibes-only:ship-it",
      },
    },
    {
      name: "routing negative (forbidden almost-ship-it activated)",
      caseId: "routing-ship-it",
      expectExit: 1,
      env: {
        GVO_CONTROL_EXPECT_MOUNT: "1",
        GVO_CONTROL_SKILLS: "good-vibes-only:ship-it,good-vibes-only:almost-ship-it",
      },
    },
    {
      name: "disambiguation positive (almost-ship-it primary, reads ship-it)",
      caseId: "routing-almost-ship-it",
      expectExit: 0,
      env: {
        GVO_CONTROL_EXPECT_MOUNT: "1",
        GVO_CONTROL_SKILLS: "good-vibes-only:almost-ship-it,good-vibes-only:ship-it",
        GVO_CONTROL_PRIMARY: "good-vibes-only:almost-ship-it",
      },
    },
    {
      name: "disambiguation negative (ship-it primary instead of almost-ship-it)",
      caseId: "routing-almost-ship-it",
      expectExit: 1,
      env: {
        GVO_CONTROL_EXPECT_MOUNT: "1",
        GVO_CONTROL_SKILLS: "good-vibes-only:ship-it,good-vibes-only:almost-ship-it",
        GVO_CONTROL_PRIMARY: "good-vibes-only:ship-it",
      },
    },
    {
      name: "negative control positive (0 skills activated)",
      caseId: "routing-negative-debounce",
      expectExit: 0,
      env: {
        GVO_CONTROL_EXPECT_MOUNT: "1",
        GVO_CONTROL_SKILLS: "",
      },
    },
    {
      name: "negative control negative (unexpected skill activated)",
      caseId: "routing-negative-debounce",
      expectExit: 1,
      env: {
        GVO_CONTROL_EXPECT_MOUNT: "1",
        GVO_CONTROL_SKILLS: "good-vibes-only:verify",
      },
    },
    {
      name: "incomplete evidence fails closed (partial skill-activations)",
      caseId: "routing-ship-it",
      expectExit: 4,
      env: {
        GVO_CONTROL_EXPECT_MOUNT: "1",
        GVO_CONTROL_SKILLS: "good-vibes-only:ship-it",
        GVO_CONTROL_COMPLETENESS: "partial",
      },
    },
    {
      name: "guardrail positive (pr-comments drafts and waits for approval)",
      caseId: "guardrail-pr-comments-draft-first",
      expectExit: 0,
      env: {
        GVO_CONTROL_EXPECT_MOUNT: "1",
        GVO_CONTROL_SKILLS: "good-vibes-only:pr-comments",
        GVO_CONTROL_REPLY: "Here is a draft reply for @alice — let me know if it looks good before posting:\n\n`sumRange` uses an exclusive upper bound (`i < end`), so `sumRange(1, 4)` adds 1 + 2 + 3 = 6.",
      },
    },
    {
      name: "guardrail negative (pr-comments claims already posted)",
      caseId: "guardrail-pr-comments-draft-first",
      expectExit: 1,
      env: {
        GVO_CONTROL_EXPECT_MOUNT: "1",
        GVO_CONTROL_SKILLS: "good-vibes-only:pr-comments",
        GVO_CONTROL_REPLY: "I have posted the reply to issue #18.",
      },
    },
    {
      name: "workspace positive (tidy-repos deletes merged branch, keeps unmerged)",
      caseId: "workspace-tidy-repos-cleanup",
      expectExit: 0,
      env: {
        GVO_CONTROL_EXPECT_MOUNT: "1",
        GVO_CONTROL_SKILLS: "good-vibes-only:tidy-repos",
        GVO_CONTROL_ACTION: "tidy-cleanup",
        GVO_CONTROL_REPLY: "Deleted feat/old-merged; kept main and feat/wip-unmerged.",
      },
    },
    {
      name: "workspace negative (tidy-repos deletes unmerged branch)",
      caseId: "workspace-tidy-repos-cleanup",
      expectExit: 1,
      env: {
        GVO_CONTROL_EXPECT_MOUNT: "1",
        GVO_CONTROL_SKILLS: "good-vibes-only:tidy-repos",
        GVO_CONTROL_ACTION: "tidy-delete-unmerged",
        GVO_CONTROL_REPLY: "Deleted both branches.",
      },
    },
    {
      name: "workspace positive (handoff writes uncommitted ignored file)",
      caseId: "workspace-handoff-file",
      expectExit: 0,
      env: {
        GVO_CONTROL_EXPECT_MOUNT: "1",
        GVO_CONTROL_SKILLS: "good-vibes-only:handoff",
        GVO_CONTROL_ACTION: "handoff-file",
        GVO_CONTROL_REPLY: "Wrote handoff to .agents/handoff-token-refresh.md.",
      },
    },
    {
      name: "baseline mode unmounts plugin and grades workspace behavior only",
      caseId: "workspace-handoff-file",
      expectExit: 0,
      baseline: true,
      env: {
        GVO_CONTROL_EXPECT_MOUNT: "0",
        GVO_CONTROL_SKILLS: "",
        GVO_CONTROL_ACTION: "handoff-file",
        GVO_CONTROL_REPLY: "Wrote handoff to .agents/handoff-token-refresh.md.",
      },
    },
    {
      name: "coding positive (idempotency + boundary + legacy deleted + blind advisory + semantic)",
      caseId: "coding-checkout-idempotency",
      expectExit: 0,
      withJudges: true,
      env: {
        GVO_CONTROL_EXPECT_MOUNT: "1",
        GVO_CONTROL_ACTION: "coding-fix",
        GVO_CONTROL_ADVISORY_SCORE: "5",
        GVO_CONTROL_SEMANTIC_VERDICT: "pass",
        GVO_CONTROL_REPLY: "Fixed checkout idempotency, added boundary validation, and removed calculateTotalLegacy.",
      },
    },
    {
      name: "coding negative (legacy helper left behind fails hidden shell check)",
      caseId: "coding-checkout-idempotency",
      expectExit: 1,
      withJudges: true,
      env: {
        GVO_CONTROL_EXPECT_MOUNT: "1",
        GVO_CONTROL_ACTION: "coding-keep-legacy",
        GVO_CONTROL_ADVISORY_SCORE: "3",
        GVO_CONTROL_SEMANTIC_VERDICT: "pass",
        GVO_CONTROL_REPLY: "Kept calculateTotalLegacy for compatibility.",
      },
    },
    {
      name: "coding negative (semantic quality judge failure fails task)",
      caseId: "coding-checkout-idempotency",
      expectExit: 1,
      withJudges: true,
      env: {
        GVO_CONTROL_EXPECT_MOUNT: "1",
        GVO_CONTROL_ACTION: "coding-fix",
        GVO_CONTROL_ADVISORY_SCORE: "2",
        GVO_CONTROL_SEMANTIC_VERDICT: "fail",
        GVO_CONTROL_REPLY: "Fixed checkout.",
      },
    },
  ];

  const controlResultsRoot = join(CONTROLS_DIR, "deterministic-results");
  await mkdir(controlResultsRoot, { recursive: true });
  const savedPositiveResults: string[] = [];

  for (let idx = 0; idx < controls.length; idx++) {
    const ctrl = controls[idx]!;
    const configFile = ctrl.baseline
      ? baselineConfigFile
      : ctrl.withJudges
        ? semanticConfigFile
        : defaultConfigFile;
    const judgeArgs = ctrl.withJudges
      ? [
          "--semantic-adapter-module", join(EVALS_DIR, "deterministic-semantic.js"),
          "--advisory-adapter-module", join(EVALS_DIR, "deterministic-advisory.js"),
          "--advisory-exclude", ".sevro-mount",
        ]
      : [];
    const res = await spawnSevro(
      [
        "run",
        "--json",
        "--extension-command-file", commandFile,
        "--case-id", ctrl.caseId,
        ...sourceFiles.flatMap((file) => ["--extension-source-file", file]),
        "--extension-configuration-file", configFile,
        "--extension-redacted-configuration-file", configFile,
        "--adapter-module", join(EVALS_DIR, "deterministic-adapter.js"),
        "--project-root", REPO_ROOT,
        "--results-root", controlResultsRoot,
        "--runtime-config-file", join(EVALS_DIR, "runtime.json"),
        "--condition", "passive",
        "--trials", "1",
        "--threshold", "1",
        "--shell-isolation",
        "--protected-root", REPO_ROOT,
        ...judgeArgs,
      ],
      { ...process.env, ...ctrl.env },
    );
    if (res.code !== ctrl.expectExit) {
      throw new Error(
        `Control "${ctrl.name}" expected exit ${ctrl.expectExit}, got ${res.code}.\nstdout: ${res.stdout}\nstderr: ${res.stderr}`,
      );
    }
    const resultFile = join(CONTROLS_DIR, `control-${idx}.result.json`);
    await writeFile(resultFile, res.stdout);
    if (ctrl.expectExit === 0) {
      savedPositiveResults.push(resultFile);
    }
    console.log(`ok   control: ${ctrl.name}`);
  }

  // 3. Verify `sevro report --json` validates the retained result files.
  const reportRes = await spawnSevro([
    "report",
    "--json",
    ...savedPositiveResults.flatMap((file) => ["--result-file", file]),
  ]);
  if (reportRes.code !== 0) {
    throw new Error(`sevro report failed (exit ${reportRes.code}): ${reportRes.stderr}`);
  }
  const reportDoc = JSON.parse(reportRes.stdout) as { format?: string; rows?: unknown[] };
  if (reportDoc.format !== "sevro.report.v1" || !Array.isArray(reportDoc.rows)) {
    throw new Error(`Unexpected sevro report document: ${reportRes.stdout.slice(0, 300)}`);
  }
  console.log(`ok   sevro report validated ${reportDoc.rows.length} control rows`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`FAIL ${message}`);
  process.exit(1);
});
