// Runs before `next build`: packs cli/ into public/cli/analytica-cli-<version>.tgz
// and copies the Claude skill next to it, so this site serves its own CLI and
// MCP server (`npx --package=<site>/cli/analytica-cli-<version>.tgz ...`).

import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";

const out = "public/cli";
mkdirSync(out, { recursive: true });
const pack = ["npm", "pack", "./cli", "--pack-destination", out, "--silent"];
// npm is a .cmd script on Windows, which only cmd.exe can run.
if (process.platform === "win32") execFileSync("cmd.exe", ["/d", "/s", "/c", ...pack], { stdio: "inherit" });
else execFileSync(pack[0], pack.slice(1), { stdio: "inherit" });
copyFileSync("skills/analytica/SKILL.md", `${out}/SKILL.md`);
