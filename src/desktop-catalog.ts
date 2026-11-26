/** Read only desktop model metadata; never import provider options. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parsePersonalQuotaModels } from "./catalog";

function desktopRoot(): string {
  const home = homedir();
  const config = process.platform === "darwin" ? join(home, "Library", "Application Support")
    : process.platform === "win32" ? process.env.APPDATA || join(home, "AppData", "Roaming")
    : process.env.XDG_CONFIG_HOME || join(home, ".config");
  return join(config, "qianfan-desktop-app", "qianfan_desk_xdg");
}

export function readDesktopCatalog(root = desktopRoot()) {
  try {
    const files = readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory()).flatMap(e => {
      const path = join(root, e.name, "config", "opencode", "opencode.json");
      try {
        const stat = statSync(path);
        return stat.isFile() && stat.size <= 8 * 1024 * 1024 ? [{ path, time: stat.mtimeMs }] : [];
      } catch { return []; }
    }).sort((a, b) => b.time - a.time);
    for (const { path } of files) {
      try {
        const models = parsePersonalQuotaModels(JSON.parse(readFileSync(path, "utf8")));
        if (models !== undefined) return models;
      } catch { continue; }
    }
  } catch { /* Desktop configuration is optional. */ }
  return undefined;
}
