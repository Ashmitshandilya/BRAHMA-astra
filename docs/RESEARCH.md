# Research

What was studied before Brahma was planned, what it taught, and the feature list that came out of it. Checked December 2026 to January 2027.

## What was studied

| Group | Looked at |
| --- | --- |
| Running several coding agents | [Nimbalyst](https://nimbalyst.com), [amux](https://amux.io), [Pane](https://runpane.com), [Maestro](https://github.com/RunMaestro/Maestro), [Claude Code agent teams and agent view](https://code.claude.com/docs) |
| General agent desktops | Claude desktop, [Codex](https://learn.chatgpt.com), [Antigravity](https://antigravity.google/docs), [Perplexity Computer](https://www.perplexity.ai) |
| Personal orchestrators | [Hermes Agent](https://hermesagent.com/docs), [OpenClaw](https://docs.openclaw.ai), [LobeHub](https://lobehub.com/docs), [Msty](https://docs.msty.app) |
| Handing work to many vendors' agents | [GitHub Agent HQ](https://github.blog) |

## What the best ones share

1. One place that shows who is working, who needs you and who has reported.
2. A plan you can read and change before any work starts.
3. Routing you can see: which agent got the job, and why.
4. Permission requests you can answer without opening a transcript.
5. Live activity for each agent, with stop and retry.
6. A short report at the end with next steps, not a raw log.
7. History that survives a restart.
8. Any agent, any vendor, with the model chosen per agent.
9. Skills that load only when they are needed.

## Mistakes they made, and what Brahma does instead

| Mistake | Brahma |
| --- | --- |
| A task quietly goes nowhere when no agent fits | Every step ends as reported, failed, skipped or stopped, and a mission cannot finish without accounting for each one |
| A hidden permission prompt stalls the whole run | Anything that waits for you shows on every screen, in the sidebar and on the agent's star, and is asked aloud during a call |
| Agents overwrite each other | One step at a time per agent, and a separate folder for each mission |
| Big teams that cost more and do less | The planner uses as few steps as the job needs, and often that is one |
| The working folder is treated as a security wall | Access is set per agent, and a project's own settings are only followed once you trust its folder |
| Demo output that looks real | Everything simulated carries a "Demo" label and says that nothing was done |

## Features

### In this version

**Brahma's Head**
- Give it any task by typing or talking. It answers directly, or splits the work into steps and picks an agent for each.
- "Ask first" shows the plan and waits. "Go ahead" starts at once.
- Change a plan before it starts: reassign, rewrite or drop a step.
- Steps that do not depend on each other run side by side.
- Reads every report, then says what was found, where agents disagree, what is missing, and what to do next. Next moves are buttons.
- The brain is a setting: Claude through Claude Code, Claude through an API key, a local model, ChatGPT, Muse or Codex.

**Agents**
- One channel per agent, each with its own conversations.
- Claude with a team of sub-agents, Claude Code in your project folders, Muse as lead analyst, Claude Duet by hand-off, ChatGPT on the bench.
- A plug-in registry for more: DeepSeek, Grok, Gemma through Ollama, any OpenAI-compatible service, any agent that speaks the Agent Client Protocol.
- Permission requests and questions from agents, answered in one place.

**Skills**
- SKILL.md folders, the open format Claude uses. Import a folder, a zip or a file, or paste one.
- Finds skills already on the PC and asks before using them.
- Writes a new skill from a finished task, saved only after review.

**Voice**
- A live two-way call. You can interrupt it. Listening and speaking happen on the PC, free and without the internet.

**Desktop**
- Tray icon, global shortcut, notifications, keys encrypted by Windows, everything kept on the PC.

### Later

- Schedules and routines
- Phone access
- Side-by-side review of code changes

## How each agent really connects

| Agent | Connection | Notes |
| --- | --- | --- |
| Claude, Claude Code | The installed `claude` command, signed in by its owner | Streaming JSON with live permission requests. Brahma never sees or stores the sign-in. [Headless docs](https://code.claude.com/docs/en/headless), [terms](https://code.claude.com/docs/en/legal-and-compliance) |
| Claude, Claude Code | Anthropic API key | Billed per use. Claude Code takes it from its environment |
| Claude Duet | Hand-off only | Duet has no public API or intake for other programs, so Brahma writes the brief, copies it and opens Duet. The reply is pasted back |
| Muse | Muse Code on the PC, or a Meta API key | `@muse-code/sdk` talks to the installed `muse` command |
| ChatGPT | Codex on the PC, or an OpenAI API key | `codex exec --json` |
| DeepSeek, Grok, Gemini | API key | All three speak the OpenAI format. They turn a wrong key away with different codes, so Brahma reads the words too |
| Gemma and others | Ollama, on this PC or a home server | Free. The default context window is small, so Brahma asks for a larger one |
| Any other agent | [Agent Client Protocol](https://agentclientprotocol.com) | For example Gemini CLI, OpenCode, Copilot CLI |

Tested against the real Claude Code command with a local stand-in for the API: streaming, allow, deny, a brain with no tools, a custom sub-agent team, and skills loaded as a plugin folder.

## Voice, measured

Two cores of a cloud server, no graphics card.

| Engine | Job | Speed | Verdict |
| --- | --- | --- | --- |
| Supertonic 3 | Speaking | 4 times faster than real time, 44 kHz | Used |
| Pocket TTS | Speaking | 2.3 times faster | Good, but slower |
| Kokoro | Speaking | Slower than real time, and skipped a word it did not know | Rejected |
| Moonshine base | Listening | 9.5 seconds of speech in 0.3 seconds | Used |
| Moonshine tiny | Listening | Twice as fast, more mistakes on names | Rejected |
| Silero | Hearing when speech starts and stops | Instant | Used |

Licences: Supertonic 3 weights OpenRAIL-M, Moonshine English MIT, Silero MIT, sherpa-onnx Apache-2.0.

## The sky

The Milky Way is NASA's [Deep Star Maps 2020](https://svs.gsfc.nasa.gov/4851), built from 1.7 billion measured stars. Credit: NASA/Goddard Space Flight Center Scientific Visualization Studio. Gaia DR2: ESA/Gaia/DPAC.
