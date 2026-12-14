// Interactive API-key setup flow (Stage 18, D37), separated from terminal
// stdio so unit tests can drive it with scripted answers and a fake fetch.
import { API_KEY_FILE } from "./api-key-path.mjs";
import {
  PROVIDERS,
  fetchModels,
  normalizeBaseUrl,
  serializeKeyFile,
  validKey,
  validModelId
} from "./api-providers.mjs";

// Mirrors PANEL_MODELS in apps/ae-panel/src/agent/runner.ts (plain .mjs cannot
// import the TypeScript module directly).
const ANTHROPIC_MODELS = [
  "claude-fable-5-1",
  "claude-opus-5-5",
  "claude-sonnet-5-5",
  "claude-haiku-5-5"
];
const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-5";
const IMAGE_OVERRIDE_PROVIDERS = new Set(["custom", "ollama", "lmstudio"]);

async function chooseProvider(ask, print) {
  const ids = Object.keys(PROVIDERS);
  for (let i = 0; i < ids.length; i++) {
    print(`${i + 1}. ${PROVIDERS[ids[i]].label}\n`);
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const answer = (await ask(`Choose a provider (1-${ids.length}): `)).trim();
    const index = /^\d+$/.test(answer) ? Number(answer) - 1 : -1;
    if (index >= 0 && index < ids.length) return ids[index];
    print(`Enter a number from 1 to ${ids.length}.\n`);
  }
  throw new Error("Too many invalid provider choices. Nothing was saved.");
}

async function askBaseUrl(ask, print) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const raw = await ask("Base URL (https://..., or http://127.0.0.1:... for local): ");
    try {
      return normalizeBaseUrl(raw);
    } catch (error) {
      print((error instanceof Error ? error.message : String(error)) + "\n");
    }
  }
  throw new Error("Invalid base URL. Nothing was saved.");
}

async function askNumberedModel(ask, print, models, prompt, defaultModel = null) {
  for (let i = 0; i < models.length; i++) {
    print(`${i + 1}. ${models[i]}\n`);
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const answer = (await ask(prompt)).trim();
    if (defaultModel !== null && answer === "") return defaultModel;
    if (/^\d+$/.test(answer)) {
      const index = Number(answer) - 1;
      if (index >= 0 && index < models.length) return models[index];
      print(`Enter a number from 1 to ${models.length}.\n`);
      continue;
    }
    if (validModelId(answer)) return answer;
    throw new Error("That does not look like a valid model id. Nothing was saved.");
  }
  throw new Error("Too many invalid model choices. Nothing was saved.");
}

async function chooseAnthropicModel(ask, print) {
  return askNumberedModel(
    ask,
    print,
    ANTHROPIC_MODELS,
    `Choose a model (1-${ANTHROPIC_MODELS.length}, Enter for ${DEFAULT_ANTHROPIC_MODEL}): `,
    DEFAULT_ANTHROPIC_MODEL
  );
}

async function chooseFetchedModel(ask, print, fetch, baseUrl, key, provider) {
  let models = [];
  try {
    models = await fetchModels({ fetch, baseUrl, key, provider });
  } catch (error) {
    print((error instanceof Error ? error.message : String(error)) + "\n");
  }
  if (models.length > 0) {
    return askNumberedModel(
      ask,
      print,
      models,
      `Choose a model (1-${models.length}) or type a model id: `
    );
  }
  const answer = (await ask("Type a model id: ")).trim();
  if (validModelId(answer)) return answer;
  throw new Error("That does not look like a valid model id. Nothing was saved.");
}

export async function setupApiKey({
  ask,
  askHidden,
  print,
  fetch,
  writeKeyFile,
  keyFilePath = API_KEY_FILE,
  fallbackKeyConfig = null
}) {
  if (fallbackKeyConfig !== null) {
    const label = fallbackKeyConfig.label;
    const modelNote = fallbackKeyConfig.model ? `, ${fallbackKeyConfig.model}` : "";
    print(`Found an existing ${label} key in WSL${modelNote}.\n`);
    const keep = (
      await ask("Keep the current key and copy it to the Windows folder? [Y/n] ")
    ).trim();
    if (keep === "" || /^y(es)?$/i.test(keep)) {
      const preset = PROVIDERS[fallbackKeyConfig.provider];
      const images =
        fallbackKeyConfig.images !== preset.images ? fallbackKeyConfig.images : undefined;
      const serialized = serializeKeyFile({
        provider: fallbackKeyConfig.provider,
        baseUrl: fallbackKeyConfig.baseUrl,
        key: fallbackKeyConfig.key,
        model: fallbackKeyConfig.model,
        images
      });
      const savedPath = (await writeKeyFile(serialized)) || keyFilePath;
      print(
        `Saved to ${savedPath} (${label}, ${fallbackKeyConfig.model ?? "default"}, readable only by you).\n`
      );
      return {
        provider: fallbackKeyConfig.provider,
        baseUrl: fallbackKeyConfig.baseUrl,
        model: fallbackKeyConfig.model,
        images,
        savedPath
      };
    }
  }
  const provider = await chooseProvider(ask, print);
  const preset = PROVIDERS[provider];
  const baseUrl = preset.baseUrl ?? (await askBaseUrl(ask, print));
  const keyPrompt = preset.keyOptional
    ? `Paste the ${preset.label} API key and press Enter (Enter for none): `
    : `Paste the ${preset.label} API key and press Enter: `;
  const key = (await askHidden(keyPrompt)).trim();
  if (!validKey(provider, key)) {
    throw new Error(`That does not look like a valid ${preset.label} API key. Nothing was saved.`);
  }
  const model =
    provider === "anthropic"
      ? await chooseAnthropicModel(ask, print)
      : await chooseFetchedModel(ask, print, fetch, baseUrl, key, provider);
  let images;
  if (IMAGE_OVERRIDE_PROVIDERS.has(provider)) {
    const answer = (await ask("Can this model see images? [y/N] ")).trim();
    const canSeeImages = /^y(es)?$/i.test(answer);
    if (canSeeImages !== preset.images) images = canSeeImages;
  }
  const serialized = serializeKeyFile({ provider, baseUrl, key, model, images });
  const savedPath = (await writeKeyFile(serialized)) || keyFilePath;
  print(`Saved to ${savedPath} (${preset.label}, ${model}, readable only by you).\n`);
  return { provider, baseUrl, model, images, savedPath };
}
