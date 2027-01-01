# Brahma

One place to give work to all your AIs, and to hear back from them. A Windows app.

![Brahma's Head: the lotus, one star for each agent, and the box for a task](docs/pictures/hub.webp)

You tell **Brahma's Head** what you want, by typing or in a live call. It answers, or it makes a plan: who does what, and in which order. Muse looks into things, Claude builds, and whoever else you add takes their part. Brahma reads what they send back and tells you what is in it, what is missing and what to do next.

Every AI also has a channel of its own, so you can talk to it directly and see everything it did.

## Install it

1. Get `Brahma-Setup-1.0.0.exe`. It comes with every green run under [Actions](../../actions/workflows/windows.yml), as the file `Brahma-Setup`, for 90 days. GitHub asks you to sign in first.
2. Open it. Brahma installs for your account only and starts by itself.

Windows may say that it doesn't know the publisher, because the app isn't signed. Choose **More info**, then **Run anyway**.

Needs Windows 10 or 11, 64-bit. If the living picture is too much for the graphics card, set Movement to Calm under Settings.

## The first minutes

Nothing is connected at the start, so Brahma plays tasks through in demo mode and says so. To make it real:

1. **Claude.** If Claude Code is installed and signed in on the PC, Brahma finds it and offers to use it, with the plan you already have. If not, open Claude's channel: the two steps are there, ready to copy.
2. **Muse, ChatGPT.** The same, with the program you are signed in to. ChatGPT starts on the bench and gets no work until you take it off.
3. **Claude Duet** doesn't accept work from other programs. Brahma writes the brief, opens Duet, and you paste the answer back.
4. **API keys.** Instead of a sign-in, an AI can work with a key of its own. Each has its place under "API keys" in the sidebar, and in its channel. Brahma tries a key before it keeps it. After that it shows only the last four characters.
5. **More AIs.** "Add an AI" has DeepSeek, Grok, Gemini, OpenCode, and Gemma through Ollama, on this PC or on a home server. It also takes any service in the OpenAI format and any program that speaks the Agent Client Protocol.
6. **The voice.** Press the call button once to download it, 287 MB. Listening and speaking then happen on the PC, free.

Which AI Brahma itself thinks with is a setting. So is whether it asks before work starts.

`Ctrl + Alt + B` brings Brahma up from anywhere.

## What it costs

Brahma is free and has no account of its own. What you connect is billed by whoever runs it: a program uses the plan you have, a key is billed per use, and a local model costs nothing. Each connection says which.

## Where things are

| | |
| --- | --- |
| What agents make | `Documents\Brahma`, a folder for each task |
| Conversations, skills, keys, voice | `%APPDATA%\Brahma` |

Brahma keeps everything on the PC, and Windows encrypts the keys for your account. What you give an agent goes to the service that runs it, and only there. Uninstalling leaves both folders, so delete them if you want nothing left.

## Build it yourself

With [Node.js](https://nodejs.org) 22.13 or newer:

```powershell
npm ci
npm run dev     # opens Brahma and follows your changes
npm run check   # types and tests
npm run dist    # dist\Brahma-Setup-1.0.0.exe
```

## More

- [How it is built](docs/ARCHITECTURE.md), and how to add an AI
- [What was studied first](docs/RESEARCH.md), and the features that came out of it
- [Credits and licences](docs/CREDITS.md)
