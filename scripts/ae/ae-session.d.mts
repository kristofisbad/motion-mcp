export interface AeTemp {
  /** The temp folder; `windows` is the same path with forward slashes. */
  folder: string;
  windows: string;
  leaseRoot?: string;
  legacyRoot?: string;
}
export interface AeLeaseOwner {
  requestId: string;
  workspace: string;
  label: string;
}
export interface AeSession {
  temp: AeTemp;
  readonly owner: Readonly<AeLeaseOwner>;
  markLaunched(): void;
  confirmComplete(): void;
  readonly canClean: boolean;
}
export function windowsTemp(useOverride?: boolean): AeTemp;
export function acquireAeLease(
  temp: string,
  owner: AeLeaseOwner,
  legacyRoot?: string
): Promise<(() => Promise<void>) | undefined>;
export function withAeSession<T>(
  label: string,
  run: (session: AeSession) => Promise<T>,
  temp?: AeTemp
): Promise<T>;
export const SUPPORTED_AE: string[];
export function requireRunningAe(): { year: string; pid: number };
