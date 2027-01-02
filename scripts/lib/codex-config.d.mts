export interface CodexMcpHttpServer {
  url: string;
  /** Name of the environment variable holding the bearer token; never the token itself. */
  tokenEnvVar: string;
  headers?: Record<string, string>;
}
export function codexConfigToml(server: CodexMcpHttpServer): string;
