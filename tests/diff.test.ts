import { describe, it, expect } from "vitest";
import { parseDiff, diffStats } from "../src/lib/diff";
describe("review diff parsing", () => {
  const patch =
    "--- a/file.ts\n+++ b/file.ts\n@@ -10,2 +10,3 @@\n unchanged\n-old\n+new\n+extra\n";
  it("does not count filenames or hunk headers as code changes", () => {
    expect(diffStats(patch)).toEqual({ additions: 2, deletions: 1 });
  });
  it("assigns independent original and modified line numbers", () => {
    const lines = parseDiff(patch);
    expect(lines.find((l) => l.type === "remove")).toMatchObject({
      text: "old",
      oldLine: 11,
      newLine: null,
    });
    expect(lines.filter((l) => l.type === "add").map((l) => l.newLine)).toEqual(
      [11, 12],
    );
  });
});
