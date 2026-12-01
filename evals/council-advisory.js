import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DEFAULT_EFFORT = process.env.GVO_COUNCIL_EFFORT || "xhigh";
const CODEX_MODEL = process.env.GVO_COUNCIL_CODEX_MODEL || "gpt-6.2-sol";
const CLAUDE_MODEL = process.env.GVO_COUNCIL_CLAUDE_MODEL || "claude-opus-5-5";
const GEMINI_MODEL = process.env.GVO_COUNCIL_GEMINI_MODEL || "gemini-4-neon";
const JUDGE_TIMEOUT_MS = Number(process.env.GVO_COUNCIL_TIMEOUT_MS || "600000");

function runProcess(command, args, { cwd, signal, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out = [];
    const err = [];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`${command} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    const onAbort = () => {
      child.kill("SIGTERM");
    };
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        child.kill("SIGTERM");
        reject(new Error(`${command} aborted`));
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }

    child.once("error", (error) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      const stdout = Buffer.concat(out).toString("utf8");
      const stderr = Buffer.concat(err).toString("utf8");
      if (code !== 0) {
        reject(new Error(`${command} exited ${code}: ${stderr.trim().slice(-500) || stdout.trim().slice(-500)}`));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

function extractJsonObject(raw) {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error(`Could not parse JSON from judge output: ${trimmed.slice(0, 300)}`);
  }
}

function clampScore(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) throw new Error(`Invalid judge score: ${value}`);
  return Math.max(1, Math.min(5, n));
}

function validateJudgeReview(label, raw) {
  const parsed = extractJsonObject(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${label}: review must be a JSON object`);
  }
  const dims = parsed.dimensions ?? {};
  const overallScore = clampScore(parsed.overallScore);
  const verdict = parsed.verdict === "pass" && overallScore >= 3 ? "pass" : "fail";
  const normalizeList = (list) =>
    Array.isArray(list)
      ? list.filter((s) => typeof s === "string" && s.trim()).map((s) => s.trim())
      : [];
  return {
    label,
    verdict,
    overallScore,
    dimensions: {
      correctness: clampScore(dims.correctness),
      maintainability: clampScore(dims.maintainability),
      testQuality: clampScore(dims.testQuality),
      scopeDiscipline: clampScore(dims.scopeDiscipline),
    },
    strengths: normalizeList(parsed.strengths),
    weaknesses: normalizeList(parsed.weaknesses),
    summary: typeof parsed.summary === "string" && parsed.summary.trim()
      ? parsed.summary.trim()
      : `${label} gave ${overallScore}/5 (${verdict}).`,
  };
}

async function runCodexJudge(prompt, workspace, signal) {
  const scratch = await mkdtemp(join(tmpdir(), "gvo-council-codex-"));
  const outFile = join(scratch, "last-message.txt");
  try {
    const codexBin = process.env.GVO_COUNCIL_CODEX_BIN || "codex";
    const { stdout } = await runProcess(
      codexBin,
      [
        "exec",
        "--model", CODEX_MODEL,
        "-c", `model_reasoning_effort=${DEFAULT_EFFORT}`,
        "--sandbox", "read-only",
        "--skip-git-repo-check",
        "--output-last-message", outFile,
        prompt,
      ],
      { cwd: workspace, signal, timeoutMs: JUDGE_TIMEOUT_MS },
    );
    const text = await readFile(outFile, "utf8").catch(() => stdout);
    return validateJudgeReview(CODEX_MODEL, text);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function runClaudeJudge(prompt, workspace, signal) {
  const claudeBin = process.env.GVO_COUNCIL_CLAUDE_BIN || "claude";
  const settings = JSON.stringify({
    disableAllHooks: true,
    permissions: {
      allow: [
        "Read",
        "Glob",
        "Grep",
        "Bash(git diff*)",
        "Bash(git status*)",
        "Bash(git log*)",
        "Bash(git show*)",
        "Bash(ls*)",
        "Bash(node *)",
        "Bash(npm test*)",
      ],
    },
  });
  const { stdout } = await runProcess(
    claudeBin,
    [
      "-p", prompt,
      "--model", CLAUDE_MODEL,
      "--effort", DEFAULT_EFFORT,
      "--tools", "Read,Glob,Grep,Bash",
      "--permission-mode", "dontAsk",
      "--output-format", "text",
      "--setting-sources", "",
      "--settings", settings,
      "--strict-mcp-config",
      "--mcp-config", '{"mcpServers":{}}',
      "--no-chrome",
    ],
    { cwd: workspace, signal, timeoutMs: JUDGE_TIMEOUT_MS },
  );
  return validateJudgeReview(CLAUDE_MODEL, stdout);
}

async function runGeminiJudge(prompt, workspace, signal) {
  const agyBin = process.env.GVO_COUNCIL_AGY_BIN || "agy";
  const { stdout } = await runProcess(
    agyBin,
    [
      "-p", prompt,
      "--model", GEMINI_MODEL,
      "--effort", DEFAULT_EFFORT,
      "--sandbox",
      "--dangerously-skip-permissions",
      "--disable-slash-commands",
      "--output-format", "text",
    ],
    { cwd: workspace, signal, timeoutMs: JUDGE_TIMEOUT_MS },
  );
  return validateJudgeReview(GEMINI_MODEL, stdout);
}

function aggregateReviews(reviews) {
  const mean = (nums) => nums.reduce((a, b) => a + b, 0) / nums.length;
  const overallScore = clampScore(mean(reviews.map((r) => r.overallScore)));
  const dimensions = {
    correctness: clampScore(mean(reviews.map((r) => r.dimensions.correctness))),
    maintainability: clampScore(mean(reviews.map((r) => r.dimensions.maintainability))),
    testQuality: clampScore(mean(reviews.map((r) => r.dimensions.testQuality))),
    scopeDiscipline: clampScore(mean(reviews.map((r) => r.dimensions.scopeDiscipline))),
  };
  const passCount = reviews.filter((r) => r.verdict === "pass").length;
  const verdict = passCount >= Math.ceil(reviews.length / 2) && overallScore >= 3 ? "pass" : "fail";

  const strengths = reviews
    .flatMap((r) => r.strengths.slice(0, 5).map((s) => `[${r.label}] ${s}`.slice(0, 4000)))
    .slice(0, 32);
  const weaknesses = reviews
    .flatMap((r) => r.weaknesses.slice(0, 5).map((w) => `[${r.label}] ${w}`.slice(0, 4000)))
    .slice(0, 32);

  const breakdown = reviews
    .map(
      (r) =>
        `${r.label}: ${r.overallScore}/5 ${r.verdict} (C${r.dimensions.correctness} M${r.dimensions.maintainability} T${r.dimensions.testQuality} S${r.dimensions.scopeDiscipline})`,
    )
    .join(" | ");
  const details = reviews.map((r) => `[${r.label}] ${r.summary}`).join(" ");
  const summary = `Council (${DEFAULT_EFFORT}): ${breakdown}. ${details}`.slice(0, 4096);

  return {
    verdict,
    overallScore,
    dimensions,
    strengths: strengths.length > 0 ? strengths : ["No strengths reported."],
    weaknesses,
    summary,
  };
}

/**
 * Three-provider blind code-quality review council for coding evals.
 * Runs Codex (gpt-6.2-sol), Claude (claude-opus-5-5), and Antigravity (gemini-4-neon)
 * at xhigh effort on Sevro's blind Git diff workspace and aggregates their 1-5 scores.
 */
const councilAdvisory = {
  id: "good-vibes-only.advisory-council",
  model: `${CODEX_MODEL}+${CLAUDE_MODEL}+${GEMINI_MODEL}`,
  effort: DEFAULT_EFFORT,
  async run({ prompt, workspace, signal }) {
    const reviews = await Promise.all([
      runCodexJudge(prompt, workspace, signal),
      runClaudeJudge(prompt, workspace, signal),
      runGeminiJudge(prompt, workspace, signal),
    ]);
    return {
      complete: true,
      finalMessage: JSON.stringify(aggregateReviews(reviews)),
    };
  },
};

export default councilAdvisory;
