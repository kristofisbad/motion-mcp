// Bundled templates (Stage 3): static JSON imports so esbuild inlines them into
// the server, panel and test bundles. Each id equals its file name; a unit test
// guards both that and templateProblem on every file.
import circle from "./circle.json";
import column from "./column.json";
import fadeOut from "./fade-out.json";
import floatRig from "./float-rig.json";
import grid from "./grid.json";
import logoReveal from "./logo-reveal.json";
import lowerThird from "./lower-third.json";
import popIn from "./pop-in.json";
import row from "./row.json";
import scaleIn from "./scale-in.json";
import scaleOut from "./scale-out.json";
import slideIn from "./slide-in.json";
import slideOut from "./slide-out.json";
import spinLoop from "./spin-loop.json";
import stack from "./stack.json";
import staggerIn from "./stagger-in.json";
import typewriter from "./typewriter.json";

export const BUNDLED_TEMPLATE_SOURCES = [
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
