# Walaa

**A personal assistant that runs on your own computer or server.** Show it a task once in Chrome and it learns to do it for you. You can also write small programs in plain words, connect your AI, phone, shop, media server and servers, and let it work while you're away. **Anything risky waits for your yes.**

![Walaa's home page: what it did this week, what needs you, what is running now](docs/images/home.png)

- **Yours:** it runs on `localhost` or your own server. Your data stays in a folder or a Docker volume you own.
- **Any AI, or none:** use Claude, ChatGPT or Gemini with your own key, or a local model through Ollama or LM Studio (free, and nothing leaves your machine). Recorded skills work without any AI.
- **Human in the loop:** a step that sends, pays, deletes, publishes or posts always asks first, in the app, on Telegram or in the terminal. With no one to answer, it waits; it never guesses.

---

## What it can do

### Learn a task by watching once

Press **Teach a task**, say what you want in your own words, then do the job once, either in **Walaa's own browser** (nothing to install: **Show me in Walaa's browser**) or in Chrome with the Walaa extension. With an AI connected, **Let Walaa try it first** has Walaa do the task itself from your words, asking you before anything risky and when it's stuck: fill a form, search a site, copy an order. Walaa turns it into a **skill**: readable steps you can edit, with the values that change (a name, an amount) as inputs. It runs the skill again with Playwright, by code and never by mouse position. It refuses other sites and stops for your OK before any send, pay or delete button. Password and card fields are never recorded.

**Show me this step.** When a step doesn't work while a skill runs (a button moved, a page changed), Walaa doesn't just fail: it asks in **Needs you** (and Telegram) for you to do that step yourself in its browser window, which says "Walaa is watching". Press **I did it** and the run goes on. What you showed waits on the skill's page as a lesson: **Keep it in the skill** or **Throw it away**. **Teach it more** on the skill page runs the skill up to a step you choose, then learns what you show it next, so a skill can grow one step at a time. It works for any task, not only forms. **Read this page and report** sums up any page you gave Walaa, or answers your question from it, with a table to download for Excel. **Let Walaa try it in my Chrome** does the same try in your own Chrome, with your sign-ins. **Repeat for each row** runs a skill once per row of an Excel, CSV or Google Sheet table (still asking before each send), with a report at the end. Sites that refuse a program-driven browser can run **in your own Chrome**, with your sessions, through the extension. Only the skill's own sites are recorded, and secret fields stay yours to type.

### Blocs: small programs in plain words

A **bloc** is a short script anyone can read, built by typing or by dragging steps in the visual editor:

```
bloc "Price watch"
about "Looks for offers every morning and tells me the cheapest"
when weekdays at 09:00
input item = "PS5"
input city = "Rabat"

find "used {item} in {city}" -> offers
if offers.count is 0:
  stop "No offers today"
tell me "{offers.count} offers. Cheapest pick: {offers.first.title} at {offers.first.price}"
```

Blocs can search the web, run your skills, use any tool, ask an AI or an **agent**, wait for your check ("let me check"), repeat, retry, and run on a schedule. The AI can also write one for you from a sentence.

![The blocs editor: steps on a canvas, the same bloc as text below](docs/images/editor-dark.png)

How a bloc goes from text to a run: the editor keeps the text and the steps the same bloc, the language checks
it before it runs, and risky steps wait for your OK. Everything a bloc can say is in [docs/BLOC.md](docs/BLOC.md).

![How a Walaa bloc runs: you write it as text or steps, Walaa checks it, runs each step with the web, your AI, skills, tools, agents and services, asks you before risky steps, and gives you a message, files and the run in History](docs/images/bloc-language.png)

### Needs you: you decide

Every risky step stops and asks, with the exact values it will use. Answer **Yes**, **Skip** or **Stop** in the app, from Telegram with one tap, or with `python -m walaa approvals`. On a server, a command over SSH also needs the owner to type their password again.

![A step waiting for your answer](docs/images/waiting.png)

### A tool store

Install ready tools in one click, then use them from blocs, agents, Telegram and Claude Desktop. Each one talks to one official API, only when it is used:

| Shelf | Tools |
|---|---|
| Everyday | weather, Wikipedia, exchange rates, holidays, news, phone notifications (ntfy), Todoist |
| Maps & places | places (Open-Meteo), maps (OpenStreetMap: a place, an address, things nearby) |
| Shops & products | your own **Shopify** or **WooCommerce** shop, Open Food Facts |
| Posting | **Facebook Page**, **Instagram** (business or creator), plus built-in **Telegram channel** and **Discord** |
| Media server | **Jellyfin**, **Plex**, Radarr, Sonarr |
| Home & devices | **Home Assistant** |
| Developers | GitHub, **Dokploy** |

Not there? **Make a connector**: add any web API with a key in a form, without code. Every tool shows its brand's logo (a picked set from Simple Icons, never downloaded), or your own SVG or PNG. **Plugins** bundle connectors, Bloc logic, skills and tools of their own as plain files (no code runs inside Walaa): install one from the store or a `.zip`, see what it can reach first, or share yours. Make one with `walaa plugin new` ([Plugins](docs/PLUGINS.md)). Built-in tools add YouTube, web search, the browser, spreadsheets, lists and notes, and SSH.

![The tool store: shelves, search, install or remove](docs/images/store.png)

**Accounts:** connect Google once and every tool that needs it uses it, each asking only for its own permission. Add any other service that signs in with OAuth 2 the same way (GitHub, Microsoft, Spotify and Dropbox are ready, or fill in your own). Walaa never sees your password.

![Accounts: Google and an added GitHub account, with Add an account below](docs/images/accounts.png)

### Walaa search

A search engine of your own on SearXNG or Brave, with **Find for me** as its second tab. Your installed tools answer too, and suggest themselves as you type:

![Walaa search: the box, and the tools that answer searches](docs/images/search.png)

![A search answered by the Weather tool, above the AI answer and the results](docs/images/search-tools.png)

### And more

- **Simple or advanced:** the app starts simple, with only what you need every week (teach a task, skills, what needs you, lists, the store, automations, search). Turn on **Advanced mode** at the bottom of the menu for the Blocs editor, agents, servers, people and plugins.
- **English or العربية:** the whole app, Walaa's messages and your Telegram bot speak Arabic too, right to left. The owner picks the language at the bottom of the menu or in Settings → Appearance.
- **Ask Walaa:** say what you want in any language ("every morning check PS5 prices and tell me the cheapest"). Walaa proposes one action, and nothing happens until you press the button.
- **Walaa search:** a search engine of your own on SearXNG or Brave: All, Images, News and Videos, more pages, time and language, suggestions, "did you mean", a knowledge panel and, when you ask, an answer by your AI with numbered sources. Your tools answer too (`weather Rabat`, `wiki Casablanca`), results save to a list, a spreadsheet, a note or a CSV, and blocs search with `web.search` / `web.answer`. In the app (Search, with Find for me as its second tab) and as Chrome's new tab.
- **Find for me:** searches the web (your own SearXNG or Brave), opens the best pages and brings back a clean list with prices and links. **By picture**: give a photo (or draw a box around one thing in it) to find look-alikes in your folders and on the web, sorted by how they look, with a similarity map; **Live search** lets a model you choose describe it and write a list of searches, then **Walaa Images** (a small browser card: your search engine, and Google Cloud Vision if you say yes) looks at every picture found, a few at a time: segments it, compares each thing, keeps the ones from your score (your Chrome can then read their pages for price and stock); Google Cloud Vision only if you ask.
- **Agents:** an AI with a goal, chosen tools and its own notes. **History → Step by step** shows each run: what each agent thought, what it chose and what came back.
- **Lists & notes:** what Walaa finds and you keep (things to buy, a restock list, notes it wrote), with your own statuses.
- **Telegram:** run skills and blocs, approve steps, search, and ask for a new bloc from your phone.
- **Claude Desktop:** manage Walaa by chatting with Claude, without an API key (Windows install).
- **Servers (SSH):** let blocs and agents run commands on your own servers. It is off by default and uses Walaa's own key. Every command asks the owner, except the ones you allowed on that server.
- **People & access:** an owner, members and viewers, with access tokens for the extension and programs, and an activity log of who did what.

![Lists & notes: a restock list with statuses](docs/images/lists.png)

---

## How it works

```mermaid
flowchart LR
  ext["Chrome extension<br/>(shows a task once)"] --> server
  you["You<br/>app · Telegram · Claude Desktop"] <--> server["Walaa server<br/>FastAPI on :4317"]
  server --> skills["Skills<br/>Playwright"]
  server --> blocs["Blocs & agents"]
  blocs --> tools["Tools & store<br/>official APIs"]
  blocs --> ai["AI<br/>Claude · ChatGPT · Gemini · Ollama"]
  blocs --> ssh["Your servers<br/>SSH"]
  skills -. risky step .-> ask{{"Needs you"}}
  blocs -. risky step .-> ask
  ask -. yes / skip / stop .-> you
```

- **Extension** (`extension/`): records on the sites you allow, for that session only.
- **Server** (`walaa/`): Python and FastAPI. It serves the app, runs skills, blocs, agents and schedules, and keeps everything in `data/` (or `/data` in Docker).
- **App** (`frontend/`): React and MUI. Built into `frontend/dist/` and served at `/app`.
- **Search:** your own SearXNG runs next to Walaa in Docker, so it never scrapes Google.

---

## Get started

| Where | How |
|---|---|
| **Your computer, with Docker** | `docker compose up -d` in a folder with [`docker-compose.yml`](docker-compose.yml), then open http://localhost:4317 |
| **Your Windows computer** | Python 3.11+, Node.js and Chrome, then double-click **`start.bat`**: the first time it sets everything up, then it starts Walaa and opens it in your browser (`start.bat --restart` or `--stop` from a terminal) |
| **A server** (Dokploy, Coolify, any VPS) | The same `docker-compose.yml` with `WALAA_PUBLIC_HOSTS=your.domain` and `WALAA_TRUST_PROXY=1`, behind https |

Then open the app. **Setup** walks you through the rest: where your keys are kept, your AI (a key or a local model), Telegram, the tool store, servers and people. Get the Chrome extension from **Tools & store → Sites & extension** (download, then **Developer mode → Load unpacked**) to teach tasks. It asks Chrome for each site when you first record there, never for every site, and Walaa decides what it may do.

![Setup: where your keys go, your AI, Telegram, and the rest](docs/images/setup.png)

Prebuilt images for amd64 and arm64 are published on each release as `ghcr.io/yassinessadi/walaa`. They are signed with cosign and carry an SBOM and build provenance. See [Prebuilt images and releases](docs/GUIDE.md#prebuilt-images-and-releases).

Step by step: [Setup (once)](docs/GUIDE.md#setup-once) · [Docker](docs/GUIDE.md#docker) · [On a server (Dokploy)](docs/GUIDE.md#on-a-server-dokploy) · [Setup in the app](docs/GUIDE.md#setup-everything-from-the-app)

---

## Safety, built in

- **Risky steps always ask:** send, pay, delete, confirm, publish and post (also in French and Arabic). It waits for you and never guesses.
- **Only the sites you allowed:** the extension records only there, and a skill refuses to act anywhere else.
- **No passwords or cards** are recorded; when a skill reaches such a field, you type it yourself.
- **Keys** live in Walaa's vault (encrypted on Windows) or in a `.env` file, your choice in Setup. The app never shows a key back, only its last 4 characters.
- **On a server:** sign-in with roles, a host check, sign-in limits and an activity log. SSH is owner-only, uses its own key, confirms the server's fingerprint once, and asks for the owner's password for each command.
- **Official APIs only:** no bot-detection tricks and no automated Google searches. Walaa never logs in to an account as you.
- **Deleted things go to the trash** for 7 days first.

More in [Safety rules built in](docs/GUIDE.md#safety-rules-built-in) and [SECURITY.md](SECURITY.md) (how to report a problem).

---

## Learn more

The [full guide](docs/GUIDE.md) covers every page and command:

- [The dashboard](docs/GUIDE.md#the-dashboard) · [Find for me](docs/GUIDE.md#find-for-me-find-anything) · [Telegram](docs/GUIDE.md#telegram-walaa-on-your-phone) · [Claude Desktop](docs/GUIDE.md#claude-desktop-manage-walaa-by-chatting)
- [Blocs (lang-bloc)](docs/GUIDE.md#blocs-lang-bloc-your-own-little-programs-in-plain-words) · [The Bloc language](docs/BLOC.md) · [Plugins](docs/PLUGINS.md) · [Tools and connectors](docs/GUIDE.md#tools-youtube-web-browser-spreadsheets) · [Run a skill on a schedule](docs/GUIDE.md#run-a-skill-on-a-schedule)
- [People & access](docs/GUIDE.md#people--access-accounts-roles-and-tokens) · [Servers (SSH)](docs/GUIDE.md#servers-ssh-commands-on-your-own-servers) · [Try it on the practice page](docs/GUIDE.md#try-it-on-the-practice-page)

## For developers

```
python -m venv .venv && .venv\Scripts\activate
pip install -r requirements.txt && python -m playwright install chromium
python -m walaa server                      the server and the app on :4317
                                            (it builds frontend/ into frontend/dist by itself
                                             when its code changed; --no-build to skip)
python -m pytest -q                         the tests
```

Python 3.11, FastAPI and Playwright on the server, React, MUI, React Flow and Vite in the app. Code, comments and commits are in English; Arabic text works everywhere (UTF-8). See [Tests](docs/GUIDE.md#tests), [Code style](docs/GUIDE.md#code-style) and [the dashboard code](docs/GUIDE.md#for-developers-the-dashboard-code).

## License

Walaa is free for any noncommercial use: personal use, learning, research, hobby projects, schools, charities and public bodies. You may read, change and share the code under the [PolyForm Noncommercial License 1.0.0](LICENSE.md); keep the license and its `Required Notice` line with any copy.

**Commercial use needs the author's written agreement first.** That includes selling it, offering it as a paid service, or using it to run a business. Ask through [GitHub](https://github.com/yassinessadi).
