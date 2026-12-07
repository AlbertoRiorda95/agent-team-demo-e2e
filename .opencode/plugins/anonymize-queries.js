// .opencode/plugins/anonymize-queries.js: before OpenCode sends a web search,
// fetches a URL or calls the "web" MCP server (tools web_*), it asks
// scripts/hooks/web-query.sh, the same check Claude Code and Codex run, and
// stops the call with its reason when it would carry the project, the machine
// or a secret outside. The rules: the anonymize-queries skill.
import { spawnSync } from "node:child_process"
import path from "node:path"

const WEB_TOOLS = new Set(["websearch", "webfetch"])

export const AnonymizeQueries = async ({ directory, worktree }) => {
  const root = worktree || directory
  return {
    "tool.execute.before": async (input, output) => {
      const tool = input.tool
      if (!WEB_TOOLS.has(tool) && !tool.startsWith("web_")) return
      const result = spawnSync(path.join(root, "scripts/hooks/web-query.sh"), {
        input: JSON.stringify({ tool_name: tool, tool_input: output.args, cwd: root }),
        encoding: "utf8",
      })
      // Never fail open: a missing script or jq blocks the call too.
      if (result.status !== 0) {
        throw new Error((result.stderr || String(result.error) || "web-query.sh failed").trim())
      }
    },
  }
}
