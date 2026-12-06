import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pluginSettings } from "../shared/contracts";
import { subagentDefinition } from "../shared/subagents";
import { applySettings } from "../server/pi";
import { createSubagent, listSubagents } from "../server/subagents";

test("creates Pi subagent definitions at global and project scope without replacing a definition", async (t) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "paseo-subagents-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const agentDir = path.join(root, "agent");
  const cwd = path.join(root, "workspace");
  await mkdir(cwd);
  applySettings({ ...pluginSettings.schema.parse({}), agentDir });
  const agent = subagentDefinition.parse({
    name: "reviewer",
    description: "Review: check for \"bugs\" # all types",
    model: "openai/gpt-6.1-sol",
    thinking: "high",
    tools: ["read", "grep"],
    disallowedTools: ["bash"],
    maxTurns: 12,
    systemPromptMode: "replace",
    exposure: "deferred",
    prompt: "Review the change.\n\nReport concrete issues.",
  });
  const global = await createSubagent({ scope: "global", agent });
  assert.equal(global.path, path.join(agentDir, "ext/subagents/agents/reviewer.md"));
  const content = await readFile(global.path, "utf8");
  assert.match(content, /^description: "Review: check for \\"bugs\\" # all types"$/m);
  for (const line of ['model: "openai/gpt-6.1-sol"', 'thinking: "high"', 'tools: "read, grep"', 'disallowedTools: "bash"', "maxTurns: 12", 'systemPromptMode: "replace"', 'exposure: "deferred"', "---\n\nReview the change.\n\nReport concrete issues.\n"]) {
    assert.ok(content.includes(line), line);
  }
  await assert.rejects(createSubagent({ scope: "global", agent: { ...agent, prompt: "Overwrite" } }), /already exists/);
  assert.equal(await readFile(global.path, "utf8"), content);

  const project = await createSubagent({ scope: "project", cwd, agent: { ...agent, name: "project-reviewer", tools: [] } });
  assert.equal(project.path, path.join(cwd, ".pi/ext/subagents/agents/project-reviewer.md"));
  assert.match(await readFile(project.path, "utf8"), /^tools: ""$/m);
  const globalList = await listSubagents({});
  assert.ok(globalList.agents.some((item) => item.source === "builtin" && item.name === "explore"));
  assert.ok(globalList.agents.some((item) => item.source === "global" && item.path === global.path));
  assert.ok(!globalList.agents.some((item) => item.source === "project"));
  const projectList = await listSubagents({ cwd });
  assert.ok(projectList.agents.some((item) => item.source === "project" && item.path === project.path));

  await writeFile(path.join(cwd, ".pi/settings.json"), "{}");
  const untrusted = await listSubagents({ cwd });
  assert.equal(untrusted.projectTrusted, false);
  assert.ok(!untrusted.agents.some((item) => item.source === "project"));
  await assert.rejects(createSubagent({ scope: "project", cwd, agent: { ...agent, name: "untrusted-reviewer" } }), /does not trust/);
  assert.equal(subagentDefinition.safeParse({ ...agent, name: "../invalid" }).success, false);
});
