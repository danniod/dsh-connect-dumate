/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目自行定义连接表单的回环地址归一化与白名单，宿主路由护栏与 CONNECT_ROUTE 共享同一份常量，
 *             避免 baseUrl 在写入 process.env 前后出现可被用于非本机请求的形态；Inapp Key 不进入本模块。
 */
export const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** 只接受回环 http(s) 基址：拒绝凭据、query、fragment 与非回环主机（防 SSRF）。返回去掉尾斜杠的规范串，非法返回 null。 */
export function normaliseLoopbackBaseUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!LOOPBACK_HOSTS.has(url.hostname)) return null;
  if (url.username !== "" || url.password !== "") return null;
  if (url.search !== "" || url.hash !== "") return null;
  let normalised = url.toString();
  while (normalised.length > 0 && normalised.endsWith("/")) {
    normalised = normalised.slice(0, -1);
  }
  return normalised === "" ? null : normalised;
}
