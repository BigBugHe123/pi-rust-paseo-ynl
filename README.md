![Pi Rust for Paseo: a live workflow run in the Pi Rust screen, with the status popover of a pi agent in front of it](assets/hero.png)

# Pi Rust for Paseo

A [Paseo](https://paseo.sh) plugin for [Pi Rust](https://github.com/yannelli/pi-rust). It manages pi, its extensions, Claude Code plugins, skills, prompts, and context, and the multi-agent workflows of the `workflows` extension from the Paseo app, on desktop and on a phone. It works on the same files and commands as pi, so a change in Paseo and a change in pi's own TUI are the same change.

- See pi's version, health, which providers and which default model are ready to use, subscription limits, and usage by period, model, provider, and day. Update pi, extensions, and model catalogs.
- Add and edit models in Pi's models.json, remove provider connections and their custom models together, choose a default, and sign in to subscription providers from the Models tab.
- Turn extensions on and off, update or remove packages, and install from the marketplace, npm, Git, or a path, globally or for one workspace.
- Run any extension's commands and answer their questions, edit its config files, and manage deferred's rules for tools, skills, context files, and prompt sections.
- See each MCP server's state, tools, and errors. Turn servers on and off, sign in and out, and add and remove them.
- Add Claude Code plugin marketplaces, and install, update, turn off, and uninstall their plugins.
- See every skill and prompt template pi loads, from every folder, plugin, and package. Turn them on and off, edit them, and create new ones.
- Edit SYSTEM.md, APPEND_SYSTEM.md, and the AGENTS.md and CLAUDE.md files pi loads for a workspace, and check their `@path` includes.
- Create, edit, copy, and delete workflows in a form or as JSON, with the same validation as pi. A model can draft one from a description.
- Start a run in the current workspace, another workspace, or a new worktree. Watch it live: the step timeline, the agent's output as it writes, reports, and memory.
- Approve or skip a task that waits, end a wait, message the working agent, stop, resume, and delete runs.
- See each agent's background tasks, runs, goal, and timers in a pill in its composer.
- Give Paseo agents tools to run workflows and manage extensions.

![Overview with tiles for pi, extensions, workflows, and runs, the default model, maintenance actions, health, and subscription limits](assets/screenshots/overview.png)

![A running workflow: the step timeline on the left, and the docs-check step's output on the right with tool calls and a message from the user](assets/screenshots/run.png)

![Workflows of a worktree: one saved in the worktree, one from the main checkout with a Run here button, and global workflows drawn as pipelines of steps](assets/screenshots/workflows.png)

![Three phone screens: runs in a worktree, the status popover with background tasks and an approval, and the overview in the light theme](assets/screenshots/mobile.png)

The images show sample data. [CONTRIBUTING.md](CONTRIBUTING.md#screenshots) explains how to render them again.

## What you need

- Paseo 0.15.0 or newer, with **Enable plugins** turned on in **Settings → Plugins**.
- [Pi Rust](https://github.com/yannelli/pi-rust) on the machine that runs the Paseo daemon.
- For workflows, the `workflows` extension: `pi install marketplace:workflows`, or install it from the plugin's Extensions tab. The status pill also reads the `background-tasks`, `goal`, and `timers` extensions when they are installed.

## Install

```sh
paseo plugin add github:yannelli/pi-rust-paseo
paseo plugin ls pi-rust
```

To pin a release, add `--ref` and a tag, for example `--ref v0.4.0`. Plugins run trusted code with the daemon user's access.

Configure Pi in the Paseo daemon's `providers.pi` settings. The plugin uses its `command` and `env` for Pi sessions and management. The default executable is `pi` on the daemon's `PATH`, and Pi's agent directory is `PI_CODING_AGENT_DIR` or `~/.pi/agent`.

## Use

Open **Pi Rust** from the sidebar or the Command Center (**⌘K**). The workspace picker at the top chooses the project that project settings, extensions, workflows, and sessions refer to; it lists Paseo workspaces by project and branch and remembers your choice. The screen and the Workflows panel use the phone layout when they are narrow, such as in a split pane or the Explorer.

### Overview

Tiles show pi's version, the extensions that are on, the workflows, and the runs. Below them you can change the default model (**Use claude-opus-5-5 · medium** sets the recommended one), update pi, extensions, or model catalogs, run `pi doctor`, check subscription limits, and read usage. **settings.json** edits pi's global or workspace settings.

- **Health** checks each provider `pi doctor` lists with `pi auth check --no-refresh`. A provider that is not ready says why and what to do, such as running `/login groq` in pi. The **Default model** card says whether its provider is ready and checks again after you change it. Because the check does not refresh tokens, it cannot see an expired or revoked sign-in. **Manage** next to the MCP servers opens the MCP tab.
- **Subscription limits** shows each provider's plan and windows, Codex credits, windows that apply to some models only, and errors with the time to retry.
- **Usage** counts pi sessions in this workspace or everywhere, over all time, 30 days, 7 days, or 24 hours, with cost by model and by provider and a bar for each of the last 14 days.

### Extensions

Switch built-in and installed extensions on or off, update or remove packages, search the marketplace, and install from `npm:`, `git:`, a URL, or a path. **Global** changes `~/.pi/agent/settings.json`; **This workspace** changes the workspace's `.pi/settings.json`. Running pi sessions pick up changes on `/reload`.

![Extensions as a grid of cards with switches, followed by packages and the marketplace](assets/screenshots/extensions.png)

Tap an extension to manage it:

- **Commands.** Run its slash commands, such as `/deferred status`, `/goal-status`, `/todos`, or `/bg-clear`, and read their output. Each runs in a temporary pi session in the workspace. When a command asks something (a choice, yes or no, a line of text, or a longer text), Paseo shows the question and sends your answer back; **Cancel** answers as Escape does in pi, and a question with a time limit shows the seconds left. A command that starts an agent turn is stopped in the temporary session; **Run in a new pi agent** runs it as the first prompt of a new pi agent on pi's default model and opens that agent.
- **Config files.** Edit `ext/<name>.json` in pi's agent directory and in the workspace's `.pi` folder.
- **Docs.** Open the extension's README.

**deferred** gets its own manager. It lists every rule from the five places the extension reads (global and workspace `deferred.json`, the global and workspace `deferred` setting, and repo blocks) in the order they apply, with a one-tap mode switch for each: `on`, `names`, `deferred`, `user` (skills), or `off`. Add a rule for tools, skills, context files, or prompt sections, globally, for the workspace, or for the workspace's GitHub repository, with suggestions from pi's skills, MCP servers, and tools. **Check a name** shows which rule decides a tool or skill. It also sets `auto` and `maxResults` and shows `/deferred status`. Rules in `deferred.json` files are read-only, as in pi.

![The deferred manager: status, options, a name check that resolves mcp__github__delete_repo to off by a repo rule, and the tool rules with mode switches](assets/screenshots/deferred.png)

### MCP servers

Lists the MCP servers pi uses for the workspace: the global `~/.pi/agent/mcp.json`, and the workspace's `.pi/mcp.json` when pi trusts the workspace. Each server shows its state (Connected, Needs sign-in, Failed with the error, or Off), transport, exposure, tools, and project overrides. pi connects to each server to check it, so the list takes a few seconds; **Refresh** asks again.

- The switch sets `enabled` where pi reads it: in the project override when the workspace overrides a global server, else in the file that defines the server.
- **Sign in** runs `pi mcp login` on the daemon machine and opens the sign-in page. When the browser runs on another device, the page it lands on after the sign-in does not load: paste that page's address, and the plugin passes it to pi on the daemon machine. **Sign out** runs `pi mcp logout`.
- **Add server** takes a URL with optional headers, or a command with arguments and environment variables, for every workspace or for this one, and an exposure. **Remove** asks first.

New pi sessions use the changes; running ones after `/reload`. The Command Center item **Pi Rust: MCP servers** opens the tab.

![The MCP tab: connected servers with their tools, one that needs sign-in, one that failed with its error, one turned off by a project override, and a workspace server](assets/screenshots/mcp.png)

### Claude plugins

The `claude-marketplace` extension installs Claude Code plugins into pi: their commands become prompt templates, and their skills, agents, hooks, and MCP servers load in pi sessions. The tab lists your marketplaces and their plugins.

- **Add marketplace** takes a GitHub `owner/repo`, a git URL, a local folder, or `claude-plugins-official`, for every workspace or for this one. **Import from Claude Code** adds the marketplaces and plugins of your Claude Code settings.
- Each marketplace has an auto-update switch, **Update**, and **Remove**.
- Install a plugin for every workspace or for this one. Its switch turns it off (pi stops loading what it added) and on again. **Update**, **Reinstall**, and **Uninstall** are in its row, with the skills, commands, agents, hooks, and MCP servers it added, and the parts pi does not support.

Each change runs `/claude-plugins …` in a temporary pi session, as typing it in pi would. Running pi sessions pick changes up on `/reload`. If the extension is missing or off, the tab installs or turns it on.

![The Claude plugins tab: two marketplaces with auto-update switches, and the installed plugins, one opened to show its commands and agents](assets/screenshots/plugins.png)

### Skills

Lists every skill pi loads for the workspace, grouped by where it comes from, in the order pi ranks them: packages and settings entries, the workspace's `.pi/skills` and `.agents/skills`, pi's `skills` folder, `~/.agents/skills`, and Claude plugins. It marks skills that another skill of the same name overrides, skills only `/skill:name` runs, name and description problems, and, when `deferred` is on, each skill's deferred mode.

- A skill's switch writes a `+` or `-` entry to the `skills` list in settings.json, as `pi config` does: global for global skills, the workspace's for workspace skills.
- Tap a skill to read or edit its `SKILL.md`, or to delete it. Skills from Claude plugins and packages are read-only here; their plugin or package owns them.
- **New skill** writes `<name>/SKILL.md` in pi's folder, `~/.agents/skills` (which other coding agents read too), or the workspace's `.pi/skills` or `.agents/skills`.

**Prompt templates** works the same way for `/name` templates in pi's `prompts` folder, the workspace's `.pi/prompts`, and Claude plugins, with the `prompts` settings list.

![The Skills tab: a workspace skill, pi's skills with one turned off and one that only /skill:name runs, ~/.agents skills, and a skill from a Claude plugin, each with its deferred mode](assets/screenshots/skills.png)

### Context

- **System prompt.** The global and workspace `SYSTEM.md` (it replaces pi's built-in prompt) and `APPEND_SYSTEM.md` (it adds to it), with which ones pi uses here. Create, edit, or delete them.
- **Context files.** The `AGENTS.md` or `CLAUDE.md` files pi adds to every session in the workspace, in pi's order: the agent directory's, then one per directory from `/` down to the workspace. Each lists its `@path` lines and whether those files exist. Create the global or workspace file if it is missing.
- **Includes.** The config of the `context-include` extension, which inlines `@path` lines.

![The Context tab: the system prompt files with the global APPEND_SYSTEM.md in use, and the context files with their includes](assets/screenshots/context.png)

### Workflows

Each workflow shows as a pipeline: its steps, their models, and markers for approvals, loops, and waits. The editor covers every field of the format: models (or **Ask at run**), thinking, tools, skills, MCP servers, subagent rules, environment, limits, and the task options for waits, repeats, goals, approvals, and skills. New workflows start with `anthropic/claude-opus-5-5` at medium thinking.

![The workflow editor with the pipeline rail on the left and the docs-check step's tasks and agent settings on the right](assets/screenshots/editor.png)

In a worktree, the tab also lists the workflows saved in the main checkout and runs them in the worktree. The plugin says when a directory is a worktree, whose `.pi` files go away with it unless you commit them, and when pi does not trust a directory and so ignores its `.pi` folder.

### Runs

**Run** asks for the `{{inputs}}`, for models marked **Ask at run**, and where to run: this workspace, another workspace, or a new worktree that Paseo creates. Runs that wait for you come first in the Runs tab. A run's view follows the working step, streams the agent's output, and takes a message for the agent.

![The run dialog with New worktree selected: the project, an optional branch and base, and the workspace title](assets/screenshots/run-dialog.png)

![Runs grouped into Needs you, Active, and Finished, each with its workspace, progress, and cost](assets/screenshots/runs.png)

### Status in the chat

Each pi agent's composer has a **Pi Rust** pill next to Tasks and Subagents; other agents get it while a workflow run they started, or one in their folder that no other Paseo agent started, is active. The label sums up the agent's work, such as `Approve · 1 bg · 2 runs`. The popover shows approvals, the background tasks of the agent's pi session with the end of their output, workflow runs, the workspace's goal, and timers, and refreshes every second or two. A run that a Paseo agent started shows only on that agent.

![The composer of a pi agent with the Pi Rust pill open: an approval, and a running E2E suite with the end of its output. The popover scrolls to the failed lint, the finished type check, runs, the goal, and a timer](assets/screenshots/composer.png)

### Composer and agents

- `/workflow run <name> key=value` starts a run and adds a live card to the agent's timeline; `--worktree[=branch]` runs it in a new worktree and `--fg` in the foreground. `/workflow approve`, `stop`, `resume`, and `skip` control runs, `/workflow new` opens the editor on a new workflow, and `/workflow runs`, `status`, `list`, and `edit <name>` open the matching view. A run card shows a resume within about 10 seconds, wherever it came from.
- `/pi-ext install|remove|enable|disable|update <source> [-l]` manages extensions.
- Paseo agents get the `pi_workflows` and `pi_extensions` tools; `pi_extensions` can also run an extension's command, such as `deferred status`. An agent that starts a run gets the step reports as a message when the run ends. The tools cannot approve tasks.

## Settings

**Settings → Plugins → Pi Rust**:

| Setting | Default | What it does |
| --- | --- | --- |
| Workflow runner | The installed `workflows` extension | The `pi-rust-ext` binary that runs workflows. |
| Default permission mode | Auto | Tool approvals for new Paseo Pi chats. |
| Run in the background by default | On | Background runs keep going when the plugin stops. Foreground runs stop as interrupted and can resume. |
| Report run ends to the agent | On | Sends the step reports to the agent that started a run. |
| Agents with the tools | Every agent | Every agent, every agent except pi agents (they have the `workflow` tool), or none. |

## Data and permissions

The plugin runs `pi` and `git` on the daemon machine. It reads and writes pi's settings, workflow definitions, run directories, session files, and `mcp.json` files, the system prompt, context, skill, and prompt files you edit, reads the state files of the `background-tasks`, `goal`, and `timers` extensions, starts the workflows runner as a detached process, and signals a background task's process group when you stop it. It creates Paseo worktrees only when you ask for one, and Paseo agents only when you choose **Run in a new pi agent**. During an MCP sign-in it requests the address you paste, which must point to this machine (`127.0.0.1`, `localhost`, or `[::1]`), so that pi's sign-in listener receives the code. Readiness checks run `pi auth check` without reading credentials or refreshing tokens. Edits keep a file's permissions. Updates and installs download from the Pi Rust releases, the extension marketplace, npm, or Git, as `pi` does; Claude plugin marketplaces and plugins are cloned from Git by the `claude-marketplace` extension. Model discovery requests the endpoint you enter. Subscription sign-in sends the authorization exchange to the selected provider.

Project workflows and settings follow pi's project trust: the plugin does not save project workflows where pi does not trust the directory.

## How it works

The plugin starts runs the way pi does. It writes `run.json` in `<agentDir>/ext/workflows/runs/<id>/` and starts `pi-rust-ext workflows --runner <dir>` detached, so runs outlive the plugin. Commands to a runner (`stop`, `skip`, `approve`, `mode`, `interrupt`) are JSON files in the run's `commands/` folder, and messages to the working agent are JSON strings in `inbox/`. The plugin keeps `sessions/<pid>` fresh, so a foreground run stops when the plugin stops, as it does when pi quits.

The skill catalog comes from `pi --mode rpc` with `PI_WORKFLOW_RUN` set, so that pi does not watch or report runs. A Paseo pi agent's persistence session id is its pi session id; the status pill uses it to find the agent's background tasks and timers.

| Path | Contents |
| --- | --- |
| `shared/` | The workflow format and its validation (matching `extensions/workflows/src/model.rs`), run and status types, and RPC contracts |
| `server/` | pi commands, workflow files, the runner protocol, status readers, skills, prompts, context, Claude plugins, agent tools |
| `client/` | The Pi Rust screen, the Workflows panel, the run card, the status pill, and settings |
| `test/` | Node tests with a fake `pi`, a fake runner, and temporary agent directories |
| `scripts/` | Releases and screenshots |

## Development

```sh
npm ci
npm run check            # type check and tests
paseo plugin add "$PWD"  # then: paseo plugin reload pi-rust
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow, commit messages, and releases.

## Releases

Versions follow [Semantic Versioning](https://semver.org). Commit messages follow [Conventional Commits](https://www.conventionalcommits.org): `fix:` makes a patch release, `feat:` a minor release, and `!` or `BREAKING CHANGE:` a major release. Each push to `main` releases the changes since the last tag: it updates `package.json` and [CHANGELOG.md](CHANGELOG.md), tags `vX.Y.Z`, and publishes a GitHub release.

## License

[MIT](LICENSE)
