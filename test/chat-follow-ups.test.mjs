import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { addFollowUp, listFollowUps, removeFollowUp } from "../.test-build/server/chat-follow-ups.js";
import { chatPolicyExtensionSource } from "../.test-build/server/chat-policy-extension.js";

test("Pi takes steering at the turn boundary and follow-ups at settlement, with pending rows removable", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "pi-rust-chat-queue-"));
  const previous = process.env.PASEO_PI_CHAT_POLICY_DIR;
  const hooks = new Map();
  const delivered = [];
  try {
    process.env.PASEO_PI_CHAT_POLICY_DIR = directory;
    const file = path.join(directory, "policy.mjs");
    await writeFile(file, chatPolicyExtensionSource);
    const { default: install } = await import(pathToFileURL(file).href);
    install({
      on(name, handler) {
        const handlers = hooks.get(name) ?? [];
        handlers.push(handler);
        hooks.set(name, handlers);
      },
      sendUserMessage(text, { deliverAs }) {
        delivered.push([deliverAs, text]);
      },
      sendMessage(message, { deliverAs }) {
        assert.equal(message.customType, "paseo-pi-steering");
        assert.equal(message.display, false);
        delivered.push([deliverAs, message.content]);
      },
    });
    const emit = (name, event) => hooks.get(name).forEach((handler) => handler(event));

    assert.deepEqual(await addFollowUp(directory, "too early", "steer"), { added: false });
    emit("turn_start");
    await addFollowUp(directory, "after the response", "followUp");
    await addFollowUp(directory, "direct the next step", "steer");
    await addFollowUp(directory, "delete this", "steer");
    const rows = await listFollowUps(directory);
    assert.deepEqual(rows.map(({ delivery }) => delivery), ["followUp", "steer", "steer"]);
    assert.deepEqual(await removeFollowUp(directory, rows[2].id, "steer"), { removed: true });

    emit("turn_end", { outcome: "completed" });
    assert.deepEqual(delivered, [["steer", "direct the next step"]]);
    assert.deepEqual((await listFollowUps(directory)).map(({ text }) => text), ["after the response"]);
    emit("agent_before_settle", { outcome: "completed" });
    assert.deepEqual(delivered, [["steer", "direct the next step"]]);
    assert.deepEqual((await listFollowUps(directory)).map(({ text }) => text), ["after the response"]);

    emit("turn_start");
    emit("turn_end", { outcome: "completed" });
    emit("agent_before_settle", { outcome: "completed" });
    assert.deepEqual(delivered, [["steer", "direct the next step"], ["followUp", "after the response"]]);
    assert.deepEqual(await listFollowUps(directory), []);
  } finally {
    if (previous === undefined) delete process.env.PASEO_PI_CHAT_POLICY_DIR;
    else process.env.PASEO_PI_CHAT_POLICY_DIR = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
