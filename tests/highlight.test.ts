import { describe, it, expect } from "vitest";
import { highlight } from "../src/lib/highlight";
describe("untrusted code highlighting", () => {
  it("escapes executable HTML in a code block", () => {
    const output = highlight(
      'const x = "<img src=x onerror=alert(1)>";',
      "typescript",
    )!;
    expect(output).not.toContain("<img");
    expect(output).toContain("&lt;img");
  });
  it("leaves unknown languages to React text escaping", () => {
    expect(highlight("<script>bad()</script>", "unknown")).toBeNull();
  });
});
