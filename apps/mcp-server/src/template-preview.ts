// The panel's "Preview in AE" (Stage 3): builds one demo comp through the same
// server path the model uses, so a preview proves what a plan will do.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { TemplateFile } from "@motion-mcp/contracts";
import type { PlanHost } from "@motion-mcp/core";
import { createAeMcpServer, type ServerOptions } from "./server";

export interface TemplatePreview {
  compId: number;
  /** Plans applied: one Ctrl+Z each. */
  plans: number;
}
const FPS = 30;
// Tried in turn: a template longer than the comp refuses, then gets more room.
const SECONDS = [4, 15, 60];
const COLORS = ["#2458C6", "#4C7BE0", "#7FA3EE", "#B4C8F6"];

interface Reply {
  status?: string;
  error?: { message?: string } | null;
  revision?: string;
  projectRevision?: string;
  data?: {
    createdRefs?: Record<string, number>;
    createdCompRefs?: Record<string, number>;
    createdCompRevisions?: Record<string, string>;
  } | null;
}

function demoLayers(template: TemplateFile): Record<string, unknown>[] {
  const count = Math.max(template.targets.min, Math.min(template.targets.max, 3));
  const columns = Math.min(count, 5);
  const rows = Math.ceil(count / columns);
  return Array.from({ length: count }, (_, index) => {
    const position = [
      Math.round(960 + ((index % columns) - (columns - 1) / 2) * 340),
      Math.round(540 + (Math.floor(index / columns) - (rows - 1) / 2) * Math.min(240, 900 / rows))
    ];
    if (template.targets.type === "text")
      return {
        op: "createText",
        ref: "layer" + index,
        name: "Text " + (index + 1),
        text: "Text " + (index + 1),
        style: { size: 72, fill: "#17191F", justify: "center" },
        position
      };
    return {
      op: "createShape",
      ref: "layer" + index,
      name: "Card " + (index + 1),
      shape: "rect",
      size: [300, Math.round(Math.min(200, 700 / rows))],
      roundness: 28,
      fill: COLORS[index % COLORS.length],
      position
    };
  });
}

export async function previewTemplate(
  host: PlanHost,
  template: TemplateFile,
  options: Pick<ServerOptions, "toolGate" | "audit"> = {}
): Promise<TemplatePreview> {
  const server = createAeMcpServer(host, {
    ...options,
    templates: [template],
    templateDrafts: true
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "motion-mcp-preview", version: "1" });
  await client.connect(clientSide);
  const call = async (name: string, input: Record<string, unknown>): Promise<Reply> => {
    const reply = await client.callTool({ name, arguments: input }, undefined, {
      timeout: 200_000
    });
    const block = (reply.content as { type: string; text?: string }[])[0];
    const body = JSON.parse(block?.text ?? "{}") as Reply;
    if (reply.isError === true)
      throw new Error(body.error?.message ?? "After Effects refused the preview");
    return body;
  };
  let plans = 0;
  const apply = async (target: Record<string, unknown>, operations: unknown[]): Promise<Reply> => {
    const reply = await call("ae_apply_plan", {
      plan: {
        schemaVersion: 1,
        target,
        intent: "Preview the template " + template.id,
        assumptions: [],
        operations
      }
    });
    plans += 1;
    return reply;
  };
  try {
    const status = await call("ae_status", {});
    const made = await apply({ project: true, expectRevision: status.projectRevision }, [
      {
        op: "createComp",
        ref: "comp",
        name: "Preview: " + template.name,
        size: [1920, 1080],
        frameRate: FPS,
        durationFrames: SECONDS[0]! * FPS,
        background: "#F3F4F7"
      }
    ]);
    const compId = made.data?.createdCompRefs?.comp;
    if (compId === undefined) throw new Error("After Effects did not report the new comp");
    const layers = demoLayers(template);
    const placed = await apply(
      { compId, expectRevision: made.data?.createdCompRevisions?.[String(compId)] },
      layers
    );
    const refs = placed.data?.createdRefs ?? {};
    const use = {
      op: "applyTemplate",
      template: template.id,
      layers: layers.map((layer) => ({ id: refs[layer.ref as string] })),
      ...(template.anchor === "none" ? { frame: 0 } : {})
    };
    let revision = placed.revision;
    for (const [attempt, seconds] of SECONDS.entries()) {
      try {
        if (attempt > 0) {
          // A duration change must be the plan's only operation, and retiming
          // the demo layers must happen before the template apply (an earlier
          // timing change of a target refuses), so the retry takes three plans.
          const longer = await apply({ compId, expectRevision: revision }, [
            { op: "setCompSettings", patch: { durationFrames: seconds * FPS } }
          ]);
          revision = longer.revision;
          const retimed = await apply(
            { compId, expectRevision: revision },
            layers.map((layer) => ({
              op: "setTiming",
              layer: { id: refs[layer.ref as string] },
              timing: { outFrame: seconds * FPS }
            }))
          );
          revision = retimed.revision;
        }
        await apply({ compId, expectRevision: revision }, [use]);
        return { compId, plans };
      } catch (error) {
        const tooLong =
          error instanceof Error &&
          /(?:past the comp end|before the comp start)/.test(error.message);
        if (!tooLong || attempt === SECONDS.length - 1) throw error;
      }
    }
    throw new Error("The template is longer than " + SECONDS.at(-1) + " seconds");
  } finally {
    await Promise.allSettled([client.close(), server.close()]);
  }
}
