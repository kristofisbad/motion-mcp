// npm run panel:api-key: store a provider API key for the panel's in-process
// API-key backend (%APPDATA%\ae-motion-agent\api-key.json on Windows).
// Reads the key from stdin without echo; prints only where it was saved, the
// provider label and the model.
// npm run panel:api-key -- --remove deletes the key file.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createInterface } from "node:readline";
import {
  cleanupOldWslKeyFiles,
  currentKeyFile,
  LEGACY_API_KEY_FILE,
  resolveKeyFile,
  WSL_API_KEY_FILE,
  writeKeyFileAtomically
} from "./lib/api-key-path.mjs";
import { setupApiKey } from "./lib/api-key-setup.mjs";
import { parseKeyFile } from "./lib/api-providers.mjs";

function resolveKeyFileOrExit() {
  try {
    return resolveKeyFile();
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exit(1);
  }
}

if (process.argv.includes("--remove")) {
  const keyFile = resolveKeyFileOrExit();
  rmSync(keyFile, { force: true });
  rmSync(WSL_API_KEY_FILE, { force: true });
  rmSync(LEGACY_API_KEY_FILE, { force: true });
  process.stdout.write("Removed the panel API key (" + keyFile + ").\n");
  process.exit(0);
}

const keyFile = resolveKeyFileOrExit();

// One-time fallback: if no Windows key file exists yet, offer to keep a valid
// key from the old WSL location (~/.config/ae-motion-agent/api-key.json).
let fallbackKeyConfig = null;
if (!existsSync(keyFile)) {
  const oldFile = currentKeyFile();
  if (oldFile !== keyFile && existsSync(oldFile)) {
    try {
      fallbackKeyConfig = parseKeyFile(readFileSync(oldFile, "utf8"));
    } catch {
      fallbackKeyConfig = null;
    }
  }
}

const input = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
let hidden = false;
const defaultWrite = input._writeToOutput.bind(input);
// Hide typed or pasted characters while reading the API key.
input._writeToOutput = (chunk) => {
  if (!hidden) defaultWrite(chunk);
};

const ask = (question) =>
  new Promise((resolve) => {
    input.question(question, (answer) => resolve(answer));
  });

const askHidden = (question) =>
  new Promise((resolve) => {
    process.stdout.write(question);
    hidden = true;
    input.once("line", (line) => {
      hidden = false;
      process.stdout.write("\n");
      resolve(line);
    });
  });

try {
  let removedOldFiles = false;
  await setupApiKey({
    ask,
    askHidden,
    print: (text) => process.stdout.write(text),
    fetch: globalThis.fetch,
    keyFilePath: keyFile,
    fallbackKeyConfig,
    writeKeyFile(text) {
      const saved = writeKeyFileAtomically(text, keyFile, null);
      removedOldFiles = cleanupOldWslKeyFiles(keyFile);
      return saved;
    }
  });
  if (removedOldFiles) {
    process.stdout.write("Removed the old WSL key file so only one copy remains.\n");
  }
} catch (error) {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
  process.exitCode = 1;
} finally {
  input.close();
}
