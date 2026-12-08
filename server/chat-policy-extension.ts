import { PI_BASIC_TOOL_NAMES, PI_PERMISSION_MODES } from "../shared/contracts";
import { FOLLOW_UP_DIR, FOLLOW_UP_ID_PATTERN, FOLLOW_UP_TURN, STEERING_DIR } from "../shared/chat-follow-ups";

// The launch wrap also sees helper processes belonging to the session. Only Pi RPC receives the extension.
export const chatPolicyLauncherSource = `
import { spawn } from "node:child_process";
const [extension, directory, defaultPermission, command, ...args] = process.argv.slice(2);
const piRpc = args.some((arg, index) => arg === "--mode=rpc" || (arg === "--mode" && args[index + 1] === "rpc"));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
if (piRpc) {
  env.PASEO_PI_CHAT_POLICY_DIR = directory;
  env.PASEO_PI_CHAT_PERMISSION = defaultPermission;
}
const child = spawn(command, piRpc ? [...args, "--extension", extension] : args, { env, stdio: "inherit", windowsHide: true });
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => child.kill(signal));
}
child.once("error", (error) => {
  process.stderr.write(error.message + "\\n");
  process.exitCode = 1;
});
child.once("exit", (code) => { process.exitCode = code ?? 1; });
`;

// This module runs in Pi's extension host, with the same on-disk state throughout the session.
export const chatPolicyExtensionSource = `
import { readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const directory = process.env.PASEO_PI_CHAT_POLICY_DIR;
const basicTools = ${JSON.stringify(PI_BASIC_TOOL_NAMES)};
const permissionModes = new Set(${JSON.stringify(PI_PERMISSION_MODES)});
const readOnlyTools = new Set(["read", "grep", "find", "ls"]);
const followUpDirectory = join(directory, ${JSON.stringify(FOLLOW_UP_DIR)});
const steeringDirectory = join(directory, ${JSON.stringify(STEERING_DIR)});
const followUpTurnFile = join(directory, ${JSON.stringify(FOLLOW_UP_TURN)});
const followUpId = ${FOLLOW_UP_ID_PATTERN};

export default function paseoChatPolicy(pi) {
  const overridesFile = join(directory, "policy.json");
  const defaultsFile = join(directory, "defaults.json");
  let baseline;
  let overrides = {};
  let mode = "auto";
  const configuredMode = process.env.PASEO_PI_CHAT_PERMISSION ?? "auto";
  let lastSnapshot = "";

  function updateLoadout() {
    const available = pi.getAllTools().filter((tool) => tool.exposure !== "hidden");
    const availableNames = new Set(available.map(({ name }) => name));
    const active = new Set(pi.getActiveTools());
    baseline ??= active;
    const defaults = basicTools.filter((name) => availableNames.has(name));
    const selected = defaults.filter((name) => baseline.has(name));
    const snapshot = JSON.stringify({ available: defaults, selected, permissionMode: configuredMode });
    if (snapshot !== lastSnapshot) {
      try {
        writeFileSync(defaultsFile + ".tmp", snapshot, { mode: 0o600 });
        renameSync(defaultsFile + ".tmp", defaultsFile);
        lastSnapshot = snapshot;
      } catch {
        // The existing turn can finish while Paseo reloads the plugin.
      }
    }

    let next;
    try {
      next = JSON.parse(readFileSync(overridesFile, "utf8"));
    } catch {
      // Keep the last accepted policy if the file is unavailable.
      return;
    }
    const tools = next.tools ?? {};
    const touched = new Set([...Object.keys(overrides), ...Object.keys(tools)]);
    if (touched.size > 0) {
      const loadout = new Set(active);
      for (const name of touched) {
        if (!basicTools.includes(name) || !availableNames.has(name)) continue;
        if (tools[name] ?? baseline.has(name)) loadout.add(name);
        else loadout.delete(name);
      }
      if (loadout.size !== active.size || [...loadout].some((name) => !active.has(name))) {
        pi.setActiveTools([...loadout]);
      }
    }
    overrides = tools;
    mode = permissionModes.has(next.permissionMode) ? next.permissionMode : configuredMode;
  }

  pi.on("session_start", updateLoadout);
  pi.on("before_agent_start", updateLoadout);

  let acceptingFollowUps = false;
  let followUpTurn = 0;
  function openFollowUps() {
    if (acceptingFollowUps) return;
    const token = Date.now() + ":" + ++followUpTurn;
    writeFileSync(followUpTurnFile + ".tmp", token, { mode: 0o600 });
    renameSync(followUpTurnFile + ".tmp", followUpTurnFile);
    acceptingFollowUps = true;
  }

  function closeFollowUps() {
    if (!acceptingFollowUps) return;
    acceptingFollowUps = false;
    try {
      unlinkSync(followUpTurnFile);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }

  let steeringHandedOff = false;
  function startTurn() {
    steeringHandedOff = false;
    openFollowUps();
  }

  pi.on("before_agent_start", startTurn);
  pi.on("turn_start", startTurn);
  pi.on("agent_settled", closeFollowUps);
  function deliverNext(queue, delivery) {
    let files;
    try {
      files = readdirSync(queue).sort();
    } catch (error) {
      if (error.code === "ENOENT") return false;
      throw error;
    }
    // Leave later messages on disk so the user can still delete them.
    for (const file of files) {
      if (!file.endsWith(".json") || !followUpId.test(file.slice(0, -5))) continue;
      const path = join(queue, file);
      let text;
      try {
        ({ text } = JSON.parse(readFileSync(path, "utf8")));
        unlinkSync(path);
      } catch (error) {
        if (error.code === "ENOENT") continue;
        throw error;
      }
      if (delivery === "steer") {
        // Pi forwards custom messages to the model as user input. The custom type lets
        // Paseo display this one as part of the current reply, including on replay.
        pi.sendMessage({ customType: "paseo-pi-steering", content: text, display: false }, { deliverAs: "steer" });
      } else {
        pi.sendUserMessage(text, { deliverAs: "followUp" });
      }
      return true;
    }
    return false;
  }

  pi.on("turn_end", (event) => {
    if (event.outcome === "completed") steeringHandedOff = deliverNext(steeringDirectory, "steer");
  });
  pi.on("agent_before_settle", (event) => {
    closeFollowUps();
    if (event.outcome !== "completed" || steeringHandedOff) return;
    // Catch steering admitted between the final turn boundary and closing admission.
    if (!deliverNext(steeringDirectory, "steer")) deliverNext(followUpDirectory, "followUp");
  });

  pi.on("tool_call", async (event, ctx) => {
    if (Object.hasOwn(overrides, event.toolName) && overrides[event.toolName] === false) {
      return { block: true, reason: "The tool is disabled in this Paseo chat" };
    }
    if (mode === "bypass") return;
    try {
      if (mode === "auto") {
        const tool = pi.getAllTools().find(({ name }) => name === event.toolName);
        if (tool?.annotations?.readOnlyHint === true ||
            (tool?.sourceInfo?.source === "builtin" && readOnlyTools.has(event.toolName))) return;
      }
      if (await ctx.ui.confirm("Allow Pi tool " + event.toolName + "?", JSON.stringify(event.input), { signal: ctx.signal })) return;
    } catch {}
    return { block: true, reason: "Tool call was denied" };
  });
}
`;
