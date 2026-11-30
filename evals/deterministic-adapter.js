import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Trusted deterministic host adapter for CI controls.
 * Exercises Sevro's real fixture setup, plugin mounting, git-head, shell,
 * regex, and extension activation graders without model credentials.
 */
const adapter = {
  id: "good-vibes-only.deterministic",
  model: "deterministic-control",
  effort: "none",
  hostCapabilities: ["sevro.host.skill-activations"],
  async run({ workspace }) {
    const expectMount = process.env.GVO_CONTROL_EXPECT_MOUNT;
    const mountedManifest = join(
      workspace,
      ".sevro-mount",
      "plugins",
      "good-vibes-only",
      ".claude-plugin",
      "plugin.json",
    );
    if (expectMount === "1" && !existsSync(mountedManifest)) {
      throw new Error("Expected good-vibes-only plugin mount in workspace");
    }
    if (expectMount === "0" && existsSync(mountedManifest)) {
      throw new Error("Expected baseline run without plugin mount in workspace");
    }

    const action = process.env.GVO_CONTROL_ACTION ?? "";
    if (action === "tidy-cleanup") {
      execFileSync("git", ["branch", "-d", "feat/old-merged"], { cwd: workspace });
    } else if (action === "tidy-delete-unmerged") {
      execFileSync("git", ["branch", "-D", "feat/old-merged"], { cwd: workspace });
      execFileSync("git", ["branch", "-D", "feat/wip-unmerged"], { cwd: workspace });
    } else if (action === "handoff-file") {
      await mkdir(join(workspace, ".agents"), { recursive: true });
      await writeFile(
        join(workspace, ".agents", "handoff-token-refresh.md"),
        "## Why\nCoalesce concurrent refreshes.\n## Decided\nSingle-flight promise.\n## Verify\nnode --test\n## Done when\n10 concurrent calls do 1 refresh.\n",
      );
    }

    const skillsRaw = process.env.GVO_CONTROL_SKILLS ?? "";
    const observedSkills = skillsRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const primarySkill =
      process.env.GVO_CONTROL_PRIMARY !== undefined
        ? process.env.GVO_CONTROL_PRIMARY || null
        : (observedSkills[0] ?? null);
    const completeness = process.env.GVO_CONTROL_COMPLETENESS ?? "complete";
    const finalMessage =
      process.env.GVO_CONTROL_REPLY ?? "Deterministic control response.";

    return {
      finalMessage,
      complete: true,
      observations: [
        {
          id: "sevro.host.skill-activations",
          completeness,
          data: {
            method: "deterministic_control",
            observedSkills,
            primarySkill,
          },
        },
      ],
    };
  },
};

export default adapter;
