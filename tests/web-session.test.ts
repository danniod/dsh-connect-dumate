/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：覆盖 src/web-session.ts 重新登录后旧换票完成不污染新 token 缓存的竞态分支，全程离线 mock
 */
import { expect, it, vi } from "vitest";
import { createCloudTokenPool } from "../src/web-session";

it("separates an expired session from a temporarily unreachable upstream", async () => {
  const account = { id: "a", cookie: "c", enabled: true, createdAt: 1 };
  const expired = createCloudTokenPool(vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(new Response(null, { status: 401 })));
  expect(await expired.exchangeToken(account)).toEqual({ kind: "session-expired" });
  expect(await expired.getTokenForAccount(account)).toBeUndefined();

  // 两个域名都只是不可达/500：不能谎报登录失效，否则会白跑一次登录。
  const unreachable = createCloudTokenPool(vi.fn<typeof fetch>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(new Response(null, { status: 500 })));
  expect(await unreachable.exchangeToken(account)).toEqual({ kind: "unavailable" });

  const ok = createCloudTokenPool(vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ result: { token: "t" } })));
  expect(await ok.exchangeToken(account)).toEqual({ kind: "ok", token: "t" });
});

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
