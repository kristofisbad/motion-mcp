export function resolveKeyFile(options?: {
  platform?: string;
  env?: Record<string, string | undefined>;
  home?: string;
}): string;
export function writeKeyFileAtomically(text: string | Uint8Array, keyFile: string): string;
