import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const SESSION_ID = /^[a-zA-Z0-9._:-]+$/;

export function parseSessionList(output) {
  return String(output || "")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const fields = line.split("\t");
      if (fields.length < 5) return null;

      const id = fields[0].trim();
      const provider = fields[1].trim();
      const kind = fields[2].trim();
      const project = fields.length > 5 ? fields[3].trim() : "";
      const usage = fields.length > 5 ? fields[4].trim() : fields[3].trim();
      const titleField = fields.slice(fields.length > 5 ? 5 : 4).join("\t").trim();
      const match = usage.match(/([\d,]+)\s+in\s*\/\s*([\d,]+)\s+out/i);
      if (!SESSION_ID.test(id) || provider !== "copilot" || !match) return null;

      return {
        id,
        provider,
        kind: kind || "session",
        project: project || null,
        inputTokens: Number(match[1].replaceAll(",", "")),
        outputTokens: Number(match[2].replaceAll(",", "")),
        title: unquote(titleField) || "Untitled Copilot session",
      };
    })
    .filter(Boolean);
}

export function sessionURL(id) {
  if (!SESSION_ID.test(String(id || ""))) throw new Error("invalid session id");
  const url = new URL("faros://session");
  url.searchParams.set("id", id);
  return url.toString();
}

export function resolveFarosCLI(env = process.env) {
  const candidates = [
    env.FAROS_CLI,
    join(homedir(), ".faros", "bin", "faros"),
    "/Applications/Faros Desktop.app/Contents/MacOS/faros",
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Try the next explicit path before falling back to PATH lookup.
    }
  }
  return "faros";
}

export async function listCopilotSessions(options = {}) {
  const executable = options.executable || resolveFarosCLI(options.env);
  const { stdout } = await execFileAsync(
    executable,
    ["sessions", "list", "--limit", "40", "--provider", "copilot"],
    {
      encoding: "utf8",
      timeout: 8_000,
      maxBuffer: 1_000_000,
      env: options.env || process.env,
    },
  );
  return parseSessionList(stdout);
}

export async function openSessionInFaros(id, options = {}) {
  const url = sessionURL(id);
  await execFileAsync(options.openExecutable || "/usr/bin/open", [url], {
    timeout: 5_000,
    maxBuffer: 100_000,
  });
  return url;
}

function unquote(value) {
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1).replaceAll('\\"', '"').replaceAll("\\\\", "\\");
  }
  return value;
}
