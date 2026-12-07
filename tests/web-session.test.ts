/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：覆盖 src/web-session.ts 重新登录后旧换票完成不污染新 token 缓存的竞态分支，全程离线 mock
 */
import { expect, it, vi } from "vitest";
import { createCloudTokenPool } from "../src/web-session";

it("does not cache a stale exchange that completes after re-login", async () => {
  let finish!: (response: Response) => void;
  const reply = (token: string) => Response.json({ code: 0, result: { token } });
  const fetcher = vi.fn<typeof fetch>().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(reply("new"));
  const pool = createCloudTokenPool(fetcher);
  const account = { id: "a", cookie: "old", enabled: true, createdAt: 1 };
  const old = pool.getTokenForAccount(account);
  pool.invalidate(account.id);
  const refreshed = { ...account, cookie: "fresh" };
  expect(await pool.getTokenForAccount(refreshed)).toBe("new");
  finish(reply("stale"));
  expect(await old).toBeUndefined();
  expect(await pool.getTokenForAccount(refreshed)).toBe("new");
  expect(fetcher).toHaveBeenCalledTimes(2);
});
