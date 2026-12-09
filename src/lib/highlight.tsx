import hljs from "highlight.js/lib/core";
import typescript from "highlight.js/lib/languages/typescript";
import javascript from "highlight.js/lib/languages/javascript";
import rust from "highlight.js/lib/languages/rust";
import cpp from "highlight.js/lib/languages/cpp";
import python from "highlight.js/lib/languages/python";
import json from "highlight.js/lib/languages/json";
import bash from "highlight.js/lib/languages/bash";
import x86asm from "highlight.js/lib/languages/x86asm";
for (const [name, grammar] of Object.entries({
  typescript,
  javascript,
  rust,
  cpp,
  python,
  json,
  bash,
  x86asm,
}))
  hljs.registerLanguage(name, grammar);
const aliases: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  js: "javascript",
  jsx: "javascript",
  rs: "rust",
  c: "cpp",
  h: "cpp",
  hpp: "cpp",
  cc: "cpp",
  py: "python",
  sh: "bash",
  zsh: "bash",
  asm: "x86asm",
};
export function highlight(text: string, language: string): string | null {
  const lang = aliases[language] || language;
  return hljs.getLanguage(lang)
    ? hljs.highlight(text, { language: lang, ignoreIllegals: true }).value
    : null;
}
export function Highlight({
  text,
  language,
}: {
  text: string;
  language: string;
}) {
  const html = highlight(text, language);
  return html === null ? (
    <>{text}</>
  ) : (
    <span dangerouslySetInnerHTML={{ __html: html }} />
  );
}
