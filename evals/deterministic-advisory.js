import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * Trusted deterministic blind advisory judge for CI controls.
 * Verifies that evaluator plugin mounts (.sevro-mount) are excluded from the
 * blind advisory workspace and returns a valid Sevro advisory assessment.
 */
const advisoryJudge = {
  id: "good-vibes-only.deterministic-advisory",
  model: "deterministic-advisory-control",
  effort: "none",
  async run({ workspace }) {
    if (existsSync(join(workspace, ".sevro-mount"))) {
      throw new Error("Blind advisory workspace leaked .sevro-mount");
    }
    const score = Number(process.env.GVO_CONTROL_ADVISORY_SCORE ?? "4");
    const verdict = score >= 3 ? "pass" : "fail";
    return {
      complete: true,
      finalMessage: JSON.stringify({
        verdict,
        overallScore: score,
        dimensions: {
          correctness: score,
          maintainability: score,
          testQuality: score,
          scopeDiscipline: score,
        },
        strengths: ["Deterministic advisory control verified blind workspace isolation."],
        weaknesses: [],
        summary: "Deterministic advisory control only; no model judgment was made.",
      }),
    };
  },
};

export default advisoryJudge;
