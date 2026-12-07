import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import path from "node:path";
import { z } from "zod";
import type { RpcOutput } from "@getpaseo/plugin";
import type { providerLoginStatusRpc } from "../shared/provider-login";
import { readSettingsFile, writeJsonFile } from "./pi-config";

const redirect = "http://127.0.0.1:1455/auth/callback";
const callback = new URL(redirect);
const resource = "https://api.openai.com/v1";
const directScope = "chatgpt.tokens.use.direct";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tokenResponse = z.object({
  access_token: z.string().trim().min(1),
  refresh_token: z.string().trim().min(1),
  id_token: z.string().trim().min(1),
  scope: z.string().trim().min(1),
  expires_in: z.number().positive(),
});

type Interaction = {
  event(event: RpcOutput<typeof providerLoginStatusRpc>["events"][number]): void;
  prompt(title: string, placeholder: string, accept: (url: string) => void): void;
  clearPrompt(): void;
};

// Pi's extension SDK does not pass a device ID to ModelRuntime.login.
export async function loginChatGpt(directory: string, device: string, ui: Interaction, signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw new Error("Sign-in cancelled.");
  if (!uuid.test(device)) throw new Error("Pi did not provide a valid ChatGPT device ID.");
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(32).toString("base64url");
  const url = new URL("https://auth.openai.com/api/accounts/authorize");
  url.search = new URLSearchParams({
    client_id: "dynamic_agent_client",
    agent_name_hint: "Pi",
    ext_agent_host_id: `urn:uuid:${device.toLowerCase()}`,
    response_type: "code",
    redirect_uri: redirect,
    resource,
    scope: `openid profile email offline_access resource.invoke ${directScope}`,
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    nonce: randomBytes(32).toString("base64url"),
  }).toString();

  let receive!: (authorization: { code: string; clientId: string }) => void;
  let decline!: (reason: unknown) => void;
  let received = false;
  const authorization = new Promise<{ code: string; clientId: string }>((resolve, reject) => {
    receive = resolve;
    decline = reject;
  });
  const accept = (input: string) => {
    if (received) throw new Error("This authorization has already been received.");
    let returned: URL;
    try { returned = new URL(input.trim()); } catch { throw new Error("Paste the complete redirect URL."); }
    if (returned.origin !== callback.origin || returned.pathname !== callback.pathname || returned.searchParams.get("state") !== state) {
      throw new Error("The redirect URL does not match this sign-in.");
    }
    if (returned.searchParams.has("error")) {
      received = true;
      decline(new Error("ChatGPT declined the authorization."));
      return;
    }
    const code = returned.searchParams.get("code");
    const clientId = returned.searchParams.get("client_id");
    if (!code || !clientId?.trim()) throw new Error("The redirect URL is missing the authorization code or client ID.");
    received = true;
    receive({ code, clientId: clientId.trim() });
  };
  const server = createServer((request, response) => {
    const target = request.url ?? "";
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.setHeader("Cache-Control", "no-store");
    try {
      if (request.method !== "GET" || !target.startsWith("/auth/callback?")) throw new Error();
      accept(callback.origin + target);
      response.end("Sign-in response received. Return to Paseo.");
    } catch {
      response.statusCode = 400;
      response.end("This address does not match an active sign-in.");
    }
  });
  const abort = () => decline(new Error("Sign-in cancelled."));
  try {
    server.listen({ host: "127.0.0.1", port: 1455 });
    try { await once(server, "listening", { signal }); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") throw new Error("Port 1455 is in use. Finish or cancel the other Pi sign-in and try again.");
      throw error;
    }
    if (signal.aborted) throw new Error("Sign-in cancelled.");
    signal.addEventListener("abort", abort, { once: true });
    ui.event({ type: "auth_url", url: url.href });
    ui.prompt("Complete login in your browser, or paste the final redirect URL here", redirect, accept);
    const { code, clientId } = await authorization;
    ui.clearPrompt();
    const response = await fetch("https://auth.openai.com/api/accounts/oauth/token", {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: redirect, resource }).toString(),
      redirect: "error",
      signal,
    });
    if (!response.ok) throw new Error(`ChatGPT could not complete authorization (HTTP ${response.status}).`);
    const token = tokenResponse.safeParse(await response.json());
    if (!token.success) throw new Error("ChatGPT returned an incomplete credential.");
    const scopes = token.data.scope.split(/\s+/);
    if (!scopes.includes(directScope)) throw new Error("The ChatGPT authorization did not grant Pi model access.");
    if (signal.aborted) throw new Error("Sign-in cancelled.");
    const file = path.join(directory, "auth.json");
    await writeJsonFile(file, async () => {
      const credentials = await readSettingsFile(file);
      if (signal.aborted) throw new Error("Sign-in cancelled.");
      return {
        ...credentials,
        openai: {
          type: "oauth",
          access: token.data.access_token,
          refresh: token.data.refresh_token,
          expires: Math.max(0, Date.now() + Math.floor(token.data.expires_in * 1000) - 180000),
          clientId,
          scopes,
        },
      };
    }, { mode: 0o600, lock: true });
  } finally {
    signal.removeEventListener("abort", abort);
    server.close();
    server.closeAllConnections();
    ui.clearPrompt();
  }
}
