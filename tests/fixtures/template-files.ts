// The former bundled templates, moved here byte for byte when the bundled set
// was removed: the only templates now are the user's own files, so tests read
// these fixtures instead. loadFixtureTemplates mirrors the old bundled loader:
// every value is validated with templateProblem and drafts stay out unless
// includeDrafts is set.
import { isPlainJson, templateProblem, type TemplateFile } from "@motion-mcp/contracts";
import circle from "./templates/circle.json";
import column from "./templates/column.json";
import fadeOut from "./templates/fade-out.json";
import floatRig from "./templates/float-rig.json";
import grid from "./templates/grid.json";
import logoReveal from "./templates/logo-reveal.json";
import lowerThird from "./templates/lower-third.json";
import popIn from "./templates/pop-in.json";
import row from "./templates/row.json";
import scaleIn from "./templates/scale-in.json";
import scaleOut from "./templates/scale-out.json";
import slideIn from "./templates/slide-in.json";
import slideOut from "./templates/slide-out.json";
import spinLoop from "./templates/spin-loop.json";
import stack from "./templates/stack.json";
import staggerIn from "./templates/stagger-in.json";
import typewriter from "./templates/typewriter.json";

export const TEMPLATE_FIXTURES = [
  { file: "circle.json", value: circle },
  { file: "column.json", value: column },
  { file: "fade-out.json", value: fadeOut },
  { file: "float-rig.json", value: floatRig },
  { file: "grid.json", value: grid },
  { file: "logo-reveal.json", value: logoReveal },
  { file: "lower-third.json", value: lowerThird },
  { file: "pop-in.json", value: popIn },
  { file: "row.json", value: row },
  { file: "scale-in.json", value: scaleIn },
  { file: "scale-out.json", value: scaleOut },
  { file: "slide-in.json", value: slideIn },
  { file: "slide-out.json", value: slideOut },
  { file: "spin-loop.json", value: spinLoop },
  { file: "stack.json", value: stack },
  { file: "stagger-in.json", value: staggerIn },
  { file: "typewriter.json", value: typewriter }
] as const;

export function loadFixtureTemplates(options: { includeDrafts?: boolean } = {}): TemplateFile[] {
  const templates: TemplateFile[] = [];
  for (const source of TEMPLATE_FIXTURES) {
    if (!isPlainJson(source.value)) continue;
    if (templateProblem(source.value) !== undefined) continue;
    const template = source.value as TemplateFile;
    if (template.status === "draft" && options.includeDrafts !== true) continue;
    templates.push(template);
  }
  return templates;
}
