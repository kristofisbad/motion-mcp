// Template loading (Stage 3): bundled templates are static JSON imports so
// esbuild inlines them into every bundle; each source is validated with
// templateProblem before it is offered or applied. Drafts stay out unless
// includeDrafts (the developer switch).
import { isPlainJson, templateProblem, type TemplateFile } from "@motion-mcp/contracts";
import { BUNDLED_TEMPLATE_SOURCES } from "../../../templates/index";

export interface TemplateSource {
  file: string;
  value: unknown;
}

export interface LoadTemplatesOptions {
  sources?: readonly TemplateSource[];
  includeDrafts?: boolean;
}

export function loadTemplates(options: LoadTemplatesOptions = {}): TemplateFile[] {
  const sources = options.sources ?? BUNDLED_TEMPLATE_SOURCES;
  const templates: TemplateFile[] = [];
  for (const source of sources) {
    if (!isPlainJson(source.value)) continue;
    if (templateProblem(source.value) !== undefined) continue;
    const template = source.value as TemplateFile;
    if (template.status === "draft" && options.includeDrafts !== true) continue;
    templates.push(template);
  }
  return templates;
}
