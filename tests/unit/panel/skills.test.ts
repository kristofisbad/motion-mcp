import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  EXAMPLE_SKILL_FILE,
  SKILL_LIMITS,
  enabledSkills,
  ensureSkillsFolder,
  listSkills,
  readSkill,
  setSkillOn
} from "@motion-mcp/core";
import { createAeMcpServer, createToolGate } from "../../../apps/mcp-server/src/server";
import { TOOL_PREFIX, createAgent, type AgentEvent } from "../../../apps/ae-panel/src/agent/runner";
import { FakeAe } from "../../fake-ae/fake-ae";

const md = (name: string, description: string, text = "Rules.") =>
  `---\nname: ${name}\ndescription: ${description}\n---\n${text}\n`;
function sandbox() {
  const root = mkdtempSync(join(tmpdir(), "skills-"));
  const paths = { dir: join(root, "skills"), settings: join(root, "settings.json") };
  mkdirSync(paths.dir);
  return {
    paths,
    put: (file: string, body: string) => writeFileSync(join(paths.dir, file), body),
    done: () => rmSync(root, { recursive: true, force: true })
  };
}

test("skill files need a name, a description and text; the rest are listed with the reason", () => {
  const { paths, put, done } = sandbox();
  try {
    put("a.md", "\uFEFF" + md('"Lower thirds"', "Name bars").replace(/\n/g, "\r\n"));
    put("b.md", "---\nname: Folded\ndescription: >\n  first part\n  second part\n---\nText");
    put("c.md", "No front matter");
    put("d.md", md("No description", ""));
    put("e.md", md("Empty", "Nothing below", ""));
    put("f.md", md("LOWER THIRDS", "Same name"));
    put("g.md", md("Big", "Too big", "x".repeat(SKILL_LIMITS.fileBytes)));
    put("h.md", md("Long", "x".repeat(SKILL_LIMITS.descriptionChars + 1)));
    put("notes.txt", md("Ignored", "Not Markdown"));
    mkdirSync(join(paths.dir, "folder.md"));
    const found = listSkills(paths);
    assert.deepEqual(
      found.map((skill) => [skill.file, skill.on, skill.problem]),
      [
        ["a.md", true, null],
        ["b.md", true, null],
        ["c.md", false, "Name missing"],
        ["d.md", false, "Description missing"],
        ["e.md", false, "No text below the description"],
        ["f.md", false, "Another skill has this name"],
        ["g.md", false, "File over 32 KB"],
        ["h.md", false, "Description over 300 characters"]
      ]
    );
    assert.deepEqual(enabledSkills(paths), [
      { name: "Lower thirds", description: "Name bars" },
      { name: "Folded", description: "first part second part" }
    ]);
    assert.equal(readSkill("lower thirds", paths), "Rules.");
    assert.equal(readSkill("Big", paths), null);
  } finally {
    done();
  }
});

test("at most 20 skills are used", () => {
  const { paths, put, done } = sandbox();
  try {
    for (let i = 10; i < 31; i++) put(`s${i}.md`, md("Skill " + i, "About " + i));
    assert.equal(enabledSkills(paths).length, SKILL_LIMITS.skills);
    assert.equal(listSkills(paths)[20]!.problem, "Over the limit of 20 skills");
  } finally {
    done();
  }
});

test("turning a skill off keeps the other settings and hides it from the model", () => {
  const { paths, put, done } = sandbox();
  try {
    writeFileSync(paths.settings, '{"expressions": true}');
    put("a.md", md("A", "About A"));
    setSkillOn("a.md", false, paths);
    assert.deepEqual(JSON.parse(readFileSync(paths.settings, "utf8")), {
      expressions: true,
      skillsOff: ["a.md"]
    });
    assert.deepEqual(enabledSkills(paths), []);
    assert.equal(readSkill("A", paths), null);
    setSkillOn("a.md", true, paths);
    assert.equal(enabledSkills(paths).length, 1);
  } finally {
    done();
  }
});

test("the folder starts with one valid example, turned off, and is never refilled", () => {
  const { paths, done } = sandbox();
  try {
    rmSync(paths.dir, { recursive: true });
    ensureSkillsFolder(paths);
    const [example] = listSkills(paths);
    assert.deepEqual(
      [example!.file, example!.on, example!.problem],
      [EXAMPLE_SKILL_FILE, false, null]
    );
    rmSync(join(paths.dir, EXAMPLE_SKILL_FILE));
    ensureSkillsFolder(paths);
    assert.deepEqual(listSkills(paths), []);
  } finally {
    done();
  }
});

test("the server offers ae_read_skill only while a skill is on, and answers while AE is busy", async () => {
  const { paths, put, done } = sandbox();
  const gate = createToolGate();
  const connect = async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createAeMcpServer(new FakeAe(), {
      skills: paths,
      toolGate: gate,
      templatePaths: { dir: "/nonexistent/templates" }
    }).connect(serverSide);
    const client = new Client({ name: "test", version: "0" });
    await client.connect(clientSide);
    return client;
  };
  try {
    const empty = await connect();
    assert.ok(!(await empty.listTools()).tools.some((tool) => tool.name === "ae_read_skill"));
    assert.ok(!empty.getInstructions()!.includes("own skills"));

    put("a.md", md("Lower thirds", "Name bars for interviews", "Bar is blue."));
    const client = await connect();
    const tool = (await client.listTools()).tools.find((entry) => entry.name === "ae_read_skill")!;
    assert.match(tool.description!, /- Lower thirds: Name bars for interviews/);
    assert.ok(!tool.description!.includes("Bar is blue"), "the text is read only on demand");
    assert.match(client.getInstructions()!, /own skills: Lower thirds\./);

    assert.equal(await gate.acquire("ae_render_frame"), true);
    const reply = (await client.callTool({
      name: "ae_read_skill",
      arguments: { name: "Lower thirds" }
    })) as { content: { text: string }[] };
    assert.deepEqual(JSON.parse(reply.content[0]!.text), {
      status: "ok",
      name: "Lower thirds",
      skill: "Bar is blue."
    });
    gate.release();
    await assert.rejects(
      client.callTool({ name: "ae_read_skill", arguments: { name: "../settings" } }),
      /No such skill\. Available: Lower thirds/
    );
  } finally {
    done();
  }
});

class FakeChild extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();
  killed = false;
  kill() {
    this.killed = true;
    return true;
  }
}
test("a changed skill set restarts the idle assistant with the same session", async () => {
  const { paths, put, done } = sandbox();
  const children: FakeChild[] = [];
  const calls: string[][] = [];
  const events: AgentEvent[] = [];
  const agent = createAgent(
    { schemaVersion: 1, nativeClaude: "C:\\claude.exe", model: null },
    (event) => events.push(event),
    ((_: string, args: string[]) => {
      calls.push(args);
      children.push(new FakeChild());
      return children[children.length - 1];
    }) as never,
    undefined,
    {
      skills: paths,
      isMcpHttpReady: () => true,
      readToken: () => "f".repeat(64),
      userDataDir: "C:\\data",
      fs: { mkdirSync() {}, writeFileSync() {}, chmodSync() {}, renameSync() {} }
    }
  );
  const reply = async (lines: unknown[]) => {
    for (const line of lines)
      children[children.length - 1]!.stdout.write(JSON.stringify(line) + "\n");
    await new Promise((resolve) => setImmediate(resolve));
  };
  try {
    agent.send("one");
    await reply([
      { type: "system", subtype: "init", session_id: "s1" },
      {
        type: "assistant",
        message: {
          content: [
            {
              type: "tool_use",
              id: "t1",
              name: TOOL_PREFIX + "ae_read_skill",
              input: { name: "Lower thirds" }
            }
          ]
        }
      },
      { type: "result", subtype: "success" }
    ]);
    const start = events.find((event) => event.type === "tool-start");
    assert.equal(start?.type === "tool-start" && start.intent, "Lower thirds");

    agent.send("two");
    assert.equal(children.length, 1, "nothing changed");
    await reply([{ type: "result", subtype: "success" }]);
    put("a.md", md("A", "About A"));
    agent.send("three");
    assert.equal(children.length, 2);
    assert.equal(children[0]!.killed, true);
    assert.deepEqual(calls[1]!.slice(-2), ["--resume", "s1"]);
  } finally {
    agent.dispose();
    done();
  }
});
