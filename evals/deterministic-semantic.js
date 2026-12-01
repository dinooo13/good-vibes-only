/**
 * Trusted deterministic semantic judge for CI controls.
 * Parses propositions from Sevro's <propositions-json> block and emits
 * pass/fail verdicts controlled by GVO_CONTROL_SEMANTIC_VERDICT.
 */
const semanticJudge = {
  id: "good-vibes-only.deterministic-semantic",
  model: "deterministic-semantic-control",
  effort: "none",
  async run({ prompt }) {
    const verdict = process.env.GVO_CONTROL_SEMANTIC_VERDICT === "fail" ? "fail" : "pass";
    const match = /<propositions-json>\s*([\s\S]*?)\s*<\/propositions-json>/.exec(prompt);
    if (!match?.[1]) {
      throw new Error("Missing <propositions-json> block in semantic judge prompt");
    }
    const propositions = JSON.parse(match[1]);
    if (!Array.isArray(propositions) || propositions.length === 0) {
      throw new Error("Empty propositions array in semantic judge prompt");
    }
    return {
      complete: true,
      finalMessage: JSON.stringify({
        checks: propositions.map((item) => ({
          id: item.id,
          verdict,
          reason: "Deterministic semantic control only; no model judgment was made.",
        })),
      }),
    };
  },
};

export default semanticJudge;
