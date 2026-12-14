// npm run settings -- expressions on|off: enable or disable AI-written
// expressions (setExpression, D15). With no arguments prints the current state.
// Restart the MCP client (or the panel chat) afterwards.
import {
  expressionsOn,
  migrateSettingsFile,
  readSettings,
  resolveSettingsFile,
  writeSettingsFile
} from "./settings-path.mjs";

const [name, value] = process.argv.slice(2);
if (name !== undefined && (name !== "expressions" || (value !== "on" && value !== "off"))) {
  process.stderr.write("Usage: npm run settings -- expressions on|off\n");
  process.exit(1);
}

let settingsFile;
try {
  settingsFile = resolveSettingsFile();
} catch (error) {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
  process.exit(1);
}

migrateSettingsFile(settingsFile);

if (name === undefined) {
  process.stdout.write(
    "expressions: " +
      (expressionsOn(process.env, settingsFile) ? "on" : "off") +
      " (" +
      settingsFile +
      ")\n"
  );
  process.exit(0);
}

const settings = { ...readSettings(settingsFile), expressions: value === "on" };
writeSettingsFile(settings, settingsFile);
process.stdout.write(
  "expressions: " + value + " (" + settingsFile + "). Restart the MCP server or panel chat.\n"
);
