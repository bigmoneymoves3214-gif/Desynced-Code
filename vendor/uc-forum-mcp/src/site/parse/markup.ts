import * as cheerio from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { toAbsolute } from '../urls.js';

export interface RenderOptions {
  includeQuotes?: boolean;
  maxChars?: number;
  baseUrl?: string;
}

export interface RenderResult {
  markdown: string;
  truncated: boolean;
  codeBlocks: number;
  links: string[];
  images: string[];
}

interface RenderContext {
  $: cheerio.CheerioAPI;
  baseUrl: string;
  includeQuotes: boolean;
  codeBlocks: number;
  links: string[];
  images: string[];
}

const DROP_TAGS = new Set(['script', 'style', 'noscript', 'form', 'input', 'button', 'select', 'textarea']);
const BLOCK_TAGS = new Set(['div', 'p', 'section', 'article', 'header', 'footer', 'main', 'aside', 'center']);
const INLINE_WRAPPER_TAGS = new Set(['span', 'font', 'small', 'big', 'u', 'sub', 'sup', 'label', 'abbr', 'time']);

const CPP_HINTS = [/#include\s*[<"]/, /\bstd::/, /\bnullptr\b/, /\bconstexpr\b/, /\bDWORD\b/, /\buint(?:8|16|32|64)_t\b/, /#define\s+\w+/, /\bvoid\s+\w+\s*\(/];
const CS_HINTS = [/\busing\s+System\b/, /\bnamespace\s+\w+/, /\bpublic\s+(?:class|struct)\b/, /Console\.Write/];
const PY_HINTS = [/\bdef\s+\w+\s*\(/, /\bimport\s+\w+/, /\bprint\(/, /\bself\./, /__init__/];
const LUA_HINTS = [/\bfunction\s+\w+\s*\(/, /\blocal\s+\w+/, /\brequire\s*\(/, /\bend\b/];
const JS_HINTS = [/\bconst\s+\w+\s*=/, /=>/, /\bfunction\s*\(/, /\bconsole\.log\(/];

export function detectLanguage(code: string, cssClass?: string): string {
  const cls = (cssClass ?? '').toLowerCase();
  const explicit = /(?:lang|language|brush)[-:]([a-z0-9+#]+)/.exec(cls)?.[1];
  if (explicit) {
    const map: Record<string, string> = {
      'c++': 'cpp',
      cpp: 'cpp',
      csharp: 'csharp',
      'c#': 'csharp',
      cs: 'csharp',
      py: 'python',
      python: 'python',
      js: 'javascript',
      javascript: 'javascript',
      lua: 'lua',
      asm: 'asm',
    };
    return map[explicit] ?? explicit;
  }
  const score = (patterns: RegExp[]) => patterns.reduce((total, pattern) => total + (pattern.test(code) ? 1 : 0), 0);
  const ranked: Array<[string, number]> = [
    ['cpp', score(CPP_HINTS)],
    ['csharp', score(CS_HINTS)],
    ['python', score(PY_HINTS)],
    ['lua', score(LUA_HINTS)],
    ['javascript', score(JS_HINTS)],
  ];
  ranked.sort((a, b) => b[1] - a[1]);
  const best = ranked[0];
  return best && best[1] > 0 ? best[0] : '';
}

function dedent(code: string): string {
  const lines = code.replace(/\r\n/g, '\n').replace(/\u00a0/g, ' ').split('\n');
  while (lines.length > 0 && lines[0]?.trim() === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1]?.trim() === '') lines.pop();
  const indents = lines
    .filter((line) => line.trim().length > 0)
    .map((line) => /^[ \t]*/.exec(line)?.[0].length ?? 0);
  const min = indents.length > 0 ? Math.min(...indents) : 0;
  if (min > 0) {
    return lines.map((line) => line.slice(min)).join('\n');
  }
  return lines.join('\n');
}

function isQuoteElement($: cheerio.CheerioAPI, el: Element): boolean {
  if (el.name === 'blockquote') return true;
  const cls = (el.attribs.class ?? '').toLowerCase();
  if (cls.includes('quote')) return true;
  const label = $(el).children('div.smallfont').first();
  return label.length > 0 && /^quote:?/i.test(label.text().trim());
}

function isCodeElement(el: Element): boolean {
  const cls = (el.attribs.class ?? '').toLowerCase();
  return el.name === 'pre' || cls.includes('bbcode_code') || cls.includes('prettyprint');
}

function renderCodeBlock($: cheerio.CheerioAPI, el: Element, ctx: RenderContext): string {
  const $el = $(el);
  let code = '';
  const lineItems = $el.find('ol.linenums > li');
  if (lineItems.length > 0) {
    code = lineItems
      .map((_, item) => $(item).text())
      .get()
      .join('\n');
  } else {
    const pre = el.name === 'pre' ? $el : $el.find('pre').first();
    const target = pre.length > 0 ? pre : $el;
    target.find('div.smallfont, legend').remove();
    target.find('br').replaceWith('\n');
    code = target.text();
  }
  code = dedent(code);
  if (!code.trim()) return '';
  ctx.codeBlocks += 1;
  const language = detectLanguage(code, el.attribs.class);
  return '\n```' + language + '\n' + code + '\n```\n';
}

function renderChildren(nodes: AnyNode[], ctx: RenderContext): string {
  return nodes.map((node) => renderNode(node, ctx)).join('');
}

function renderNode(node: AnyNode, ctx: RenderContext): string {
  if (node.type === 'text') {
    return (node as unknown as { data: string }).data.replace(/\u00a0/g, ' ');
  }
  if (node.type !== 'tag' && node.type !== 'script' && node.type !== 'style') return '';
  const el = node as Element;
  const name = el.name.toLowerCase();
  if (DROP_TAGS.has(name)) return '';

  const $ = ctx.$;
  if (isQuoteElement($, el)) {
    if (!ctx.includeQuotes) return '';
    const inner = renderChildren(el.children, ctx);
    const quoted = inner
      .split('\n')
      .map((line) => (line.trim() ? '> ' + line.trim() : '>'))
      .join('\n');
    return '\n' + quoted + '\n';
  }

  if (isCodeElement(el)) return renderCodeBlock($, el, ctx);

  switch (name) {
    case 'br':
      return '\n';
    case 'hr':
      return '\n---\n';
    case 'li': {
      const inner = renderChildren(el.children, ctx).trim();
      return inner ? '\n- ' + inner : '';
    }
    case 'ul':
    case 'ol':
      return '\n' + renderChildren(el.children, ctx) + '\n';
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6': {
      const inner = renderChildren(el.children, ctx).trim();
      return inner ? '\n\n**' + inner + '**\n\n' : '';
    }
    case 'strong':
    case 'b': {
      const inner = renderChildren(el.children, ctx).trim();
      return inner ? '**' + inner + '**' : '';
    }
    case 'em':
    case 'i': {
      const inner = renderChildren(el.children, ctx).trim();
      return inner ? '_' + inner + '_' : '';
    }
    case 'a': {
      const href = el.attribs.href ?? '';
      const absolute = toAbsolute(href, ctx.baseUrl);
      const inner = renderChildren(el.children, ctx).trim();
      if (!absolute) return inner;
      if (ctx.links.length < 200) ctx.links.push(absolute);
      const isAttachment = /\/attachments\/|attachment\.php/i.test(absolute);
      if (inner && !inner.startsWith('![')) {
        if (inner === absolute) return `<${absolute}>`;
        return `[${inner}](${absolute})`;
      }
      if (isAttachment) return inner || `[attachment](${absolute})`;
      return inner || `<${absolute}>`;
    }
    case 'img': {
      const rawSrc = el.attribs.src ?? el.attribs['data-src'] ?? '';
      const absolute = toAbsolute(rawSrc, ctx.baseUrl);
      if (!absolute) return '';
      const cls = (el.attribs.class ?? '').toLowerCase();
      const alt = (el.attribs.alt ?? '').trim();
      const isIcon =
        cls.includes('inlineimg') ||
        /\/(ambience|images|smilies)\//i.test(absolute) ||
        /\/(clear|spacer|statusicon)\.gif/i.test(absolute);
      if (isIcon) return '';
      if (ctx.images.length < 100) ctx.images.push(absolute);
      return `![${alt}](${absolute})`;
    }
    case 'iframe':
    case 'video':
    case 'embed': {
      const src = el.attribs.src ?? '';
      const absolute = toAbsolute(src, ctx.baseUrl);
      return absolute ? `\n[embedded media](${absolute})\n` : '';
    }
    case 'table':
    case 'tbody':
    case 'thead':
    case 'tfoot':
    case 'tr':
      return '\n' + renderChildren(el.children, ctx) + '\n';
    case 'td':
    case 'th': {
      const inner = renderChildren(el.children, ctx).trim();
      return inner ? inner + ' | ' : '';
    }
    case 'pre':
      return renderCodeBlock($, el, ctx);
    default:
      if (INLINE_WRAPPER_TAGS.has(name)) return renderChildren(el.children, ctx);
      if (BLOCK_TAGS.has(name)) return '\n' + renderChildren(el.children, ctx) + '\n';
      return renderChildren(el.children, ctx);
  }
}

function normaliseWhitespace(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const output: string[] = [];
  let inFence = false;
  let blankRun = 0;
  for (const rawLine of lines) {
    if (/^\s*```/.test(rawLine)) {
      inFence = !inFence;
      output.push(rawLine.trimEnd());
      blankRun = 0;
      continue;
    }
    if (inFence) {
      output.push(rawLine.replace(/\s+$/g, ''));
      continue;
    }
    const line = rawLine.replace(/[ \t]+/g, ' ').replace(/\s+$/g, '').trimStart();
    if (!line) {
      blankRun += 1;
      if (blankRun > 1) continue;
    } else {
      blankRun = 0;
    }
    output.push(line);
  }
  return output.join('\n').trim();
}

export function renderPostHtml(html: string, options: RenderOptions = {}): RenderResult {
  const $ = cheerio.load(html);
  const ctx: RenderContext = {
    $,
    baseUrl: options.baseUrl ?? 'https://www.unknowncheats.me/forum/',
    includeQuotes: options.includeQuotes ?? false,
    codeBlocks: 0,
    links: [],
    images: [],
  };
  const raw = renderChildren($.root()[0]?.children ?? [], ctx);
  let markdown = normaliseWhitespace(raw);
  let truncated = false;
  const limit = options.maxChars ?? 20_000;
  if (markdown.length > limit) {
    const cut = markdown.lastIndexOf('\n', limit);
    markdown = markdown.slice(0, cut > limit * 0.6 ? cut : limit) + '\n\n[... truncated by uc-mcp ...]';
    truncated = true;
  }
  return {
    markdown,
    truncated,
    codeBlocks: ctx.codeBlocks,
    links: [...new Set(ctx.links)],
    images: [...new Set(ctx.images)],
  };
}

export function plainText(html: string): string {
  const $ = cheerio.load(html);
  $('script, style').remove();
  return $.root().text().replace(/\s+/g, ' ').trim();
}

