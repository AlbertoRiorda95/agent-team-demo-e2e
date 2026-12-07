// .opencode/plugins/anonymize-queries.js: before OpenCode sends a web search,
// fetches a URL or calls the "web" MCP server (tools web_* or web.*), it asks
// scripts/hooks/web-query.sh, the same check Claude Code and Codex run, and
// stops the call with its reason when it would carry the project, the machine
// or a secret outside. The rules: the anonymize-queries skill.
// One default export for both generations: OpenCode 1.x calls server(), 2.x
// calls setup(). A plugin that does not load blocks nothing, so check this file
// again at every new major version. It imports no OpenCode package.
import { spawnSync } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const outside = (tool) => tool === "websearch" || tool === "webfetch" || /^web[_.]/.test(tool)

function check(tool, args) {
  if (!outside(tool)) return
  const result = spawnSync(path.join(root, "scripts/hooks/web-query.sh"), {
    input: JSON.stringify({ tool_name: tool, tool_input: args, cwd: root }),
    encoding: "utf8",
  })
  // Never fail open: a missing script or jq blocks the call too.
  if (result.status !== 0) {
    throw new Error((result.stderr || String(result.error) || "web-query.sh failed").trim())
  }
}

export default {
  id: "anonymize-queries",
  // OpenCode 1.x
  server: async () => ({
    "tool.execute.before": async (input, output) => check(input.tool, output.args),
  }),
  // OpenCode 2.x
  setup: async (ctx) => {
    await ctx.tool.hook("execute.before", (event) => check(event.tool, event.input))
  },
}
