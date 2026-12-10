import type { Browser, Page } from 'playwright';
import { FORUM_BASE } from '../site/urls.js';

const HOME = FORUM_BASE + 'index.php';
const forumScripts = new Set([
  'index.php',
  'showthread.php',
  'showpost.php',
  'forumdisplay.php',
  'search.php',
]);
const readParams = new Set([
  'f',
  't',
  'p',
  'page',
  'searchid',
  's',
  'pp',
  'goto',
  'highlight',
  'order',
  'sort',
  'daysprune',
]);

export function isForumRead(input: string): boolean {
  try {
    const url = new URL(input);
    if (
      url.origin !== new URL(FORUM_BASE).origin ||
      url.username ||
      url.password ||
      !url.pathname.startsWith('/forum/')
    )
      return false;
    const path = url.pathname.slice(7);
    if (
      path &&
      !forumScripts.has(path) &&
      !/^(?:[\w-]+\/)+(?:[\w.-]+\.html)?$/i.test(path)
    )
      return false;
    return [...url.searchParams.keys()].every((key) => readParams.has(key));
  } catch {
    return false;
  }
}

export class RegularChrome {
  private pending: Promise<unknown> = Promise.resolve();
  private constructor(
    private browser: Browser,
    private page: Page,
  ) {}

  static async connect(timeout: number): Promise<RegularChrome> {
    const { chromium } = await import('playwright');
    let browser: Browser;
    try {
      browser = await chromium.connectOverCDP('chrome', {
        noDefaults: true,
        timeout: Math.min(timeout, 60000),
      });
    } catch {
      throw Error(
        'Open chrome://inspect/#remote-debugging in Chrome 144 or newer, enable remote debugging, then click Connect Chrome and approve the connection.',
      );
    }
    try {
      const context = browser.contexts()[0];
      if (!context)
        throw Error('Chrome has no regular browsing context available.');
      const page = await context.newPage();
      page.setDefaultTimeout(timeout);
      return new RegularChrome(browser, page);
    } catch (error) {
      await browser.close();
      throw error;
    }
  }

  get connected() {
    return this.browser.isConnected() && !this.page.isClosed();
  }

  private queued<T>(task: () => Promise<T>): Promise<T> {
    const next = this.pending.then(task);
    this.pending = next.catch(() => {});
    return next;
  }

  // Check the forum's own account controls. No profile cookies or passwords
  // leave Chrome. Only the tab created by this connector is inspected.
  private async account(): Promise<'member' | 'guest' | 'unverified'> {
    return this.page.evaluate((base) => {
      if (
        location.origin !== new URL(base).origin ||
        !location.pathname.startsWith('/forum/')
      )
        return 'unverified';
      if (
        document.querySelector(
          'input[name="vb_login_username"], form[action*="login.php?do=login"] input[type="password"]',
        )
      )
        return 'guest';
      const logout = Array.from(
        document.querySelectorAll<HTMLAnchorElement>('a[href*="login.php"]'),
      ).some((a) => {
        const url = new URL(a.href);
        return (
          url.origin === location.origin &&
          url.pathname === '/forum/login.php' &&
          url.searchParams.get('do') === 'logout'
        );
      });
      return logout ? 'member' : 'unverified';
    }, FORUM_BASE);
  }

  check(waitForUserMs = 0) {
    return this.queued(async () => {
      await this.page.goto(HOME, { waitUntil: 'domcontentloaded' });
      const deadline = Date.now() + waitForUserMs;
      for (;;) {
        const state = await this.account().catch(() => 'unverified' as const);
        if (state === 'member' || Date.now() >= deadline || !this.connected)
          return state;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    });
  }

  private async read(searchResult = false) {
    const current = this.page.url();
    if (
      !isForumRead(current) &&
      !(searchResult && current === FORUM_BASE + 'search.php?do=process')
    )
      throw Error('Chrome did not return a forum reading page.');
    const result = await this.page.evaluate(
      ({ expected }) => {
        if (location.href !== expected)
          throw Error('Forum tab changed during the request.');
        const copy = document.documentElement.cloneNode(true) as HTMLElement;
        copy
          .querySelectorAll(
            'script,style,input,textarea,select,iframe,object,embed,meta,link,button,[contenteditable]',
          )
          .forEach((el) => el.remove());
        copy
          .querySelectorAll('form')
          .forEach((form) => form.replaceWith(...Array.from(form.childNodes)));
        copy
          .querySelectorAll(
            'a[href*="login.php"],a[href*="securitytoken="],a[href*="logouthash="]',
          )
          .forEach((a) => a.remove());
        return { html: copy.outerHTML, url: location.href };
      },
      { expected: current },
    );
    return { ...result, via: 'browser' as const };
  }

  readPage(url: string) {
    if (!isForumRead(url))
      throw Error(
        'Regular Chrome supports reading forum threads, listings and searches.',
      );
    return this.queued(async () => {
      const response = await this.page.goto(url, {
        waitUntil: 'domcontentloaded',
      });
      if (!response?.ok())
        throw Error(
          'Chrome could not read the forum page (HTTP ' +
            (response?.status() ?? 'unknown') +
            ').',
        );
      return this.read();
    });
  }

  search(fields: Record<string, string>) {
    return this.queued(async () => {
      await this.page.goto(FORUM_BASE + 'search.php', {
        waitUntil: 'domcontentloaded',
      });
      const pageUrl = this.page.url();
      if (!isForumRead(pageUrl))
        throw Error('Chrome did not open the forum search page.');
      await Promise.all([
        this.page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
        this.page.evaluate(
          ({ fields, base }) => {
            if (location.href.split('?')[0] !== base + 'search.php')
              throw Error('Open forum search in Chrome.');
            const form = Array.from(document.forms).find(
              (form) =>
                new URL(form.action).pathname === '/forum/search.php' &&
                form.querySelector('[name="securitytoken"]'),
            );
            if (!form)
              throw Error(
                'Forum search is unavailable. Check your sign-in in Chrome.',
              );
            form.action = base + 'search.php?do=process';
            form.method = 'post';
            for (const [name, value] of Object.entries(fields)) {
              form
                .querySelectorAll('[name="' + name + '"]')
                .forEach((old) => old.remove());
              const el = document.createElement('input');
              el.type = 'hidden';
              el.name = name;
              el.value = value;
              form.append(el);
            }
            HTMLFormElement.prototype.submit.call(form);
          },
          { fields, base: FORUM_BASE },
        ),
      ]);
      return this.read(true);
    });
  }

  async close() {
    await this.page.close().catch(() => {});
    await this.browser.close().catch(() => {});
  }
}
