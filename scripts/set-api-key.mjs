// npm run panel:api-key: store a provider API key for the panel's API-key
// backend. Reads the key from stdin without echo; prints only where it was
// saved, the provider label and the model.
// npm run panel:api-key -- --remove deletes both the current and legacy files.
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { createInterface } from "node:readline";
import { API_KEY_FILE, LEGACY_API_KEY_FILE } from "./api-key-path.mjs";
import { setupApiKey } from "./api-key-setup.mjs";

if (process.argv.includes("--remove")) {
  rmSync(API_KEY_FILE, { force: true });
  rmSync(LEGACY_API_KEY_FILE, { force: true });
  process.stdout.write("Removed the panel API key (" + API_KEY_FILE + " and legacy file).\n");
  process.exit(0);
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
  await setupApiKey({
    ask,
    askHidden,
    print: (text) => process.stdout.write(text),
    fetch: globalThis.fetch,
    writeKeyFile(text) {
      mkdirSync(dirname(API_KEY_FILE), { recursive: true, mode: 0o700 });
      writeFileSync(API_KEY_FILE, text, { mode: 0o600 });
      chmodSync(API_KEY_FILE, 0o600);
      rmSync(LEGACY_API_KEY_FILE, { force: true });
      return API_KEY_FILE;
    }
  });
} catch (error) {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
  process.exitCode = 1;
} finally {
  input.close();
}
