// Codex configuration for the panel (Stage 2), pure string building shared by
// the panel bundle and the WSL installer: the config.toml written into the
// panel's own CODEX_HOME (so the user's ~/.codex settings, AGENTS.md, MCP
// servers and sign-in stay untouched), and the agent-config assembly the
// installer writes as agent.json. Checked against Codex 0.155.1.

// Every Codex capability the panel does not offer, switched off so the model
// cannot reach shells, browsers or file edits outside the motion-mcp tools.
const FEATURES_OFF = [
  "shell_tool",
  "unified_exec",
  "apps",
  "plugins",
  "browser_use",
  "browser_use_external",
  "computer_use",
  "in_app_browser",
  "image_generation",
  "multi_agent",
  "goals",
  "hooks",
  "code_mode_host",
  "memories",
  "skill_search",
  "tool_suggest",
  "view_image",
  "sleep_tool"
];

// Escapes a value as a single-line TOML basic string.
function tomlString(value) {
  return (
    '"' +
    String(value).replace(/["\\\u0000-\u001f\u007f]/g, (ch) => {
      if (ch === '"') return '\\"';
      if (ch === "\\") return "\\\\";
      if (ch === "\b") return "\\b";
      if (ch === "\t") return "\\t";
      if (ch === "\n") return "\\n";
      if (ch === "\f") return "\\f";
      if (ch === "\r") return "\\r";
      return "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0");
    }) +
    '"'
  );
}

// Bare TOML keys may contain letters, digits, _ and -; anything else is quoted.
function tomlKey(key) {
  return /^[A-Za-z0-9_-]+$/.test(key) ? key : tomlString(key);
}

/**
 * Builds the config.toml for the panel's private CODEX_HOME. `server` is the
 * one MCP server Codex may reach: {url, tokenEnvVar, headers} for the panel's
 * loopback HTTP endpoint (the token itself is never written, only the name of
 * the environment variable the panel sets), or {command, args} for the WSL
 * installer's stdio server.
 */
export function codexConfigToml(server) {
  if (typeof server !== "object" || server === null)
    throw new Error("codexConfigToml needs an MCP server.");
  const http = typeof server.url === "string";
  if (http) {
    if (typeof server.tokenEnvVar !== "string" || server.tokenEnvVar === "")
      throw new Error("codexConfigToml needs a token environment variable name.");
    if (server.headers !== undefined) {
      if (typeof server.headers !== "object" || server.headers === null)
        throw new Error("codexConfigToml headers must be an object.");
      for (const value of Object.values(server.headers))
        if (typeof value !== "string")
          throw new Error("codexConfigToml header values must be strings.");
    }
  } else {
    if (typeof server.command !== "string" || server.command === "")
      throw new Error("codexConfigToml needs a command.");
    if (!Array.isArray(server.args) || server.args.some((arg) => typeof arg !== "string"))
      throw new Error("codexConfigToml needs a string array of args.");
  }
  const lines = [
    'forced_login_method = "chatgpt"',
    'approval_policy = "never"',
    'sandbox_mode = "read-only"',
    'web_search = "disabled"',
    "project_doc_max_bytes = 0",
    "check_for_update_on_startup = false",
    "include_permissions_instructions = false",
    "include_environment_context = false",
    "include_collaboration_mode_instructions = false",
    "include_apps_instructions = false",
    "mcp_optional_startup_grace_ms = 10000",
    "",
    "[agents]",
    "enabled = false",
    "",
    "[analytics]",
    "enabled = false",
    "",
    "[skills]",
    "include_instructions = false",
    "",
    "[skills.bundled]",
    "enabled = false",
    "",
    "[tools.experimental_request_user_input]",
    "enabled = false",
    "",
    "[features]"
  ];
  for (const feature of FEATURES_OFF) lines.push(feature + " = false");
  lines.push(
    "",
    "[features.code_mode]",
    "# Newer models only see tools of the namespaces named here; without this",
    "# setting they never see the motion-mcp tools at all.",
    'direct_only_tool_namespaces = ["mcp__motion_mcp"]',
    "",
    "[mcp_servers.motion-mcp]",
    'default_tools_approval_mode = "approve"',
    "tool_timeout_sec = 7200",
    "# Codex shortens tool input schemas to its default size limit; the plan",
    "# schema is larger, so without this setting plans arrive truncated.",
    "tool_input_schema_max_bytes = 200000"
  );
  if (http) {
    lines.push(
      "url = " + tomlString(server.url),
      // Only the variable name is written; the panel sets the token itself
      // in the environment when it starts Codex.
      "bearer_token_env_var = " + tomlString(server.tokenEnvVar)
    );
    const headers = server.headers ?? {};
    const names = Object.keys(headers);
    if (names.length > 0) {
      lines.push("", "[mcp_servers.motion-mcp.http_headers]");
      for (const name of names) lines.push(tomlKey(name) + " = " + tomlString(headers[name]));
    }
  } else {
    lines.push(
      "command = " + tomlString(server.command),
      "args = [" + server.args.map((arg) => tomlString(arg)).join(", ") + "]"
    );
  }
  return lines.join("\n") + "\n";
}

/**
 * Assembles the agent.json fields from what the installer found in WSL.
 * Claude Code and Codex are independent: either alone gives a config, and
 * workdir is always present. Returns null when neither was found.
 */
export function buildPanelAgentConfig({ claude, mcpConfig, codex, codexHome, workdir }) {
  if (claude !== null && mcpConfig === null)
    throw new Error("mcpConfig is required when Claude Code was found.");
  if (codex !== null && codexHome === null)
    throw new Error("codexHome is required when Codex was found.");
  if (claude === null && codex === null) return null;
  const config = { workdir };
  if (claude !== null) {
    config.claude = claude;
    config.mcpConfig = mcpConfig;
  }
  if (codex !== null) {
    config.codex = codex;
    config.codexHome = codexHome;
  }
  return config;
}

/** The installer's closing line: what was found in WSL, in plain words. */
export function panelAgentMessage(agent) {
  if (agent === null)
    return "Neither Claude Code nor Codex was found in WSL; the panel will use the API-key backend only.\n";
  const found = [];
  const missing = [];
  if (typeof agent.claude === "string") found.push("Claude Code");
  else missing.push("Claude Code");
  if (typeof agent.codex === "string") found.push("Codex");
  else missing.push("Codex");
  if (missing.length === 0) return "Found " + found.join(" and ") + " in WSL.\n";
  return "Found " + found.join(" and ") + " in WSL; " + missing.join(" and ") + " was not found.\n";
}
