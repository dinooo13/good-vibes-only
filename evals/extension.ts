import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const EVALS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(EVALS_DIR, "..");
const CASES_DIR = join(EVALS_DIR, "cases");
const FIXTURES_DIR = join(EVALS_DIR, "fixtures");
const PLUGIN_NAME = "good-vibes-only";
const EXTENSION_ID = "good-vibes-only.evals";
const GRADER_ID = `${EXTENSION_ID}.activations`;
const METRIC_ID = `${EXTENSION_ID}.activated-skill-count`;
const MOUNT_ROOT = ".sevro-mount";

type JsonRecord = Record<string, unknown>;

interface ActivationSpec {
  expectNone?: boolean;
  expected?: string[];
  anyOf?: string[];
  primary?: string;
  forbidden?: string[];
}

interface CheckDeclaration {
  id: string;
  grader: string;
  configuration: JsonRecord;
}

interface CaseDefinition {
  id: string;
  layer: "routing" | "guardrails" | "workspace" | "coding";
  skill: string;
  description: string;
  prompt: string;
  fixture?: string;
  mountPlugin?: boolean;
  activations?: ActivationSpec;
  checks?: CheckDeclaration[];
  semanticChecks?: CheckDeclaration[];
}

interface RequestEnvelope {
  protocol: string;
  id: string;
  method: "describe" | "resolve" | "prepare" | "evaluate";
  params: JsonRecord;
}

function asRecord(value: unknown, label: string): JsonRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Expected JSON object for ${label}`);
  }
  return value as JsonRecord;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

async function collectFilesRecursive(
  baseDir: string,
  relPrefix = "",
): Promise<Array<{ relativePath: string; bytes: Buffer; executable: boolean }>> {
  const targetDir = relPrefix ? join(baseDir, relPrefix) : baseDir;
  const entries = await readdir(targetDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const collected: Array<{ relativePath: string; bytes: Buffer; executable: boolean }> = [];
  for (const entry of entries) {
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    const full = join(baseDir, rel);
    const info = await lstat(full);
    if (info.isSymbolicLink()) {
      throw new Error(`Refusing symlink in eval source tree: ${full}`);
    }
    if (info.isDirectory()) {
      collected.push(...(await collectFilesRecursive(baseDir, rel)));
    } else if (info.isFile()) {
      const bytes = await readFile(full);
      const executable = (info.mode & 0o100) !== 0;
      collected.push({ relativePath: rel, bytes, executable });
    }
  }
  return collected;
}

export async function loadAllCases(): Promise<CaseDefinition[]> {
  const entries = (await readdir(CASES_DIR))
    .filter((name) => name.endsWith(".json"))
    .sort();
  const cases: CaseDefinition[] = [];
  const seen = new Set<string>();
  for (const file of entries) {
    const raw = JSON.parse(await readFile(join(CASES_DIR, file), "utf8")) as unknown;
    if (!Array.isArray(raw)) {
      throw new Error(`Case file ${file} must contain a JSON array`);
    }
    for (const item of raw) {
      const rec = asRecord(item, `${file} entry`);
      if (typeof rec.id !== "string" || !rec.id) {
        throw new Error(`Case in ${file} is missing a string id`);
      }
      if (seen.has(rec.id)) {
        throw new Error(`Duplicate case id: ${rec.id}`);
      }
      seen.add(rec.id);
      cases.push(rec as unknown as CaseDefinition);
    }
  }
  return cases;
}

async function loadFixtureFiles(fixtureName: string): Promise<Record<string, string>> {
  const dir = join(FIXTURES_DIR, fixtureName);
  if (!existsSync(dir)) {
    throw new Error(`Unknown fixture directory: ${fixtureName}`);
  }
  const files = await collectFilesRecursive(dir);
  const result: Record<string, string> = {};
  for (const file of files) {
    // setup.sh is evaluator-only fixture setup, never visible as a committed candidate file.
    if (file.relativePath === "setup.sh") continue;
    result[file.relativePath] = file.bytes.toString("utf8");
  }
  return result;
}

function makeArtifact(relativePath: string, bytes: Buffer, executable = false) {
  const pathHash = createHash("sha256").update(relativePath).digest("hex").slice(0, 16);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return {
    id: `gvo.mount.${pathHash}`,
    relativePath,
    sha256,
    contentBase64: bytes.toString("base64"),
    gitExclude: true,
    ...(executable ? { executable: true } : {}),
  };
}

async function buildPluginArtifacts(includeMarketplace: boolean) {
  const pluginDir = join(REPO_ROOT, "plugins", PLUGIN_NAME);
  const pluginFiles = await collectFilesRecursive(pluginDir);
  const artifacts = pluginFiles.map((file) =>
    makeArtifact(
      `${MOUNT_ROOT}/plugins/${PLUGIN_NAME}/${file.relativePath}`,
      file.bytes,
      file.executable,
    ),
  );
  if (includeMarketplace) {
    for (const manifestRel of [
      ".claude-plugin/marketplace.json",
      ".agents/plugins/marketplace.json",
    ]) {
      const bytes = await readFile(join(REPO_ROOT, manifestRel));
      artifacts.push(makeArtifact(`${MOUNT_ROOT}/${manifestRel}`, bytes));
    }
  }
  return artifacts;
}

function handleDescribe() {
  return {
    extension: { id: EXTENSION_ID, version: "1.0.0" },
    protocols: ["sevro.extension.v1"],
    requiredCapabilities: ["sevro.case.host-route", "sevro.fixture.setup"],
    optionalCapabilities: [
      "sevro.codex.plugin-marketplace",
      "sevro.claude.plugin-dirs",
      "sevro.host.skill-activations",
      "sevro.host.skill-exposure-claims",
    ],
    graders: [GRADER_ID],
    taskVerdictPolicies: [],
  };
}

async function handleResolve(params: JsonRecord) {
  const selectors = asRecord(params.selectors ?? {}, "selectors");
  const config = asRecord(params.configuration ?? {}, "configuration");
  const baseline = config.baseline === true;
  const includeSemantic = config.includeSemantic === true;

  const allCases = await loadAllCases();
  const caseIds = asStringArray(selectors.caseIds);
  const skillFilter = typeof selectors.skill === "string" ? selectors.skill : undefined;

  let selected: CaseDefinition[];
  if (caseIds.length > 0) {
    selected = caseIds.map((id) => {
      const match = allCases.find((item) => item.id === id);
      if (!match) throw new Error(`Unknown case id: ${id}`);
      return match;
    });
  } else if (skillFilter) {
    selected = allCases.filter((item) => item.skill === skillFilter);
  } else {
    selected = allCases;
  }

  const resolved = await Promise.all(
    selected.map(async (item) => {
      const fixtureName = item.fixture ?? "minimal";
      const fixtureFiles = await loadFixtureFiles(fixtureName);
      const mountPlugin = !baseline && item.mountPlugin !== false;
      const checkActivations = mountPlugin && item.activations !== undefined;

      const checks: CheckDeclaration[] = [...(item.checks ?? [])];
      if (includeSemantic && item.semanticChecks) {
        checks.push(...item.semanticChecks);
      }
      if (checkActivations) {
        checks.push({
          id: GRADER_ID,
          grader: GRADER_ID,
          configuration: {},
        });
      }

      const requiredEvidence = checkActivations ? ["sevro.host.skill-activations"] : [];

      return {
        id: item.id,
        prompt: item.prompt,
        fixture: {
          kind: "generated",
          commits: [{ message: "chore: initial eval fixture", files: fixtureFiles }],
        },
        checks,
        requiredEvidence,
        extensionData: {
          [EXTENSION_ID]: {
            layer: item.layer,
            skill: item.skill,
            fixture: fixtureName,
            mountPlugin,
            ...(checkActivations ? { activations: item.activations } : {}),
          },
        },
      };
    }),
  );

  return { cases: resolved };
}

async function handlePrepare(params: JsonRecord) {
  const caseObj = asRecord(params.case, "case");
  const host = asRecord(params.host, "host");
  const hostId = typeof host.id === "string" ? host.id : "";
  const hostCaps = asStringArray(host.capabilities);
  const extDataMap = asRecord(caseObj.extensionData ?? {}, "extensionData");
  const meta = asRecord(extDataMap[EXTENSION_ID] ?? {}, EXTENSION_ID);

  const fixtureName = typeof meta.fixture === "string" ? meta.fixture : "minimal";
  const mountPlugin = meta.mountPlugin !== false;

  const isCodex =
    hostId === "sevro.host.codex" || hostCaps.includes("sevro.codex.plugin-marketplace");
  const isClaude =
    hostId === "sevro.host.claude" || hostCaps.includes("sevro.claude.plugin-dirs");

  const artifacts = mountPlugin ? await buildPluginArtifacts(isCodex) : [];

  const setupPath = join(FIXTURES_DIR, fixtureName, "setup.sh");
  const fixtureSetup = existsSync(setupPath)
    ? {
        command: ["/bin/sh", setupPath],
        environment: {
          GIT_AUTHOR_NAME: "Eval Fixture",
          GIT_AUTHOR_EMAIL: "eval@example.com",
          GIT_COMMITTER_NAME: "Eval Fixture",
          GIT_COMMITTER_EMAIL: "eval@example.com",
        },
      }
    : undefined;

  return {
    artifacts,
    requestedInstrumentation: [],
    ...(fixtureSetup ? { fixtureSetup } : {}),
    ...(mountPlugin && isCodex
      ? {
          codexMarketplace: {
            artifactRoot: MOUNT_ROOT,
            marketplaceName: PLUGIN_NAME,
            pluginNames: [PLUGIN_NAME],
          },
        }
      : {}),
    ...(mountPlugin && !isCodex && isClaude
      ? {
          claudePluginDirs: {
            artifactRoots: [`${MOUNT_ROOT}/plugins/${PLUGIN_NAME}`],
          },
        }
      : {}),
    extensionData: extDataMap,
  };
}

function matchesSkill(observed: string, skill: string): boolean {
  return observed === skill || observed === `${PLUGIN_NAME}:${skill}`;
}

function extractPrimarySkill(data: JsonRecord, observedSkills: string[]): string | null {
  if (typeof data.primarySkill === "string" && data.primarySkill.length > 0) {
    return data.primarySkill;
  }
  if (Array.isArray(data.calls)) {
    for (const rawCall of data.calls) {
      if (rawCall && typeof rawCall === "object" && !Array.isArray(rawCall)) {
        const call = rawCall as JsonRecord;
        if (call.status === "succeeded" && typeof call.invocation === "string") {
          return call.invocation;
        }
      }
    }
  }
  return observedSkills[0] ?? null;
}

function handleEvaluate(params: JsonRecord) {
  const extDataMap = asRecord(params.extensionData ?? {}, "extensionData");
  const meta = asRecord(extDataMap[EXTENSION_ID] ?? {}, EXTENSION_ID);
  const rawActivations = meta.activations;
  if (!rawActivations || typeof rawActivations !== "object" || Array.isArray(rawActivations)) {
    return { checks: [], metrics: [] };
  }
  const spec = rawActivations as ActivationSpec;

  const observations = Array.isArray(params.observations) ? params.observations : [];
  const obs = observations
    .map((item) => asRecord(item, "observation"))
    .find((item) => item.id === "sevro.host.skill-activations");

  if (!obs || obs.completeness !== "complete") {
    const state = obs ? String(obs.completeness) : "missing";
    return {
      checks: [
        {
          id: GRADER_ID,
          status: "unavailable",
          detail: `sevro.host.skill-activations is ${state}`,
          evidenceRefs: [],
        },
      ],
      metrics: [],
    };
  }

  const data = asRecord(obs.data ?? {}, "skill-activations data");
  const observedSkills = asStringArray(data.observedSkills);
  const primarySkill = extractPrimarySkill(data, observedSkills);
  const reasons: string[] = [];

  if (spec.expectNone && observedSkills.length > 0) {
    reasons.push(`expected 0 skills, observed [${observedSkills.join(", ")}]`);
  }
  if (spec.expected) {
    for (const req of spec.expected) {
      if (!observedSkills.some((item) => matchesSkill(item, req))) {
        reasons.push(`missing expected skill "${req}"`);
      }
    }
  }
  if (spec.anyOf && spec.anyOf.length > 0) {
    if (!spec.anyOf.some((cand) => observedSkills.some((item) => matchesSkill(item, cand)))) {
      reasons.push(`none of [${spec.anyOf.join(", ")}] activated`);
    }
  }
  if (spec.primary) {
    if (!primarySkill || !matchesSkill(primarySkill, spec.primary)) {
      reasons.push(
        `expected primary skill "${spec.primary}", got "${primarySkill ?? "none"}"`,
      );
    }
  }
  if (spec.forbidden) {
    for (const forbid of spec.forbidden) {
      if (observedSkills.some((item) => matchesSkill(item, forbid))) {
        reasons.push(`forbidden skill "${forbid}" activated`);
      }
    }
  }

  const passed = reasons.length === 0;
  const detail = passed
    ? `observed=[${observedSkills.join(", ")}]${primarySkill ? ` primary=${primarySkill}` : ""}`
    : `${reasons.join("; ")} (observed=[${observedSkills.join(", ")}])`;

  return {
    checks: [
      {
        id: GRADER_ID,
        status: passed ? "passed" : "failed",
        detail,
        evidenceRefs: ["sevro.host.skill-activations"],
      },
    ],
    metrics: [
      {
        id: METRIC_ID,
        value: observedSkills.length,
        unit: "skills",
      },
    ],
  };
}

async function main() {
  const input = readFileSync(0, "utf8");
  const request = asRecord(JSON.parse(input) as unknown, "request") as unknown as RequestEnvelope;
  let result: unknown;
  switch (request.method) {
    case "describe":
      result = handleDescribe();
      break;
    case "resolve":
      result = await handleResolve(asRecord(request.params ?? {}, "params"));
      break;
    case "prepare":
      result = await handlePrepare(asRecord(request.params ?? {}, "params"));
      break;
    case "evaluate":
      result = handleEvaluate(asRecord(request.params ?? {}, "params"));
      break;
    default:
      throw new Error(`Unsupported extension method: ${String(request.method)}`);
  }
  process.stdout.write(
    JSON.stringify({
      protocol: request.protocol,
      id: request.id,
      method: request.method,
      result,
    }),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exit(1);
  });
}
