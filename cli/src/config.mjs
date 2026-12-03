// Where the CLI finds the API key and the Analytica address.
// Order: environment variables, then the config file written by `analytica login`.

import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const DEFAULT_URL = "https://analytica-phi.vercel.app";

/** The config file: %APPDATA%\analytica\config.json on Windows, ~/.config/analytica/config.json elsewhere. */
export function configPath(vars = process.env) {
  if (vars.ANALYTICA_CONFIG) return vars.ANALYTICA_CONFIG;
  const base = process.platform === "win32" && vars.APPDATA ? vars.APPDATA : vars.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "analytica", "config.json");
}

function readFile(path) {
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
}

/** { apiKey, url, source } for the current environment. */
export function loadConfig(vars = process.env) {
  const file = readFile(configPath(vars));
  const apiKey = vars.ANALYTICA_API_KEY || file.apiKey || null;
  const url = (vars.ANALYTICA_URL || file.url || DEFAULT_URL).replace(/\/+$/, "");
  const source = vars.ANALYTICA_API_KEY ? "ANALYTICA_API_KEY" : file.apiKey ? configPath(vars) : null;
  return { apiKey, url, source };
}

/** Save the key (and address) for later commands. The file is readable by the current user only. */
export function saveConfig({ apiKey, url }, vars = process.env) {
  const path = configPath(vars);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ apiKey, url }, null, 2) + "\n", { mode: 0o600 });
  try {
    chmodSync(path, 0o600);
  } catch {
    // Windows ignores POSIX modes; the file lives in the user's own profile there.
  }
  return path;
}

export function clearConfig(vars = process.env) {
  const path = configPath(vars);
  const had = existsSync(path);
  if (had) rmSync(path);
  return { path, had };
}
