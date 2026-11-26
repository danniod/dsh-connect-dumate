/**
 * 参考了谁：dumate2api（MIT, wearetheone777）src/login-browser.js @ db5c434
 * 参考了什么：LOGIN_URL='https://login.bce.baidu.com/?redirect='+encodeURIComponent('https://console.bce.baidu.com/')、
 *             目标域 console.bce.baidu.com、登录后先导航 SETTLE_URLS 再收 Cookie、要求 BDUSS + bce-long-term-sessionid 双 cookie、
 *             复用系统浏览器（playwright-core）、1500ms 轮询。
 * 改动了什么：只实现「弹独立浏览器窗口登录 → 自动抓 Cookie → 内存回调」，不移植多平台候选列表的完整探测（保留 Darwin/Windows 常用路径与 env 覆盖）；
 *             Cookie 只进入账号池落盘（settings 文件 mode 0600），本模块不落盘、不打印、不回显。
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CloudLoginState } from "./contract";

export const LOGIN_URL = "https://login.bce.baidu.com/?redirect=" + encodeURIComponent("https://console.bce.baidu.com/");
const CONSOLE_URL = "https://console.bce.baidu.com/";
const SETTLE_URLS = ["https://console.bce.baidu.com/", "https://console.bce.baidu.com/ai/#/app/dumate/overview"];
const LOGIN_TIMEOUT_MS = 15 * 60 * 1000;

export interface LoginProvider {
  /** 弹出浏览器登录窗口，轮询到双 cookie 后返回拼接好的 Cookie 头；失败抛错。 */
  start(): Promise<string>;
  cancel(): void;
}

export interface LoginManagerOptions {
  loginProvider?: LoginProvider;
  onCookie?: (cookie: string) => void;
  onError?: (error: string) => void;
  onDone?: (cookie: string | null, error: string | null) => void;
}

export interface LoginManager {
  /** 幂等启动：同一时刻只跑一次登录流程；resolve 时已回调 onCookie/onDone。 */
  start(): Promise<string | null>;
  cancel(): void;
}

/** 无头 Linux 没有 DISPLAY 时直接判不可用；Darwin/Windows 恒可弹窗。 */
export function hasDisplay(): boolean {
  return process.platform === "darwin"
    || process.platform === "win32"
    || Boolean(process.env.DISPLAY)
    || Boolean(process.env.WAYLAND_DISPLAY);
}

export function createLoginManager(options: LoginManagerOptions = {}): LoginManager {
  const provider = options.loginProvider ?? createPlaywrightLoginProvider();
  let running: Promise<string | null> | null = null;
  return {
    start(): Promise<string | null> {
      if (running !== null) return running;
      const pending = (async (): Promise<string | null> => {
        try {
          const cookie = await provider.start();
          options.onCookie?.(cookie);
          options.onDone?.(cookie, null);
          return cookie;
        } catch (err) {
          const msg = err instanceof Error ? err.message : "";
          const code = msg === "login cancelled" ? "window-closed" : msg === "login timeout" ? "login-timeout"
            : msg === "browser-launch-failed" ? msg : "login-failed";
          options.onError?.(code);
          options.onDone?.(null, code);
          return null;
        } finally {
          running = null;
        }
      })();
      running = pending;
      return pending;
    },
    cancel(): void {
      provider.cancel();
    },
  };
}

/** 找到可用的系统浏览器路径；找不到时回退 playwright-core 自带的 chromium。 */
async function findBrowserExecutable(browserPath: string | undefined): Promise<string> {
  if (browserPath) return browserPath;
  const candidates = [
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    process.env.DUMATE_BROWSER_PATH,
  ].filter((value): value is string => typeof value === "string" && value.length > 0);
  for (const candidate of candidates) {
    try {
      const { accessSync, constants } = await import("node:fs");
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // 下一个候选
    }
  }
  const { chromium } = await import("playwright-core");
  return chromium.executablePath();
}

export function createPlaywrightLoginProvider(options: { browserPath?: string } = {}): LoginProvider {
  let browser: import("playwright-core").Browser | null = null;
  let context: import("playwright-core").BrowserContext | null = null;
  let closed = false;

  return {
    async start(): Promise<string> {
      if (!hasDisplay()) throw new Error("no display available for browser login");
      const { chromium } = await import("playwright-core");
      const executablePath = await findBrowserExecutable(options.browserPath);
      const profile = mkdtempSync(join(tmpdir(), "dumate-login-"));
      try {
        browser = await chromium.launch({ executablePath, headless: false, timeout: 15_000 }).catch(() => { throw new Error("browser-launch-failed"); });
        context = await browser.newContext();
        const page = await context.newPage();
        await page.bringToFront();
        try {
          await page.goto(LOGIN_URL, { waitUntil: "domcontentloaded", timeout: 20_000 });
        } catch {
          // 登录页本身加载慢或重定向不影响后续轮询
        }
        const deadline = Date.now() + LOGIN_TIMEOUT_MS;
        while (Date.now() < deadline) {
          if (closed || !browser.isConnected() || !context.pages().length) throw new Error("login cancelled");
          await new Promise((resolve) => setTimeout(resolve, 1500));
          if (!context) throw new Error("login cancelled");
          let cookies: { name: string; value: string }[] = [];
          try {
            cookies = await context.cookies([CONSOLE_URL]);
          } catch {
            continue;
          }
          const bduss = cookies.find((cookie) => cookie.name === "BDUSS")?.value;
          if (!bduss) continue;
          let session = cookies.find((cookie) => cookie.name === "bce-long-term-sessionid")?.value;
          if (!session) {
            for (const url of SETTLE_URLS) {
              try {
                await page.goto(url, { waitUntil: "domcontentloaded", timeout: 10_000 });
              } catch {
                // 导航失败仍可能已经种下会话 cookie
              }
            }
            try {
              cookies = await context.cookies([CONSOLE_URL]);
            } catch {
              cookies = [];
            }
            session = cookies.find((cookie) => cookie.name === "bce-long-term-sessionid")?.value;
          }
          if (!session) continue;
          return cookies.map((cookie) => cookie.name + "=" + cookie.value).join("; ");
        }
        throw new Error("login timeout");
      } finally {
        closed = false;
        try { rmSync(profile, { recursive: true, force: true }); } catch { /* 清理失败不影响结果 */ }
        try { await context?.close(); } catch { /* 同上 */ }
        try { await browser?.close(); } catch { /* 同上 */ }
        context = null;
        browser = null;
      }
    },
    cancel(): void {
      closed = true;
      void context?.close().catch(() => {});
      void browser?.close().catch(() => {});
    },
  };
}

/** 登录路由公开状态的空快照。 */
export function idleLoginState(): CloudLoginState {
  return { phase: "idle", error: null, account: null };
}
