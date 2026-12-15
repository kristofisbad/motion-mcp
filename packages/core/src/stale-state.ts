// Parse opaque revision strings (r1-<nonce1>_<nonce2>_<epoch>_<nativeRev>_<serial>_<target>_<hash>)
// from apps/ae-panel/jsx/batch.jsx without changing the format, so STALE_STATE
// names which part changed.
export interface RevisionParts {
  session: string;
  nativeRevision: string;
  mutationSerial: string;
  target: string;
  signature: string;
}

export function parseRevision(revision: string): RevisionParts | null {
  if (!revision.startsWith("r1-")) return null;
  const parts = revision.split("_");
  if (parts.length !== 7) return null;
  return {
    session: parts[0] + "_" + parts[1] + "_" + parts[2],
    nativeRevision: parts[3]!,
    mutationSerial: parts[4]!,
    target: parts[5]!,
    signature: parts[6]!
  };
}

export const PROJECT_REVISION_FOR_COMP_MESSAGE =
  "That is the project revision; comp plans need the comp's revision from createdCompRevisions or ae_inspect_comp.";

export function isProjectRevision(revision: string): boolean {
  const parsed = parseRevision(revision);
  if (parsed) return parsed.target === "p";
  return /^r1-[A-Za-z0-9_-]+_p$/.test(revision);
}

export function isProjectRevisionForComp(expected: string, actual: string | undefined): boolean {
  if (actual === undefined) return false;
  const exp = parseRevision(expected);
  const act = parseRevision(actual);
  if (exp && act) return exp.target === "p" && act.target !== "p";
  return isProjectRevision(expected) && !isProjectRevision(actual);
}

export function describeRevisionMismatch(
  expected: string,
  actual: string | undefined
): string | null {
  if (actual === undefined) return null;
  const exp = parseRevision(expected);
  const act = parseRevision(actual);
  if (!exp || !act) return null;
  const reasons: string[] = [];
  if (exp.session !== act.session) reasons.push("host session (AE or panel restarted)");
  if (exp.nativeRevision !== act.nativeRevision)
    reasons.push(
      "native project revision (anything changed the project, including another plan or a user edit)"
    );
  if (exp.mutationSerial !== act.mutationSerial) reasons.push("our mutation serial");
  if (exp.target !== act.target) reasons.push("target comp/project");
  if (exp.signature !== act.signature)
    reasons.push(
      act.target === "p"
        ? "project item count/active item signature"
        : "the comp's layer set/settings signature"
    );
  if (reasons.length === 0) return null;
  return reasons.join("; ");
}
