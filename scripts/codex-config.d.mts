export interface CodexMcpHttpServer {
  url: string;
  /** Name of the environment variable holding the bearer token; never the token itself. */
  tokenEnvVar: string;
  headers?: Record<string, string>;
}
export interface CodexMcpCommandServer {
  command: string;
  args: string[];
}
export function codexConfigToml(server: CodexMcpHttpServer | CodexMcpCommandServer): string;
export interface PanelAgentFindings {
  claude: string | null;
  mcpConfig: string | null;
  codex: string | null;
  codexHome: string | null;
  workdir: string;
}
export interface PanelAgentConfig {
  claude?: string;
  mcpConfig?: string;
  codex?: string;
  codexHome?: string;
  workdir: string;
}
export function buildPanelAgentConfig(findings: PanelAgentFindings): PanelAgentConfig | null;
export function panelAgentMessage(agent: PanelAgentConfig | null): string;
