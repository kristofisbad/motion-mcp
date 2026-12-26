// The panel's connection log: one timestamped line per connection event in
// <per-user data folder>/logs/connection.log, so a loss has a cause after the
// panel's memory is gone. Best effort only: a write failure never affects the
// connection, and no tokens or project names are ever logged — event text is
// reduced to one line of safe characters. The file is capped at about
// CONNECTION_LOG_MAX_BYTES; past the cap the newest half is kept.
export const CONNECTION_LOG_MAX_BYTES = 200_000;

export interface ConnectionLogFs {
  append(file: string, text: string): void;
  read(file: string): string;
  write(file: string, text: string): void;
  size(file: string): number;
}

export interface ConnectionLog {
  log(event: string): void;
}

// One line of log-safe text: no control characters (a close reason must not
// forge extra lines), capped so one event cannot flood the file.
export function sanitizeDetail(text: string, max = 120): string {
  return text.replace(/[\x00-\x1f\x7f]/g, " ").slice(0, max);
}

export function createConnectionLog(deps: {
  file: string;
  fs: ConnectionLogFs;
  now?: () => number;
  maxBytes?: number;
}): ConnectionLog {
  const now = deps.now ?? Date.now;
  const maxBytes = deps.maxBytes ?? CONNECTION_LOG_MAX_BYTES;
  return {
    log(event: string): void {
      const line = new Date(now()).toISOString() + " " + sanitizeDetail(event, 200) + "\n";
      try {
        let size = 0;
        try {
          size = deps.fs.size(deps.file);
        } catch {
          // No file yet.
        }
        if (size + line.length > maxBytes) {
          let text = "";
          try {
            text = deps.fs.read(deps.file);
          } catch {
            text = "";
          }
          // Keep the newest half, starting on a line boundary.
          const keepFrom = Math.max(0, text.length - Math.floor(maxBytes / 2));
          const newline = text.indexOf("\n", keepFrom);
          deps.fs.write(deps.file, newline === -1 ? text.slice(keepFrom) : text.slice(newline + 1));
        }
        deps.fs.append(deps.file, line);
      } catch {
        // Best effort: the connection must never fail over the log.
      }
    }
  };
}
