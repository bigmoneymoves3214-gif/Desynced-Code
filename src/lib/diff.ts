export interface DiffLine {
  text: string;
  type: "add" | "remove" | "context" | "header";
  oldLine: number | null;
  newLine: number | null;
}
export function parseDiff(diff: string): DiffLine[] {
  let oldLine = 0,
    newLine = 0;
  return diff.split("\n").map((text) => {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      return { text, type: "header", oldLine: null, newLine: null };
    }
    if (
      text.startsWith("+++") ||
      text.startsWith("---") ||
      text.startsWith("\\") ||
      !text
    )
      return { text, type: "header", oldLine: null, newLine: null };
    if (text.startsWith("+"))
      return {
        text: text.slice(1),
        type: "add",
        oldLine: null,
        newLine: newLine++,
      };
    if (text.startsWith("-"))
      return {
        text: text.slice(1),
        type: "remove",
        oldLine: oldLine++,
        newLine: null,
      };
    return {
      text: text.slice(1),
      type: "context",
      oldLine: oldLine++,
      newLine: newLine++,
    };
  });
}
export function diffStats(diff: string) {
  const lines = parseDiff(diff);
  return {
    additions: lines.filter((l) => l.type === "add").length,
    deletions: lines.filter((l) => l.type === "remove").length,
  };
}
