import type { OwnerActionBundle } from "@motion-mcp/contracts";

export function loadOwnerActionBundles(
  root: string,
  bundles: readonly OwnerActionBundle[],
  options?: { sync?: boolean }
): Promise<string>;

export function checkOwnerActionCollisions(
  hostText: string,
  batchText: string,
  bundleEntries: readonly { id: string; source: string }[]
): void;

export function copyOwnerActionFfx(
  root: string,
  bundles: readonly OwnerActionBundle[],
  destDir: string,
  options?: { sync?: boolean }
): Promise<void>;
