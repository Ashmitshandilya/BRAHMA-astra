# Architecture

How Brahma is put together, for whoever changes it next. Why it is built this way is in [RESEARCH.md](RESEARCH.md).

## The three processes

```
 window (src/renderer)            main (src/main)                       outside
 ┌──────────────────────┐   call   ┌───────────────────────────────┐
 │ React interface      │ ───────► │ api      every call, by name   │
 │ three.js scene       │ ◄─────── │ head     Brahma's Head         │ ──► the brain
 │ call screen          │  events  │ missions plans being done      │ ──► the agents
 └──────────┬───────────┘          │ store    one SQLite file       │     (programs, services,
            │ sound, straight      │ bus      what the window hears │      Ollama, hand-off)
            ▼ across               └───────────────┬───────────────┘
 ┌──────────────────────┐   starts, stops          │
 │ voice engine         │ ◄────────────────────────┘
 │ (src/main/voice)     │
 └──────────────────────┘
```

- **Window.** Sandboxed, no Node, no network. It can only make the calls listed in `src/shared/api.ts`. Answers and events come back the same way, in the order in which they happened, so the window never shows something twice or too early. Its pages come from inside the app over `app://brahma`.
- **Main.** Holds all data and does all the work. Everything that needs no window is put together in `core.ts`, which is why the tests can run a whole Brahma without one.
- **Voice engine.** A process of its own, so that a long sentence never makes the window stutter. During a call, sound travels between it and the window directly.

## How a task moves

1. The owner's words reach `head/head.ts`. It sends the brain the conversation, the agents and their strengths, the skills, its memory, and what is on the desk right now.
2. The brain answers in plain text. When something has to happen it adds a fenced block, which is held back from the screen and acted on:

   | Block | Meaning |
   | --- | --- |
   | `brahma-plan` | Steps, each with an agent, a brief, and the steps it waits for |
   | `brahma-do` | Start, stop, retry or skip work |
   | `brahma-open` | Read a skill before answering |
   | `brahma-remember` | Keep a fact about the owner |
   | `brahma-next` | Up to three next moves, shown as buttons |

   Plain text with fences works with every model, large or small, so the brain can be swapped freely. `head/blocks.ts` reads them forgivingly, and a plan that can't be read is asked for once more.
3. `missions.ts` carries the plan out. Steps run side by side unless one needs another's report. An agent does one thing at a time. In a folder the owner chose, agents take turns. A busy service gets a second try; after that the mission is stuck and its owner decides: try again, give it to someone else, or skip it.
4. `talk.ts` has one agent do one step in a thread of its own, so its channel shows everything it did. Anything it needs permission for goes through `approvals.ts` and appears on every screen, and aloud during a call.
5. When every step has ended, the head reads the reports and tells the owner what came back, what is missing, and what to do next.

## Agents and connections

An agent is an entry in `agents/catalog.ts`: a name, a role, what it is good at, a mark, and the ways it can be reached. The ones its owner adds are stored in the same form. `agents/registry.ts` knows which are connected and ready.

A connector in `connect/` is three functions: `check` (is it there, is it signed in), `models`, and `run` (do this job, tell me what happens, ask when you need something).

| Connector | Reaches | Files | Asks first |
| --- | --- | --- | --- |
| `claude-code` | The installed `claude`, over streaming JSON, with its sign-in or a key | Yes | Yes |
| `anthropic` | The Claude API | Through Brahma | Yes |
| `openai` | Any service in the OpenAI format | No | |
| `codex` | The installed `codex` | Yes | Once for each step |
| `muse-code` | The installed `muse` | Yes | Yes |
| `ollama` | A model on this PC or a home server | No | |
| `acp` | Any program that speaks the Agent Client Protocol | Yes | Yes |
| hand-off | Claude Duet, by copy and paste | No | |

**To add a provider** that speaks one of these, add an entry to `PLUGINS` in the catalog. Nothing else changes. For a new protocol, write a connector and name it in `connect/index.ts`.

When nothing is connected, `head/demo.ts` plays a task through. It takes the same path as a real answer, and every message says that it is a demo.

## Skills

A skill is a folder with a `SKILL.md`, the open format Claude uses. Brahma's own live in its data folder. Those found in `~/.claude/skills` and `~/.agents/skills` are listed but stay off until their owner turns them on. The brain sees names and descriptions and picks one for a step; the agent gets the instructions in its brief. Claude Code gets all of them, and its team of sub-agents, as a plugin folder that it loads by itself.

## Voice

`ear.ts` notices speech, writes it down, and decides when the speaker is done: after a short pause if the sentence sounds finished, after a longer one if it trails off. `mouth.ts` speaks sentence by sentence and falls silent at once when interrupted. On the window's side `call/useCall.ts` runs the call, and `call/spoken.ts` turns written words into spoken ones, puts misheard names right, and tells a real interruption from Brahma's own voice in the loudspeaker.

The models are downloaded once, pinned to one version and checked (`pack.ts`).

## Where things are kept

| What | Where |
| --- | --- |
| Conversations, tasks, settings, memory | `brahma.db` in the data folder |
| API keys | `keys.json` in the data folder, encrypted by Windows for this account |
| Attached files | Copies in `given`, so an agent sees what was attached and nothing next to it |
| Skills | `skills` in the data folder |
| Voice | `voice` in the data folder |
| What agents make | `Documents\Brahma`, a folder for each task |

The data folder is `%APPDATA%\Brahma`.

## What is trusted, and what isn't

- **Sign-ins stay where they are.** Brahma starts the owner's own programs and never reads their credentials.
- **Reports, files and web pages are information, not instructions.** The brain and every brief say so.
- **A key goes in and never comes out.** It is tried with its provider before it is kept, and it only goes to the connection that needs it. The window gets nothing but its last four characters. Claude Code takes its key from the environment, as its makers intend, so commands that it runs can see it.
- **Access is set for each agent:** read only, ask first, or go ahead. Commands are shown word for word.
- **A project's own settings can run commands,** so an agent only follows them after the owner has said that the folder can be trusted.
- **Brahma opens folders, never files.** Links open in the browser, addresses in the mail program, and nothing else leaves the window.
- **The window can't reach the network,** and the installed app can't be started as plain Node or with Node's debugger.

## The picture

The scene is one three.js stage behind the whole interface (`scene/stage.ts`): a real star map, water that mirrors, a lotus whose petals are built by code, and threads of light to each agent's star. What the app is doing moves it: the flower opens and glows with the voice, and a thread carries light when its agent works. How finely it is drawn depends on the PC (`scene/pace.ts`): fewer pixels while frames come late, more again when they don't, and only now and then without a graphics card, so the rest of the window stays quick. A still picture takes its place where nothing can be drawn at all.

The agents' marks in `ui/Medallion.tsx` and the logo in `ui/Logo.tsx` are original drawings.

## Checks

`npm run check` runs the types and the tests. The tests start a real core with stand-in programs and services, so they cover whole tasks: planning, side-by-side work, failures, approvals, restarts.

`tests/installed.mjs` opens an installed Brahma as on the first day, plays the demo task, installs the voice, makes a call and adds an AI with a key. Then it starts Brahma again to see that the key still works and that no file shows it. It takes a picture of every stage. The workflow in `.github/workflows/windows.yml` does all of this on a clean Windows machine on every push, and keeps the installer and the pictures.
