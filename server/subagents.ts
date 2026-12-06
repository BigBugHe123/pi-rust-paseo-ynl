import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { subagentCreateRpc, subagentListRpc } from "../shared/subagents";
import { exists, listDir, readText } from "./fsutil";
import { mainCheckoutDir } from "./mcp";
import { agentDir, projectDir } from "./pi";
import { projectTrusted } from "./trust";

const RELATIVE_DIR = path.join("ext", "subagents", "agents");
const BUILT_INS = new Set(["explore", "build", "advisor"]);
type ListedAgent = RpcOutput<typeof subagentListRpc>["agents"][number];

async function projectLayer(cwd: string, relative: string): Promise<string> {
  const local = path.join(projectDir(cwd), relative);
  if (await exists(local)) return local;
  const main = mainCheckoutDir(cwd);
  const shared = main ? path.join(projectDir(main), relative) : null;
  return shared && (await exists(shared)) ? shared : local;
}

function renderAgent(agent: RpcInput<typeof subagentCreateRpc>["agent"]): string {
  const fields = {
    name: agent.name,
    description: agent.description,
    model: agent.model,
    thinking: agent.thinking === "inherit" ? undefined : agent.thinking,
    tools: agent.tools === null ? "all" : agent.tools.join(", "),
    disallowedTools: agent.disallowedTools.length ? agent.disallowedTools.join(", ") : undefined,
    maxTurns: agent.maxTurns,
    systemPromptMode: agent.systemPromptMode,
    exposure: agent.exposure === "inherit" ? undefined : agent.exposure,
  };
  const header = Object.entries(fields).filter(([, value]) => value !== undefined).map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
  return ["---", ...header, "---", "", agent.prompt.trim(), ""].join("\n");
}

function definitionName(filename: string, content: string): string {
  const frontmatter = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1];
  const raw = /^name[ \t]*:[ \t]*([^\r\n]+)$/m.exec(frontmatter ?? "")?.[1]?.trim();
  let name = raw || path.basename(filename, ".md");
  if (raw?.startsWith('"')) {
    try {
      name = JSON.parse(raw) as string;
    } catch {
      name = raw.replace(/^"|"$/g, "");
    }
  } else if (raw?.startsWith("'")) {
    name = raw.replace(/^'|'$/g, "").replace(/''/g, "'");
  } else if (raw) {
    name = raw.split(" #", 1)[0];
  }
  return name.trim().toLowerCase().replace(/[^a-z0-9_-]/gu, "-").replace(/^-+|-+$/g, "");
}

async function readDefinitions(dir: string, source: "global" | "project"): Promise<ListedAgent[]> {
  const agents: ListedAgent[] = [];
  for (const entry of (await listDir(dir)).sort()) {
    if (!entry.endsWith(".md")) continue;
    const file = path.join(dir, entry);
    if (!(await fs.stat(file).catch(() => null))?.isFile()) continue;
    const text = await readText(file);
    if (text === null) continue;
    const name = definitionName(entry, text);
    if (name) agents.push({ name, source, path: file });
  }
  return agents;
}

function globalLayers(): string[] {
  const global = agentDir();
  return [path.join(global, "agents"), path.join(global, RELATIVE_DIR)];
}

function projectLayers(cwd: string): Promise<string[]> {
  return Promise.all([projectLayer(cwd, "agents"), projectLayer(cwd, RELATIVE_DIR)]);
}

export async function listSubagents({ cwd }: RpcInput<typeof subagentListRpc>): Promise<RpcOutput<typeof subagentListRpc>> {
  const trusted = cwd ? projectTrusted(cwd) : null;
  const global = globalLayers();
  const project = cwd && trusted ? await projectLayers(cwd) : [];
  return { projectTrusted: trusted, agents: await readAgents(global, project) };
}

async function readAgents(global: string[], project: string[]): Promise<ListedAgent[]> {
  const layers = await Promise.all([
    ...global.map((dir) => readDefinitions(dir, "global")),
    ...project.map((dir) => readDefinitions(dir, "project")),
  ]);
  const agents = new Map<string, ListedAgent>();
  for (const name of BUILT_INS) agents.set(name, { name, source: "builtin", path: null });
  for (const layer of layers) {
    for (const agent of layer) agents.set(agent.name, agent);
  }
  return [...agents.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function createSubagent({ scope, cwd, agent }: RpcInput<typeof subagentCreateRpc>): Promise<RpcOutput<typeof subagentCreateRpc>> {
  const global = globalLayers();
  let project: string[] = [];
  if (scope === "project") {
    if (!cwd || !path.isAbsolute(cwd) || !(await fs.stat(cwd).catch(() => null))?.isDirectory()) {
      throw new Error("Choose an existing workspace to create a project subagent.");
    }
    if (!projectTrusted(cwd)) throw new Error("Pi does not trust this workspace. Trust it in Pi before creating project subagents.");
    project = await projectLayers(cwd);
  }
  const duplicate = new Error(`A subagent named "${agent.name}" already exists.`);
  const existing = await readAgents(global, project);
  if (existing.some((definition) => definition.name === agent.name)) {
    throw duplicate;
  }

  const dir = project.at(-1) ?? global[global.length - 1];
  const file = path.join(dir, `${agent.name}.md`);
  const temporary = path.join(dir, `.${randomUUID()}.tmp`);
  await fs.mkdir(dir, { recursive: true });
  try {
    await fs.writeFile(temporary, renderAgent(agent), { flag: "wx" });
    await fs.link(temporary, file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw duplicate;
    throw error;
  } finally {
    await fs.unlink(temporary).catch(() => {});
  }
  return { path: file };
}
