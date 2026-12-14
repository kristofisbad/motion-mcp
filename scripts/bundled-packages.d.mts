export interface BundleTarget {
  name: string;
  entry: string;
  outfile: string;
  platform: "node" | "browser";
  target: string;
  format: "esm" | "cjs" | "iife";
  loader?: Record<string, string>;
  legalComments?: "linked" | "none" | "inline" | "external" | "eof";
}
export interface BundledPackage {
  name: string;
  version: string;
  license: string | undefined;
  licenseFile: string | undefined;
}
export const BUNDLE_TARGETS: BundleTarget[];
export const ALLOWED_LICENSES: string[];
export function bundledPackages(
  root: string,
  metafiles: { inputs: Record<string, unknown> }[]
): Promise<BundledPackage[]>;
export function collectBundledPackages(root: string): Promise<BundledPackage[]>;
