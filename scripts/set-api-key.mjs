// npm run panel:api-key: store a provider API key for the panel's in-process
// API-key backend (%APPDATA%\ae-motion-agent\api-key.json on Windows).
// Reads the key from stdin without echo; prints only where it was saved, the
// provider label and the model.
// npm run panel:api-key -- --remove deletes the key file.
import { rmSync } from "node:fs";
import { createInterface } from "node:readline";
import { resolveKeyFile, writeKeyFileAtomically } from "./lib/api-key-path.mjs";
import { setupApiKey } from "./lib/api-key-setup.mjs";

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
  process.stdout.write("Removed the panel API key (" + keyFile + ").\n");
  process.exit(0);
}

const keyFile = resolveKeyFileOrExit();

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
    keyFilePath: keyFile,
    writeKeyFile: (text) => writeKeyFileAtomically(text, keyFile)
  });
} catch (error) {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
  process.exitCode = 1;
} finally {
  input.close();
}
