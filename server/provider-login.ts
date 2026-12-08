import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { randomUUID } from "node:crypto";
import { URL } from "node:url";
import {
  providerLoginEvent,
  providerLoginListRpc,
  type providerLogoutRpc,
  type providerLoginAnswerRpc,
  type providerLoginStartRpc,
  type providerLoginStatusRpc,
} from "../shared/provider-login";
import { loginChatGpt } from "./chatgpt-login";
import { refreshPiModels } from "./default-tools";
import type { PaseoApi } from "./paseo";
import { agentDir } from "./pi";
import { providerLoginCommand, providerLoginExtension } from "./provider-login-extension";
import { requestPiExtension, withPiExtension } from "./rpc";

type Status = RpcOutput<typeof providerLoginStatusRpc>;
type Login = { status: Status; controller: AbortController; answer?: (value: string) => void };
const sessions = new Map<string, Login>();
const ttl = 10 * 60_000;
let activeLogin: Login | undefined;
let signingOut = false;

function updateCallbackFallback(status: Status): void {
  const { prompt, events } = status;
  if (!prompt) return;
  const authorization = events.find((entry) => entry.type === "auth_url");
  const redirect = authorization ? new URL(authorization.url).searchParams.get("redirect_uri") : null;
  const callback = redirect ? URL.parse(redirect) : null;
  prompt.fallback = prompt.secret && !prompt.options.length && prompt.placeholder === redirect &&
    callback?.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(callback.hostname);
}

export async function listProviderLogins(
  _input: RpcInput<typeof providerLoginListRpc>,
): Promise<RpcOutput<typeof providerLoginListRpc>> {
  return withPiExtension(providerLoginCommand, providerLoginExtension, async (rpc) =>
    providerLoginListRpc.output.parse(await requestPiExtension(rpc, providerLoginCommand, { type: "catalog" })),
  );
}

export async function logoutProvider(
  { provider }: RpcInput<typeof providerLogoutRpc>,
  paseo: PaseoApi,
): Promise<RpcOutput<typeof providerLogoutRpc>> {
  if (activeLogin || signingOut) {
    throw new Error("Finish the sign-in or sign-out already in progress first.");
  }
  signingOut = true;
  try {
    await withPiExtension(providerLoginCommand, providerLoginExtension, (rpc) =>
      requestPiExtension(rpc, providerLoginCommand, { type: "logout", provider }),
    );
    return { refreshError: await refreshPiModels(paseo) };
  } finally {
    signingOut = false;
  }
}

export function startProviderLogin({ provider }: RpcInput<typeof providerLoginStartRpc>, paseo: PaseoApi): Status {
  if (activeLogin || signingOut) {
    throw new Error("Finish or cancel the sign-in already in progress first.");
  }
  const id = randomUUID();
  const controller = new AbortController();
  const signal = controller.signal;
  const login: Login = { status: { id, state: "running", events: [], prompt: null }, controller };
  sessions.set(id, login);
  activeLogin = login;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ttl);
  timer.unref();
  const event = (value: unknown) => {
    const parsed = providerLoginEvent.safeParse(value);
    if (parsed.success && !signal.aborted) {
      login.status.events = [...login.status.events.filter((entry) => entry.type !== parsed.data.type), parsed.data];
      if (parsed.data.type === "auth_url") updateCallbackFallback(login.status);
    }
  };
  const clearPrompt = () => {
    login.answer = undefined;
    login.status.prompt = null;
  };
  const run = async () => {
    if (provider === "openai") {
      const device = await withPiExtension(providerLoginCommand, providerLoginExtension, (rpc) =>
        requestPiExtension(rpc, providerLoginCommand, { type: "chatgpt-device" }), signal);
      if (typeof device !== "string") throw new Error("Pi did not return a ChatGPT device ID.");
      return loginChatGpt(agentDir(), device, {
        event,
        clearPrompt,
        prompt: (title, placeholder, accept) => {
          login.answer = accept;
          login.status.prompt = { id: randomUUID(), title, placeholder, secret: true, options: [], fallback: true };
        },
      }, signal);
    }

    await withPiExtension(providerLoginCommand, providerLoginExtension, async (rpc) => {
      rpc.onDialog = (value) => {
        const prompt = String(value.id);
        if (value.method !== "input" && value.method !== "select") {
          rpc.respond(prompt, { cancelled: true });
          return;
        }
        login.answer = (answer) => rpc.respond(prompt, { value: answer });
        login.status.prompt = {
          id: prompt,
          title: String(value.title ?? ""),
          placeholder: typeof value.placeholder === "string" ? value.placeholder : undefined,
          secret: value.secret === true,
          options: Array.isArray(value.options) ? value.options.filter((entry) => typeof entry === "string") : [],
          fallback: false,
        };
        updateCallbackFallback(login.status);
      };
      await requestPiExtension(rpc, providerLoginCommand, { type: "login", provider }, (kind, value) => {
        if (kind === "event") event(value);
        if (kind === "prompt-closed") clearPrompt();
      });
    }, signal);
  };
  void run().then(
    () => {
      void refreshPiModels(paseo);
      if (login.status.state === "running") login.status.state = "done";
    },
    (error: unknown) => {
      if (login.status.state !== "running") return;
      login.status.state = "failed";
      login.status.error = timedOut ? "Sign-in timed out." : error instanceof Error ? error.message : String(error);
    },
  ).finally(() => {
    clearTimeout(timer);
    if (activeLogin === login) activeLogin = undefined;
    clearPrompt();
    login.status.events = [];
    setTimeout(() => sessions.delete(id), ttl).unref();
  });
  return { ...login.status };
}

function session(id: string): Login {
  const login = sessions.get(id);
  if (!login) throw new Error("This sign-in has expired.");
  return login;
}

export function providerLoginStatus({ id }: RpcInput<typeof providerLoginStatusRpc>): Status {
  return session(id).status;
}

export function answerProviderLogin({ id, prompt, value }: RpcInput<typeof providerLoginAnswerRpc>): Status {
  const login = session(id);
  const request = login.status.prompt;
  if (login.status.state !== "running" || request?.id !== prompt || !login.answer) return login.status;
  try {
    if (request.options.length && !request.options.includes(value)) throw new Error("Invalid option.");
    login.answer(value);
  } catch (error) {
    request.error = error instanceof Error ? error.message : String(error);
    return login.status;
  }
  login.answer = undefined;
  login.status.prompt = null;
  return login.status;
}

export function cancelProviderLogin({ id }: RpcInput<typeof providerLoginStatusRpc>): Status {
  const login = session(id);
  if (login.status.state === "running") {
    login.status.state = "cancelled";
    login.status.events = [];
    login.status.prompt = null;
    login.controller.abort();
  }
  return login.status;
}

export function stopProviderLogins(): void {
  for (const id of sessions.keys()) cancelProviderLogin({ id });
  sessions.clear();
}
