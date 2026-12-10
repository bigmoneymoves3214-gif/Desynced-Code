import { load } from 'cheerio';
import { DownloadCooldownError, UcError } from '../errors.js';

export function downloadFailure(status: number, html: string, retryAfter?: string | null): UcError {
  const $ = load(html);
  $('script,style,noscript,input').remove();
  const text = $.root().text().replace(/\s+/g, ' ').trim();
  const cooldown = /slow down|download files too quickly|before you may download another file/i.test(text);
  const match = /wait\s+(\d+)\s*(seconds?|minutes?)/i.exec(text);
  let seconds = match ? Number(match[1]) * (/minute/i.test(match[2]) ? 60 : 1) : 20;
  if (status === 429 && retryAfter) {
    const header = /^\d+$/.test(retryAfter) ? Number(retryAfter) : Math.ceil((Date.parse(retryAfter) - Date.now()) / 1000);
    if (Number.isFinite(header)) seconds = Math.max(seconds, header);
  }
  if (cooldown || status === 429) return new DownloadCooldownError(Math.max(1, seconds) * 1000);
  if (/cf-chl-|challenge-platform|just a moment|checking your browser/i.test(html)) {
    return new UcError(`Forum browser verification required (HTTP ${status}).`, 'Complete the site verification in your regular Chrome; no file was saved.');
  }
  const detail = $('.standard_error, #standard_error, .error, [role="alert"]').first().text().trim() || $('title').text().trim() || text;
  return new UcError(`The forum returned a web page instead of a file (HTTP ${status}).${detail ? ` Untrusted page message: ${JSON.stringify(detail.replace(/\s+/g, ' ').slice(0, 400))}` : ''}`,
    'No file was saved. Check the file listing in regular Chrome; this is not automatically a sign-in failure.');
}
