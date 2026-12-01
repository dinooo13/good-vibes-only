import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, link, lstat, mkdir, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadAllCases } from "./extension.ts";

const EVALS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(EVALS_DIR, "..");
const SEVRO_CLI = join(EVALS_DIR, "node_modules", "@bjoernrochel", "sevro", "dist", "src", "cli.js");
const SEVRO_DIR = join(EVALS_DIR, ".sevro");

interface RunOptions {
  host: "codex" | "claude" | undefined;
  adapterModule: string | undefined;
  model: string | undefined;
  effort: string;
  layer: string;
  skill: string | undefined;
  caseIds: string[];
  trials: number;
  jobs: number;
  threshold: number;
  dry: boolean;
  baseline: boolean;
  resume: boolean;
  list: boolean;
  codexBin: string | undefined;
  codexAuthFile: string | undefined;
  claudeBin: string | undefined;
  claudeCredentialFile: string | undefined;
  semanticHost: string | undefined;
  semanticModel: string | undefined;
  semanticEffort: string;
  semanticAdapterModule: string | undefined;
  advisoryHost: string | undefined;
  advisoryModel: string | undefined;
  advisoryEffort: string | undefined;
  advisoryAdapterModule: string | undefined;
  advisoryCouncil: boolean;
  runTag: string | undefined;
  timeoutMs: number | undefined;
}

function printHelp() {
  console.log(`Usage: node evals/run.ts [options]

Run the good-vibes-only Sevro evaluation suite across Codex or Claude Code.

Options:
  --host <codex|claude>          Native host to evaluate (default: codex for --dry)
  --model <id>                   Model identifier (required for live runs; default dry-unverified for --dry)
  --effort <level>               Reasoning effort (default: medium)
  --layer <routing|guardrails|workspace|coding|all>  Filter cases by layer (default: all)
  --skill <name>                 Filter cases by target skill name
  --case-id <id>                 Run a specific case ID (repeatable)
  --trials <n>                   Trials per case (default: 1)
  --jobs <n>                     Parallel trials per case (default: 1)
  --threshold <0..1>             Pass-rate threshold (default: 1)
  --dry                          Validate mounts, schemas, and preparation without calling a model
  --baseline                     Disable plugin mount to measure without-skill baseline behavior
  --resume                       Reuse already-assessed case results in --run-tag and run only missing/errored cases
  --codex-bin <path>             Path to codex binary (default: resolved from PATH)
  --codex-auth-file <path>       Path to Codex auth.json (default: \${CODEX_HOME:-~/.codex}/auth.json)
  --claude-bin <path>            Path to claude binary (default: resolved from PATH)
  --claude-credential-file <p>   Optional Claude credential file override
  --semantic-host <codex>        Enable sevro.semantic checks using a separate judge host
  --semantic-model <id>          Model for sevro.semantic judge
  --semantic-effort <level>      Effort for sevro.semantic judge (default: medium)
  --advisory-host <codex>        Enable blind Git-diff code-quality review (1-5 scores) via separate judge
  --advisory-model <id>          Model for blind advisory code-quality judge
  --advisory-effort <level>      Effort for blind advisory judge (default: medium; xhigh for --advisory-council)
  --advisory-council             Use 3-judge blind review council (gpt-6.2-sol + claude-opus-5-5 + gemini-4-neon at xhigh)
  --codex-timeout-ms <ms>        Codex per-trial timeout in ms
  --run-tag <name>               Output folder tag under evals/.sevro/runs/
  --list                         List all discovered cases and exit
  -h, --help                     Show this help`);
}

function parseArgs(argv: string[]): RunOptions {
  const opts: RunOptions = {
    host: undefined,
    adapterModule: undefined,
    model: undefined,
    effort: "medium",
    layer: "all",
    skill: undefined,
    caseIds: [],
    trials: 1,
    jobs: 1,
    threshold: 1,
    dry: false,
    baseline: false,
    resume: false,
    list: false,
    codexBin: undefined,
    codexAuthFile: undefined,
    claudeBin: undefined,
    claudeCredentialFile: undefined,
    semanticHost: undefined,
    semanticModel: undefined,
    semanticEffort: "medium",
    semanticAdapterModule: undefined,
    advisoryHost: undefined,
    advisoryModel: undefined,
    advisoryEffort: undefined,
    advisoryAdapterModule: undefined,
    advisoryCouncil: false,
    runTag: undefined,
    timeoutMs: undefined,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`Missing value for ${arg}`);
      return value;
    };
    switch (arg) {
      case "-h":
      case "--help":
        printHelp();
        process.exit(0);
      case "--host": {
        const h = next();
        if (h !== "codex" && h !== "claude") throw new Error(`Unsupported --host: ${h}`);
        opts.host = h;
        break;
      }
      case "--adapter-module":
        opts.adapterModule = resolve(next());
        break;
      case "--model":
        opts.model = next();
        break;
      case "--effort":
        opts.effort = next();
        break;
      case "--layer":
        opts.layer = next();
        break;
      case "--skill":
        opts.skill = next();
        break;
      case "--case-id":
        opts.caseIds.push(next());
        break;
      case "--trials":
        opts.trials = Number(next());
        break;
      case "--jobs":
        opts.jobs = Number(next());
        break;
      case "--threshold":
        opts.threshold = Number(next());
        break;
      case "--dry":
        opts.dry = true;
        break;
      case "--baseline":
        opts.baseline = true;
        break;
      case "--resume":
        opts.resume = true;
        break;
      case "--list":
        opts.list = true;
        break;
      case "--codex-bin":
        opts.codexBin = resolve(next());
        break;
      case "--codex-auth-file":
        opts.codexAuthFile = resolve(next());
        break;
      case "--claude-bin":
        opts.claudeBin = resolve(next());
        break;
      case "--claude-credential-file":
        opts.claudeCredentialFile = resolve(next());
        break;
      case "--semantic-host":
        opts.semanticHost = next();
        break;
      case "--semantic-model":
        opts.semanticModel = next();
        break;
      case "--semantic-effort":
        opts.semanticEffort = next();
        break;
      case "--semantic-adapter-module":
        opts.semanticAdapterModule = resolve(next());
        break;
      case "--advisory-host":
        opts.advisoryHost = next();
        break;
      case "--advisory-model":
        opts.advisoryModel = next();
        break;
      case "--advisory-effort":
        opts.advisoryEffort = next();
        break;
      case "--advisory-adapter-module":
        opts.advisoryAdapterModule = resolve(next());
        break;
      case "--advisory-council":
        opts.advisoryCouncil = true;
        break;
      case "--codex-timeout-ms":
        opts.timeoutMs = Number(next());
        break;
      case "--run-tag":
        opts.runTag = next();
        break;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

async function stageCodexBinaryIfProtected(codexBin: string): Promise<string> {
  let realBin: string;
  try {
    realBin = await realpath(codexBin);
  } catch {
    return codexBin;
  }
  const codexHome = join(homedir(), ".codex");
  if (!realBin.startsWith(`${codexHome}/`) && !realBin.includes("/.codex/")) {
    return codexBin;
  }
  const srcDir = dirname(realBin);
  const hash = createHash("sha256").update(srcDir).digest("hex").slice(0, 12);
  const baseTmp = existsSync("/var/tmp") ? "/var/tmp" : tmpdir();
  const stageDir = join(baseTmp, `sevro-codex-bin-${process.getuid?.() ?? "user"}-${hash}`);
  await mkdir(stageDir, { recursive: true });
  const entries = await readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const src = join(srcDir, entry.name);
    const dst = join(stageDir, entry.name);
    if (existsSync(dst)) continue;
    try {
      await link(src, dst);
    } catch {
      await copyFile(src, dst);
    }
  }
  return join(stageDir, basename(realBin));
}

function whichBinary(name: string): string | undefined {
  try {
    return execFileSync("which", [name], { encoding: "utf8" }).trim() || undefined;
  } catch {
    return undefined;
  }
}

async function listFilesRecursive(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const out: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    const info = await lstat(full);
    if (info.isDirectory()) {
      out.push(...(await listFilesRecursive(full)));
    } else if (info.isFile()) {
      out.push(await realpath(full));
    }
  }
  return out;
}

export async function collectExtensionSources(): Promise<string[]> {
  const sources = new Set<string>([
    await realpath(join(EVALS_DIR, "extension.ts")),
    await realpath(join(REPO_ROOT, ".claude-plugin", "marketplace.json")),
    await realpath(join(REPO_ROOT, ".agents", "plugins", "marketplace.json")),
  ]);
  for (const dir of [
    join(EVALS_DIR, "cases"),
    join(EVALS_DIR, "fixtures"),
    join(REPO_ROOT, "plugins", "good-vibes-only"),
  ]) {
    for (const file of await listFilesRecursive(dir)) {
      sources.add(file);
    }
  }
  return [...sources].sort();
}

function sanitizePathForSevro(rawPath: string | undefined): string {
  const entries = (rawPath ?? "/usr/local/bin:/usr/bin:/bin").split(":").filter(Boolean);
  const blocked = /\/(?:\.t3|\.claude|\.codex|\.agents|\.aws|\.ssh|\.gnupg)(?:\/|$)/;
  const kept = entries.filter((entry) => !blocked.test(entry));
  const nodeDir = dirname(process.execPath);
  if (!blocked.test(nodeDir) && !kept.includes(nodeDir)) {
    kept.unshift(nodeDir);
  }
  return kept.join(":");
}

export async function spawnSevro(args: string[], env: NodeJS.ProcessEnv = process.env) {
  const childEnv: NodeJS.ProcessEnv = {
    ...env,
    PATH: sanitizePathForSevro(env.PATH),
  };
  return await new Promise<{ code: number; stdout: string; stderr: string }>((resolvePromise, reject) => {
    const child = spawn(process.execPath, [SEVRO_CLI, ...args], {
      cwd: REPO_ROOT,
      env: childEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => outChunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => errChunks.push(chunk));
    child.once("error", reject);
    child.once("close", (code) => {
      resolvePromise({
        code: code ?? 1,
        stdout: Buffer.concat(outChunks).toString("utf8"),
        stderr: Buffer.concat(errChunks).toString("utf8"),
      });
    });
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const allCases = await loadAllCases();

  if (opts.list) {
    for (const c of allCases) {
      console.log(`${c.id.padEnd(42)} ${c.layer.padEnd(11)} ${c.skill.padEnd(32)} ${c.description}`);
    }
    return;
  }

  let selected = allCases;
  if (opts.caseIds.length > 0) {
    selected = opts.caseIds.map((id) => {
      const found = allCases.find((c) => c.id === id);
      if (!found) throw new Error(`Unknown case ID: ${id}`);
      return found;
    });
  } else {
    if (opts.layer !== "all") {
      selected = selected.filter((c) => c.layer === opts.layer);
    }
    if (opts.skill) {
      selected = selected.filter((c) => c.skill === opts.skill);
    }
  }
  if (selected.length === 0) {
    throw new Error("No cases matched the given filters.");
  }

  const host = opts.adapterModule ? undefined : (opts.host ?? (opts.dry ? "codex" : undefined));
  if (!host && !opts.adapterModule) {
    throw new Error("Specify --host <codex|claude> (or --dry).");
  }
  const model = opts.model ?? (opts.dry ? "dry-unverified" : undefined);
  if (host && !model) {
    throw new Error(`Specify --model <id> for live --host ${host} runs.`);
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const tag = opts.runTag ?? `${host ?? "adapter"}-${opts.dry ? "dry" : "live"}-${timestamp}`;
  const runDir = join(SEVRO_DIR, "runs", tag);
  const resultsRoot = join(runDir, "sevro-results");
  await mkdir(runDir, { recursive: true });
  await mkdir(resultsRoot, { recursive: true });

  const commandFile = join(runDir, "extension-command.json");
  await writeFile(commandFile, JSON.stringify([process.execPath, join(EVALS_DIR, "extension.ts")]));

  const includeSemantic = Boolean(opts.semanticHost || opts.semanticAdapterModule);
  const includeAdvisory = Boolean(opts.advisoryHost || opts.advisoryAdapterModule || opts.advisoryCouncil);
  const advisoryEffort = opts.advisoryEffort ?? (opts.advisoryCouncil ? "xhigh" : "medium");
  const extConfig = { baseline: opts.baseline, includeSemantic };
  const extConfigFile = join(runDir, "extension-config.json");
  await writeFile(extConfigFile, JSON.stringify(extConfig));

  const sourceFiles = await collectExtensionSources();
  const pluginManifest = JSON.parse(
    await readFile(join(REPO_ROOT, "plugins", "good-vibes-only", "plugin.json"), "utf8"),
  ) as { version: string };

  let codexSharedAdded = false;
  const ensureCodexSharedArgs = async (target: string[]) => {
    if (codexSharedAdded) return;
    codexSharedAdded = true;
    const rawCodexBin = opts.codexBin ?? whichBinary("codex") ?? (opts.dry ? "/bin/false" : undefined);
    if (!rawCodexBin) throw new Error("codex binary not found on PATH; pass --codex-bin.");
    const codexBin = opts.dry ? rawCodexBin : await stageCodexBinaryIfProtected(rawCodexBin);
    const defaultAuth = join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "auth.json");
    const codexAuth = opts.codexAuthFile ?? (opts.dry ? "/unused-auth.json" : defaultAuth);
    if (!opts.dry && !existsSync(codexAuth)) {
      throw new Error(`Codex auth file not found at ${codexAuth}; pass --codex-auth-file.`);
    }
    target.push("--codex-bin", codexBin, "--codex-auth-file", codexAuth);
    if (opts.timeoutMs !== undefined) {
      target.push("--codex-timeout-ms", String(opts.timeoutMs));
    }
  };

  const hostArgs: string[] = [];
  if (opts.adapterModule) {
    hostArgs.push("--adapter-module", opts.adapterModule);
  } else if (host === "codex") {
    hostArgs.push("--host", "codex", "--model", model!, "--effort", opts.effort);
    await ensureCodexSharedArgs(hostArgs);
  } else if (host === "claude") {
    const claudeBin = opts.claudeBin ?? whichBinary("claude") ?? (opts.dry ? "/bin/false" : undefined);
    if (!claudeBin) throw new Error("claude binary not found on PATH; pass --claude-bin.");
    hostArgs.push(
      "--host", "claude",
      "--claude-bin", claudeBin,
      "--model", model!,
      "--effort", opts.effort,
    );
    if (opts.claudeCredentialFile) {
      hostArgs.push("--claude-credential-file", opts.claudeCredentialFile);
    }
  }

  const judgeArgs: string[] = [];
  if (opts.semanticAdapterModule) {
    judgeArgs.push("--semantic-adapter-module", opts.semanticAdapterModule);
  } else if (opts.semanticHost) {
    const semModel = opts.semanticModel ?? (opts.dry ? "dry-unverified" : undefined);
    if (!semModel) throw new Error("Specify --semantic-model when using --semantic-host.");
    judgeArgs.push(
      "--semantic-host", opts.semanticHost,
      "--semantic-model", semModel,
      "--semantic-effort", opts.semanticEffort,
    );
    if (opts.semanticHost === "codex") await ensureCodexSharedArgs(judgeArgs);
  }

  const childEnv: NodeJS.ProcessEnv = { ...process.env };
  if (opts.advisoryCouncil) {
    judgeArgs.push(
      "--advisory-adapter-module", join(EVALS_DIR, "council-advisory.js"),
      "--advisory-exclude", ".sevro-mount",
    );
    childEnv.GVO_COUNCIL_EFFORT = advisoryEffort;
    const codexBin = opts.codexBin ?? whichBinary("codex");
    const claudeBin = opts.claudeBin ?? whichBinary("claude");
    const agyBin = whichBinary("agy");
    if (codexBin) childEnv.GVO_COUNCIL_CODEX_BIN = codexBin;
    if (claudeBin) childEnv.GVO_COUNCIL_CLAUDE_BIN = claudeBin;
    if (agyBin) childEnv.GVO_COUNCIL_AGY_BIN = agyBin;
  } else if (opts.advisoryAdapterModule) {
    judgeArgs.push(
      "--advisory-adapter-module", opts.advisoryAdapterModule,
      "--advisory-exclude", ".sevro-mount",
    );
  } else if (opts.advisoryHost) {
    const advModel = opts.advisoryModel ?? (opts.dry ? "dry-unverified" : undefined);
    if (!advModel) throw new Error("Specify --advisory-model when using --advisory-host.");
    judgeArgs.push(
      "--advisory-host", opts.advisoryHost,
      "--advisory-model", advModel,
      "--advisory-effort", advisoryEffort,
      "--advisory-exclude", ".sevro-mount",
    );
    if (opts.advisoryHost === "codex") await ensureCodexSharedArgs(judgeArgs);
  }

  console.error(
    `Running ${selected.length} case(s) | host=${host ?? "adapter"} model=${model ?? "deterministic"} effort=${opts.effort} trials=${opts.trials} dry=${opts.dry} baseline=${opts.baseline} semantic=${includeSemantic} advisory=${includeAdvisory}`,
  );

  const resultFiles: Array<{ caseId: string; layer: string; skill: string; resultFile: string; exitCode: number }> = [];
  let failures = 0;

  for (const c of selected) {
    const resultFile = join(runDir, `${c.id}.result.json`);
    if (opts.resume && !opts.dry && existsSync(resultFile)) {
      try {
        const existing = JSON.parse(await readFile(resultFile, "utf8")) as {
          format?: string;
          exitCode?: number;
          execution?: { status?: string };
          grading?: { status?: string };
          task?: { verdict?: string };
        };
        const assessed =
          existing.format === "sevro.cli-result.v1" &&
          existing.execution?.status === "completed" &&
          existing.grading?.status === "completed" &&
          (existing.task?.verdict === "passed" || existing.task?.verdict === "failed");
        if (assessed) {
          const exitCode = typeof existing.exitCode === "number" ? existing.exitCode : (existing.task?.verdict === "passed" ? 0 : 1);
          if (exitCode !== 0) failures++;
          console.error(`[REUSED  ] ${c.id.padEnd(40)} verdict=${existing.task?.verdict ?? "unknown"}`);
          resultFiles.push({
            caseId: c.id,
            layer: c.layer,
            skill: c.skill,
            resultFile,
            exitCode,
          });
          continue;
        }
      } catch {
        // Invalid/partial file; re-run below.
      }
    }

    const started = Date.now();
    const caseArgs = [
      "run",
      "--json",
      "--extension-command-file", commandFile,
      "--case-id", c.id,
      ...sourceFiles.flatMap((file) => ["--extension-source-file", file]),
      "--extension-configuration-file", extConfigFile,
      "--extension-redacted-configuration-file", extConfigFile,
      "--project-root", REPO_ROOT,
      "--results-root", resultsRoot,
      "--runtime-config-file", join(EVALS_DIR, "runtime.json"),
      "--condition", "passive",
      "--trials", String(opts.trials),
      "--jobs", String(opts.jobs),
      "--threshold", String(opts.threshold),
      "--shell-isolation",
      "--protected-root", REPO_ROOT,
      ...hostArgs,
      ...judgeArgs,
      ...(opts.dry ? ["--dry"] : []),
    ];

    const res = await spawnSevro(caseArgs, childEnv);
    const elapsedSec = ((Date.now() - started) / 1000).toFixed(1);
    await writeFile(resultFile, res.stdout);

    let verdict = "error";
    try {
      const parsed = JSON.parse(res.stdout) as {
        task?: { verdict?: string };
        execution?: { status?: string };
        error?: { message?: string };
      };
      verdict = parsed.task?.verdict ?? (parsed.error ? `error:${parsed.error.message}` : "unknown");
    } catch {
      verdict = `invalid-json(exit=${res.code})`;
    }

    const ok = res.code === 0;
    if (!ok) failures++;
    const label = opts.dry ? (ok ? "DRY OK" : "DRY FAIL") : ok ? "PASS" : "FAIL";
    console.error(`[${label.padEnd(8)}] ${c.id.padEnd(40)} verdict=${verdict} (${elapsedSec}s)`);
    if (!ok && res.stderr.trim()) {
      const tail = res.stderr.trim().split("\n").slice(-4).join("\n");
      console.error(`  stderr: ${tail}`);
    }

    resultFiles.push({
      caseId: c.id,
      layer: c.layer,
      skill: c.skill,
      resultFile,
      exitCode: res.code,
    });
  }

  const manifest = {
    pluginVersion: pluginManifest.version,
    generatedAt: new Date().toISOString(),
    host: host ?? "deterministic",
    model: model ?? "deterministic-control",
    effort: opts.effort,
    condition: "passive",
    trials: opts.trials,
    threshold: opts.threshold,
    dry: opts.dry,
    baseline: opts.baseline,
    includeSemantic,
    semanticHost: opts.semanticHost ?? null,
    semanticModel: opts.semanticModel ?? null,
    includeAdvisory,
    advisoryHost: opts.advisoryCouncil ? "council" : (opts.advisoryHost ?? null),
    advisoryModel: opts.advisoryCouncil
      ? "gpt-6.2-sol+claude-opus-5-5+gemini-4-neon"
      : (opts.advisoryModel ?? null),
    advisoryEffort: includeAdvisory ? advisoryEffort : null,
    resultsRoot,
    cases: resultFiles,
  };
  const manifestPath = join(runDir, "manifest.json");
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  console.error(`\nRun manifest: ${manifestPath}`);
  console.error(`Passed: ${selected.length - failures}/${selected.length}`);
  process.exit(failures === 0 ? 0 : 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Error: ${message}`);
    process.exit(1);
  });
}
