// Field report 2: while a host call runs, the panel keeps
// <tmpdir>/motion-mcp-busy.json so a one-off JSX runner can wait instead of
// timing out. This module is the flag's counter and file content; the panel
// (ui/index.ts) injects the CEP Node writers. Best effort only: a writer
// failure never affects the host call, the file never carries request
// content, and overlapping calls keep the file until the last one settles.
export interface BusyFlag {
  begin(action: string): void;
  end(): void;
}
export function createBusyFlag(
  write: (text: string) => void,
  remove: () => void,
  pid: () => number,
  now: () => number = Date.now
): BusyFlag {
  let inFlight = 0;
  return {
    begin(action: string): void {
      inFlight += 1;
      try {
        write(JSON.stringify({ pid: pid(), since: now(), action }) + "\n");
      } catch {
        // Best effort: the host call must never fail over the flag.
      }
    },
    end(): void {
      if (inFlight > 0) inFlight -= 1;
      if (inFlight > 0) return;
      try {
        remove();
      } catch {
        // Best effort: a leftover flag names a finished call.
      }
    }
  };
}
