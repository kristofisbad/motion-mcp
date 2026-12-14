// npm run panel:api-key: store a provider API key for the panel's API-key
// backend. Reads the key from stdin without echo; prints only where it was
// saved, the provider label and the model.
// npm run panel:api-key -- --remove deletes both the current and legacy files.
import { rmSync } from "node:fs";
import { createInterface } from "node:readline";
import { API_KEY_FILE, LEGACY_API_KEY_FILE, writeKeyFileAtomically } from "./api-key-path.mjs";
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
      return writeKeyFileAtomically(text);
    }
  });
} catch (error) {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
  process.exitCode = 1;
} finally {
  input.close();
}
