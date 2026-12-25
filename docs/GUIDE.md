# Walaa: the full guide

Everything Walaa does, in detail. New here? Start with the [README](../README.md).

Show Walaa a task once in Chrome, and it learns to do it for you. It asks before anything risky.

## How it works

```
Chrome extension  ──►  Python server  ──►  data/recordings/*.json
 (watches only the       (FastAPI on localhost:4317,
  sites you allow)        nothing leaves your PC)
                                │
                     python -m walaa skill
                                │  (optional: Claude names variables, rewrites
                                │   steps, suggests extra checkpoints)
                                ▼
                  data/skills/<name>/SKILL.md + skill.json
                                │
                     python -m walaa run
                                ▼
              Playwright runs it in Chrome, asks you before risky steps
```

| Part | File | Job |
|---|---|---|
| Recorder | `extension/` | Records clicks, typing and choices on allowed sites only. Never saves passwords or card numbers. (Chrome extensions must be JavaScript; everything else is Python.) |
| Server | `walaa/web/server.py` | Saves recordings on your computer, serves the app at http://localhost:4317 and a practice page at `/demo`. |
| App | `frontend/` (built into `frontend/dist/`) | The new web app (React + MUI) at http://localhost:4317/app: home, **Needs you**, and the visual editor that builds blocs by dragging steps, tools and agents (`/app/editor`). |
| App | `frontend/` (built to `frontend/dist/`) | Make skills from recordings, run and schedule them, answer "Go ahead?", see the history, add tools and connectors. |
| Skill writer | `walaa/skills/build.py` | Cleans the recording, finds what changes between two runs, writes `SKILL.md`. |
| AI skill writer | `walaa/ai/core.py` | Asks Claude to give variables clear names, describe steps in plain words, and suggest extra "asks you first" checkpoints. Optional. |
| Runner | `walaa/skills/runner.py` | Runs a skill with Playwright, asks before risky steps, refuses other sites, opens “result #1” of lists, reads what you asked it to, asks the AI when a page changed, logs every run in `data/runs/`. |
| Tools | `walaa/tools/` | The tools blocs, the agent, Telegram and Claude Desktop can use: YouTube, web, browser, spreadsheets, top titles. One file per tool; new ones (Excel, Google Sheets…) are added here. |
| Scheduler | `walaa/skills/schedules.py` | Runs skills at set times, inside the server (APScheduler). Schedules are in `data/schedules.json`. |
| Approvals | `walaa/core/approvals.py` | Steps waiting for your OK when nobody is at the keyboard, one file each in `data/approvals/`. |
| Commands | `walaa/__main__.py` | `python -m walaa server / list / skill / run / schedule / approvals / signin` |

### Folders

```
walaa/
  __main__.py      the commands (python -m walaa …)
  core/            data on disk: store, vault (secrets), settings, approvals, review (you check, then it goes on), lists (lists and notes), history
  skills/          skills: build (recording → skill), runner (Playwright), schedules, insights
  blocs/           the Bloc language (docs/BLOC.md): lang (statements, running), expr (expressions, library), graph (a bloc as nodes, for the editor)
  ai/              AI: core (asking a model), providers (Claude, ChatGPT, Gemini, local), assistant (Ask Walaa), agents (saved agents)
  find/            Find for me: finder, websearch (SearXNG, Brave), pages (Read this page)
  tools/           one file per tool: registry, youtube, web, sheets, titles, opener, keep (lists and notes)
  web/             server.py (FastAPI); the built app is in frontend/dist/
  channels/        telegram, mcp_server (Claude Desktop), claude_desktop (its setup)
frontend/          the app: React, MUI, React Router, React Flow (the editor), Vite, TypeScript
extension/         the Chrome extension
tests/             pytest
docker/            settings for the containers (SearXNG)
Dockerfile, docker-compose.yml
```

Older scripts that write `from walaa import runner` (or `toolkit`, `bloc`, `server`…) still work: the old names point to the new places.

## Setup (once)

You need Python 3.11+, Node.js (for the app) and Google Chrome. On Windows, double-click **`start.bat`**: the first time it runs **`setup.bat`** (creates `.venv`, installs the packages and the browser, builds the app), then it starts Walaa and opens the app in your browser. Keep its window open while you use Walaa; close it to stop Walaa. Double-click it again when Walaa is running already and it just opens the app. From a terminal: **`start.bat --stop`** stops Walaa, **`start.bat --restart`** stops it and starts it again (after an update, say). `python -m walaa stop` does the same anywhere: it stops only the server of this data folder (the process holding `data/server.lock`), never another program. (`setup.bat` alone sets up and opens VS Code, for developers.) Rather run it in Docker? See [Docker](#docker): one step with `docker-setup.bat`.

By hand, on any system:

```
python -m venv .venv
.venv\Scripts\activate          (macOS/Linux: source .venv/bin/activate)
pip install -r requirements.txt
python -m playwright install chromium
```

### Optional: connect an AI

Open the dashboard → **Settings → AI**, choose **Claude**, **ChatGPT** or **Gemini**, paste its API key and press **Test connection**. The key is encrypted with your Windows account (DPAPI) in `data/vault.json`; the dashboard can replace or remove it but never shows it again (only its last 4 characters). Without a key, Walaa keeps the rule-based skills and Find for me is off (or ask Claude Desktop to search and save results into Walaa).

### Optional: keys in a `.env` file

Every key can also go in a `.env` file next to Walaa (copy `.env.example`, which lists them all): `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TMDB_API_KEY`, `BRAVE_API_KEY`, `CONNECTOR_<NAME>_KEY` for a connector (`CONNECTOR_NEWS_KEY` for `news`), `WEBHOOK_<NAME>_URL` and `WEBHOOK_<NAME>_SECRET` for a web address, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` for Google Sheets and Gmail, `GOOGLE_VISION_KEY` for image search, `WALAA_FOLDERS=pictures=C:/Users/me/Pictures;docs=D:/Docs` for the folders Walaa may use (with `WALAA_PUBLIC_URL=https://your.domain` behind a proxy, so Google sends you back to the right address). It is handy with Docker or for setting up many computers the same way. A key saved in the app wins over `.env`; the app shows where each key comes from ("Key from .env", "From .env: TMDB_API_KEY"), and Remove or Disconnect only forget the saved one: take a line out of `.env` and restart Walaa to stop using it. `.env` is plain text, never committed (`.gitignore`) and never copied into the Docker image (`.dockerignore`); on a computer you share, the app's encrypted vault is the safer place.

**A model on your own computer (free, nothing leaves it):** install [Ollama](https://ollama.com/download) (or LM Studio and start its server), get a model in a terminal, then Settings → AI → **Local model** → **Find my models** → pick one → **Use the local model**. The address is `http://localhost:11434/v1` for Ollama and `http://localhost:1234/v1` for LM Studio; any OpenAI-compatible server works. If the address points to another computer, Settings warns you: what Walaa asks the model goes there.

Which model? On a laptop without a graphics card (tested on a 4-core i7-10610U, 16 GB): `qwen2.5:1.5b` answers in 5–25 s and is fine for writing blocs, naming things and small agents, but makes reasoning mistakes; `qwen2.5:3b` is the middle ground; `qwen2.5:7b` or `qwen3.5:4b` are better (and better in Arabic) but take a minute or more per answer. Walaa asks local models for answers that follow an exact JSON shape (structured output), turns "thinking" off and caps each answer, so even small models give answers Walaa can read. Ollama's default context is 4096 tokens: long pages are trimmed.

**Web search for a local model (off by default):** a local model can't browse, so under Settings → AI → Local → **Search the web for Find for me** you can let Walaa search for it. Choose an engine that allows programmatic use: your own [SearXNG](https://docs.searxng.org/) (for example `docker run -d -p 8888:8080 searxng/searxng`, then add `json` under `search → formats` in its `settings.yml`), or the [Brave Search API](https://brave.com/search/api/) with your key (encrypted in the vault like the AI keys). Walaa sends only the search words, opens the top 3 pages in a fresh hidden Chromium (no cookies, not your Walaa profile), gives the text to the model as data, and drops any link the model returns that Walaa didn't find. Without this, Find for me (and `find` in a bloc) needs Claude, ChatGPT or Gemini.

Then load the extension in Chrome. The easy way: **Tools & store → Sites & extension → Download**, unzip it, then:
1. Open `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. Click **Load unpacked** and choose the `walaa-extension` folder (or the repository's `extension` folder)
4. Pin the Walaa icon to the toolbar

The card's dot turns green (**Connected · v0.6.0**) once the extension says hello; it does every two minutes while Chrome is open.

**Walaa search, your new tab (0.9.0).** A new tab is Walaa search: the full search page described in **Walaa search** below (tabs, more pages, time and language, suggestions, the panel, Answer with AI, keys), through your Walaa. **Google** opens Google in that tab as if you typed it there (Walaa doesn't read it); 📷 opens Find by picture. In the address bar, type `w` and a space, then your words: suggestions appear under it. If Walaa isn't running, the page says so (Google still works). Rather keep Chrome's own new tab? Chrome asks when an extension changes it: press **Change it back**, and `w` still works.

**Two locks on the extension (0.6.0).** In Walaa, the card says what it may do (**Teach by recording**, **Read the page you're on**) and **Where** (a list of sites; empty means any site you allow in Chrome). In Chrome, the extension asks for nothing when you install it: when you press **Start watching**, Chrome itself asks you to allow those sites (and, the first time, to see the addresses you go to); the popup lists the sites under **Sites Chrome lets Walaa see**, each with **Remove**. **Read this page** uses only the tab you are on, when you press it. Walaa checks again when a recording or a page arrives from the extension and refuses what its rules don't allow. To publish it on the Chrome Web Store, `python -m walaa extension pack` makes the package and `extension/store/` has the listing and privacy texts; `python -m walaa extension status` shows its state.

In VS Code, pick the `.venv` interpreter (Ctrl+Shift+P → *Python: Select Interpreter*) so new terminals use it.

## The dashboard

Start the server (`start.bat`, or `python -m walaa server`; add `--open` to open the browser when it is ready) and open **http://localhost:4317** in your browser.

Every page is in the app (React + MUI); http://localhost:4317 opens it (`/app`). The side menu has four groups: **Home** (with **Ask Walaa**), **Needs you** (approve, skip or stop the steps waiting for you, and check what a bloc found before it goes on; the red count in the top bar) and **Lists & notes**; **Build**: **Skills** (each skill's page: test run, ask-me-first switches, skip or bring back a step, schedules, change it in words, the time it saves you, start a bloc with it), **Teach a task**, the **Blocs editor**, **Agents** (your saved agents, their model and tools; **Use in a bloc** starts a bloc with one) and **Tools** (below); **Run**: **Automations** (every skill schedule and every bloc with a time, by next run, with Stop), **Find for me** and **History** (skill runs and bloc runs, with filters, pictures, "Go on from step N" and clearing, and **Step by step**: what each bloc and agent did); **Connect**: **Servers (SSH)**, **People & access** and **Settings** (AI, Telegram, Claude Desktop, trash, appearance, privacy). The top bar shows whether the AI is ready. While the extension records, the app turns dark with a timer and the steps it saw, so you always know it is watching. Light / dark / system colors: the button at the top right, or Settings → Appearance. The old dashboard is gone: `/classic` now opens the app. If the app isn't built, the server says how to build it (`cd frontend && npm install && npm run build`).

- **Home**: a greeting, quick buttons (Teach a task, Find for me, New bloc, Agents, Lists & notes), what Walaa did for you this week ("I saved you 2 h 10 min", once you tell it how long each task takes you by hand), runs, skills that are on, and mistakes. Below that: anything that needs your OK (a review opens right there), **Working now** (the skill and the blocs running, with Stop), your skills with their last and next run, today's log, **Your lists**, and **"I noticed something"** cards. What you typed in Ask Walaa and its proposal stay after a reload (kept in this browser for a day).
- **Ask Walaa** (top of Home): say what you want in your own words, in any language ("add an order for Sara, 450 DH", "ابحث لي عن ايفون 13 مستعمل", "every morning check PS5 prices and tell me the cheapest"). Walaa proposes **one** action in a sentence: run a skill (with its values filled in, which you can change), run a bloc, put a skill on a schedule, write a bloc for a bigger job (several steps, conditions, repeating, combining skills), search with Find for me, open a site in your browser ("open youtube lofi"), or teach a new task. **Nothing happens until you press the button**, and a skill still stops at every risky step. Walaa only offers skills, blocs and values that exist: a name the AI made up becomes "I don't have that yet" with **Write a bloc for it** / **Show it once**. Sent to the AI: your words and the names, tasks and value names of your skills and blocs (with a local model, nothing leaves the computer). Tested with `qwen2.5:1.5b`: 8–20 s an answer, and it picked the right action for most requests.
- **Teach a new task**: describe the task in your own words. With a key in `.env`, Claude works out the task name, the sites to watch, when it happens and how long it takes; without a key you fill these in yourself. Press **Show me once** and the extension pre-fills its popup with the same task and sites. Then pick your recordings and press **Make skill**.
- **While you record**, the dashboard turns dark: the only sites being watched, a timer, and each step as Walaa learns it. Password, card and code fields show as "private, not saved".
- **Review a skill**: the steps (values that change are violet tags; steps that ask you first are amber), **Edit in words** (with a key), a schedule (weekdays / every day / Mondays at a time), **Ask me before…** switches, and the minutes the task takes you by hand. Sending, paying, deleting and publishing steps, and secret fields, are locked: they always ask.
- **Skills**: four ways to make something new sit at the top: **Record it once** (Teach a task), **Show it on the desktop** (Teach on the desktop, see Desktop apps below), **Build it from steps** (the Blocs editor) and **You check, then it acts** (opens the *Find, check, keep* example). Below them, **Ready-made tasks** shows long examples (a daily orders summary: today's orders, the money and the best sellers in one message; a competitor price watch that reads a competitor page for each product and warns you in an Excel report where they are cheaper; restock from stock, which finds what is below its limit, lets you check, and emails the order sheet to your supplier with your yes; weekly offers, where the AI writes the post you check before it goes to your Telegram channel; a reply desk where agents read and draft, and you approve each reply; COD order confirmation; product research into Excel and a Google form; a desktop organizer), with the tools each one needs. **Open in the editor** loads it as a draft; nothing runs until you run it. Press **Select** to delete several at once; a "maybe a copy" chip marks skills that look the same. Each skill shows its success rate; its page has the track record (see runs, clear history), **Change it in words**, and **Make it part of a bigger task**, which opens a bloc that runs the skill, so one skill can become a step in a long task with conditions, loops, questions to you and other skills.
- **History**: skill runs and bloc runs, filtered by skill and by result (worked / didn't work / stopped / waiting). Delete one run with ×, or **Clear history** for one skill, one result, or runs older than N days. Results are in plain words ("The page didn't have what the skill looks for").
- **Needs you** and **Tools & store → Sites & extension** (the Chrome extension, and each site you allowed: its skills, schedules, recordings and success rate, **Teach a task here** and **Sign in to a site**; everything else stays hidden).
- **Light or dark**: the moon button at the bottom of the menu, or Settings → Appearance (Auto follows Windows). Kept in this browser only.
- **Simple or advanced mode**: the **Advanced mode** switch at the bottom of the menu. Simple (the default) shows what you need every week: Home, Needs you, Lists & notes, Skills, Teach a task, Tools & store, Automations, Search, History and Settings. Advanced also shows the **Blocs editor**, **Agents**, **Servers (SSH)** and **People & access** in the menu, **Plugins**, **Addresses** and **Make a connector** in Tools, and **New bloc** and **Agents** on Home. It only hides menu items and buttons: every page still opens from its link and nothing is turned off. Kept in this browser only.
- **Language: English or العربية**: the owner chooses it under the menu (next to Advanced mode) or in **Settings → Appearance**. It is a setting of Walaa, not of one browser: the app turns right to left in Arabic, error messages from the server come in Arabic, and so do your Telegram bot's replies, buttons and command menu. Names you gave (skills, lists, blocs) and the Blocs language itself stay as you wrote them. Translations are plain files you can read and fix: `frontend/src/i18n/ar.ts` for the app and `walaa/i18n/ar.json` for the server and Telegram; a text with no translation simply shows in English.
- **Search** and **Find for me**: see below.

The orb is Walaa's presence: calm when idle, pulsing while working, amber when it needs you.

Only one skill runs at a time (runs from the dashboard and from schedules wait for each other). A run started from the dashboard asks for approvals in the dashboard.

The server answers only on `localhost`, and it accepts actions (run, approve, delete…) only from the dashboard itself, the Walaa extension, or programs on your computer. A web page you visit can't start a run or approve a step. Fonts are stored in the project, so the dashboard loads nothing from the internet, except the pictures of listings from a page you gave Walaa.

### People & access: accounts, roles and tokens

Out of the box Walaa has no accounts: it answers only on this computer and nobody signs in, as before. To share it, or to host it on a server, open **People & access** and create the **owner** account. From then on everyone signs in, here too.

- **Roles:** an **owner** may do everything, including people, keys, connectors, settings and emptying the trash; a **member** builds, runs and approves; a **viewer** only looks. Every approval is signed with the name of who decided it.
- **Passwords** are kept only as scrypt hashes (`data/auth/users.json`), at least 10 characters. After 5 wrong tries in 15 minutes, that name is refused from that address for a while. A new password, or turning someone off, signs them out everywhere. The owner can add people, change roles, set a new password, turn people off or remove them; the last owner can't be removed or lowered.
- **Sign-in** is a cookie (`walaa_session`, HttpOnly, SameSite=Strict, Secure over https) that lasts 30 days.
- **Access tokens** (`wla_…`) let programs act as you: **Your account → Access tokens**. Each token is shown once; Walaa keeps only its fingerprint. A token never has more rights than its person, can end after 30/90/365 days, and can be stopped any time. Programs send it as `Authorization: Bearer wla_…`.
- **The extension (0.5.0):** popup → **Connection**: the server address (default `http://localhost:4317`) and your token.
- **Claude Desktop on this computer** uses a member token Walaa makes for it (`data/auth/machine.token`), so it keeps working after you create accounts.
- **This computer may come in without signing in:** a switch in People & access, off by default. It lets in only requests from this computer itself (127.0.0.1 and a `localhost` address), never from the network or Docker.
- **Activity:** People & access → Activity lists sign-ins, wrong passwords, changes to people and tokens, and every action (not every page view), with who did it (`data/auth/activity.jsonl`).

**On a server** (see **On a server (Dokploy)** below), set `WALAA_PUBLIC_HOSTS` to the names it is reached at, e.g. `WALAA_PUBLIC_HOSTS=walaa.example.com`, and put it behind https (Caddy, nginx). Until the owner exists, such a server answers only "Create the owner account first", and creating it needs the **setup code** printed in the server's console (or `docker compose logs walaa`), so a stranger can't claim it first.

Endpoints: `GET /auth/me`, `POST /auth/setup`, `POST /auth/sign-in`, `POST /auth/sign-out`, `POST /auth/password`, `GET` / `POST /auth/tokens` (`?everyone=true` for the owner), `DELETE /auth/tokens/{id}`, `GET /auth/activity?who=&limit=`, `PUT /auth/settings` (`localOpen`), `GET` / `POST /users`, `PATCH` / `DELETE /users/{id}`. Without sign-in an endpoint answers 401 with `"signIn": true` (or `"setup": true`); without the right role, 403.

### Servers (SSH): commands on your own servers

Off until the owner turns it on in **Servers (SSH)** (owner-only, in the Connect group). Walaa uses the OpenSSH client already on the computer (Windows 10/11 have it; the Docker image too).

1. **Walaa's key:** press **Make Walaa's key**. Walaa signs in with its own ed25519 key, never a password (password and keyboard sign-in are turned off for every connection). The private half stays in `data/ssh/`; add the public half to the server once (the page shows the line to paste). A user with only the rights Walaa needs is safer than root.
2. **Add a server:** a name (`web-1`), its address, port and user. Walaa reads the server's fingerprint and shows it; check it on the server (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`) and press **It matches: trust it**. Walaa keeps it in `data/ssh/known_hosts` and refuses the server if it ever changes. Your own `~/.ssh/config` is never read, and every connection turns off agent, X11 and port forwarding, local commands and proxy jumps, and never lets the server add keys to Walaa's known_hosts.
3. **Use it:** in a bloc, `use tool ssh.run with server = "web-1", command = "df -h" -> disk`; an agent with `can use tool ssh.run`. **Every command asks in Needs you first**, showing the exact command, and **only an owner can answer** (members see it but can't approve it). Once Walaa has accounts, **approving it needs the owner's password typed again**: a stolen session, an open laptop or a tapped Telegram button can't run a command (Telegram, the command line and the editor's run panel send you to Needs you; skipping or stopping needs no password). Wrong passwords count toward the sign-in limit. Commands on that server's **Runs without asking** list don't ask: `uptime` allows exactly that; `systemctl status *` allows it followed by plain words, never `; | & $`, quotes or other shell signs. The list starts empty.
4. The page also has **Run a command yourself** and **Test the connection** (runs `true`). Every command, from anyone or anything, goes into People & access → Activity with its exit code. Output is cut at 20,000 characters; a command stops after its timeout (60 s, at most 10 minutes).

Endpoints (owner only): `GET /ssh`, `PUT /ssh/settings` (`enabled`), `POST /ssh/key`, `POST /ssh/servers` (`name`, `host`, `port`, `user`), `POST /ssh/servers/{name}/trust` (`fingerprint`), `PUT /ssh/servers/{name}/allow` (`commands`), `POST /ssh/servers/{name}/test`, `POST /ssh/servers/{name}/run` (`command`, `timeout`), `DELETE /ssh/servers/{name}`. An approval with `"ownerOnly": true` answers 403 to anyone but an owner; with `"stepUp": true`, approving it needs `"password"` in the body (and `"username"` when this computer came in without signing in).

### "I noticed something"

These suggestions come **only from what Walaa already keeps**: your skills, runs, recordings and schedules. Walaa does not watch anything extra to make them, and a suggestion only offers; you start every recording and every schedule yourself.

- You ran a skill by hand 3 times in two weeks, and its last run worked → *schedule it?*
- A skill failed twice in a row → *the page may have changed; show me again?*
- A skill waited for you twice and nobody answered → *another hour, or ask less?*
- Two recordings of the same task and no skill yet → *make the skill?*
- One recording → *show me once more, changing only what changes.*

### Walaa search (a search engine of your own)

**Search** (in the menu, `/app/search`, and Chrome's new tab with the extension 0.9.0) is a full search page on your own search engine of Settings → AI: SearXNG (free, private) or the Brave Search API with your key. Only your words go to the engine. It has two tabs: **Search the web** (this page) and **Find for me** (below, `/app/find`); old links to either still open the right tab.

- **Tabs**: **All**, **Images**, **News**, **Videos**. **More results** brings the next page (up to 10 pages). **Any time** (past day, week, month, year) and **Any language** (English, العربية, Français, Español, Deutsch) narrow it.
- **Suggestions while you type** (SearXNG's autocompleter, when it has one set, or Brave's Suggest API), **Did you mean…** for a misspelled search, **Related searches** at the end.
- **The panel on the side**: a short page about what you searched (from Wikipedia and Wikidata through SearXNG, or Brave's infobox) with its picture, facts and links, and the engine's quick answers.
- **Answer with AI** (when you press **Answer**, or on every search if you tick it): the AI of Settings reads the first results and opens the first 3 pages in a fresh hidden browser (no cookies, not your profile; never this computer or the home network), then writes a short answer in the language of your question. Each claim has its source number; a number that isn't one of the sources is removed. With Claude, ChatGPT or Gemini in Settings, your question and those pages' text go to that company.
- **Images**: a wall of pictures; click one to see it big, **Visit the page**, or **Find look-alikes** (Find by picture with that picture).
- **Search by picture** (📷 in the box) opens Find by picture.
- **Your tools answer too**: a tool you installed can answer a search with a card above the results, saying which tool it comes from. From the Store: **Weather** (`weather Rabat`, `météo Paris`, `طقس Rabat`; it finds the place with **Places**, so install both), **Wikipedia** (`wiki Casablanca`) and **Public holidays** (`holidays MA`). Only when your search has one of the tool's words: its words (the rest of the search, like `Rabat`) then go to that tool's own service (Open-Meteo, Wikipedia, Nager.Date), as when a bloc uses it, and nothing is asked for any other search. Only actions that read answer; one you switch off in Tools never does. The start page lists the tools that answer; any connector can, with a `search` part in its file (see *Connectors*). `GET /search/tools?q=`.
- **Save** (beside the tabs, also on Find for me's results): the results **to a list** (Lists & notes; a result already in it isn't added twice), **as a spreadsheet** (`data/sheets`, opens in Excel; a sheet with that name is replaced only after you say so), **in a note** (numbered links, added at the end) or **Download CSV**. It uses the `lists`, `sheet` and `notes` tools.
- **In blocs, agents and the editor**: `use tool web.search with query = "cats", tab = "images", page = 2, time = "week" -> found` (tab `all`, `images`, `news` or `videos`; each result has rank, title, url, snippet, and image, date, source when it has them), `use tool web.answer with query = "…" -> a` (the AI's answer with its sources: `a.answer`, `a.sources`) and `use tool web.ask_tools with query = "weather Rabat" -> cards` (what your tools answer, as on the page).
- **Keys**: <kbd>/</kbd> to search, <kbd>↓</kbd> <kbd>↑</kbd> (or <kbd>j</kbd> <kbd>k</kbd>) through the results, <kbd>Enter</kbd> to open one.
- **Safe search** is always on (moderate; strict for Brave's pictures).
- When your SearXNG's own web engines give nothing (SearXNG pauses an engine for a while after it refuses or limits it), the **All** tab asks it again with other web engines it has, by name, even turned off: Bing, DuckDuckGo web, Yahoo, Brave, Mojeek, Startpage, Qwant, Wikipedia, Wikidata (never Google). The page says so.
- When nothing comes back at all, the page says which engines of your SearXNG didn't answer and why (SearXNG pauses an engine for a while after it refuses or limits it). Turning on more engines in SearXNG's settings helps.

### Find for me (find anything)

A search runs in the background: reload the page, leave it or close it, and it goes on. Back on **Find for me** you see it still searching, with what it is doing now ("Searched the web for …", "Found 8 pages; the local model is picking the best"), and it opens the result when it ends. Home's **Working now** shows it too. (`POST /finds/start`, `GET /finds/jobs`, `GET /finds/jobs/{id}`; `POST /finds` still waits for the answer.)

One search box for anything: a thing to buy, a place (a café, a pharmacy, a garage), a video, an article or a how-to, a service. **More options** adds where, a budget, what matters to you and the order. Results show as a **grid** (with pictures) or a **list**; **Export CSV** (opens in Excel, Arabic included) or **JSON**; **Repeat it…** opens a bloc that runs the same search every morning and tells you the best result (you can change the time, nothing is saved until you press Save); **Delete** one search or **Clear all**. Walaa won't look up private individuals.

With an AI connected in Settings, it searches the web (Claude with its web search tool, ChatGPT with web search, Gemini with Google Search, a local model through Walaa's search if you turned it on). With Google Search on, Gemini can't be held to a JSON answer; when it answers in plain words, Walaa makes one more call, without searching, that only rewrites that same answer as JSON. **Test connection** shows when the AI company answered with another model than the one you chose (Google may send an older name to a newer model) and returns a list with price, seller, place, rating and reviews, the best pick for you and why, and buying tips. **Only what you type in that form is sent**, nothing else of yours. Only `http(s)` links are kept, and searches are saved in `data/finds/` on your computer. Walaa never buys or pays: you open the seller's page yourself.

**Walaa knows what you searched for** (a product, a place, a person, a video, or something else) and shows it to match: a product shows its price, seller and **Open offer**; a place shows its address, opening hours, phone (tap to call) and a **🗺 Map** link; a video shows its channel, length and **▶ Watch**. **✨ AI review** asks the connected AI to compare the results it found: a short verdict for the search, and for each result a review with ✓ good points and ✗ weak points. The AI gets only the results already on screen.

**People:** only public figures (artists, athletes, officials, companies' public pages), with a "Public information only" note. Walaa never looks for a private person's Facebook, Instagram, address or phone, and drops social-media profiles from person searches.

#### Find by picture

**Find for me → By picture**: drop a picture, paste it (Ctrl+V), give its `https://` address or one of your folders' pictures (`shop/bag.jpg`). Draw a box around one thing to look only for it, or press **Find things in it** and click one. **Find things with** chooses what finds them: **auto** (on this PC: ONNX, YOLO, then your local vision model in Ollama), **ONNX** (fast, exact boxes for everyday things), **Local model** (rougher boxes, but it names each thing and writes a search for it) or **Claude** (your key in Settings; the page asks first, because the picture goes to Anthropic, and asks again for each picture). They are found once per picture and engine, so asking again is instant. Then choose **Live search** (the default) or **Classic**.

**Live search**, step by step, while you watch:

1. **Understand the picture.** Say what it is (**Let the AI decide**, Product, Place, Plant or animal, Something else) and choose the **Model that thinks**: your local vision model (Ollama), or Claude or Gemini with your key (the page asks first: your picture goes to Anthropic or Google). Press **Describe it**: it writes one line about the picture and a list of searches (the exact name, a plain description, other words, other languages). Remove a search with its ×, or type your own (you can also skip the model and type them all). When a person is in the picture, it describes what they wear or hold, never who they are; a portrait (a face, nothing else to look for) is refused: Walaa doesn't search the web for people from their photo. Draw a box around a thing (or press **Find things in it** and click one) and the live search describes, searches for and compares that part only.
2. **Find the pictures and look at each one.** **Where to look for pictures**: **Walaa search** (your search engine of Settings → AI: SearXNG's picture results, or Brave's Image Search API with your key; only words are sent) and, if you like, **Google Cloud Vision** (your key in Tools → Image search; it asks first, because your picture goes to Google). **Model that sees** segments each picture found: ONNX or YOLO (fast, on this PC), the local model (slower, names each thing), Claude or Gemini (asks first; only the pictures found are sent, never yours), or nobody (the whole picture only). **Compare each thing in a picture too**: each thing found is cut out and compared with your picture, and the closest counts, so a shop photo with your bag among other things still scores high. **Pictures looked at together** (1 to 8, 3 by default): choose what your computer handles in real time. **Pictures to look at, each round** (12, 24, 48, 96 or any number up to 200), spread over the searches. **Rounds** (2 by default): after a round, the model that thinks looks at your picture and the titles of the kept pictures (or of the 4 closest, when none reached your score), says what it learned and writes better searches (without a model, the words the kept pictures share); their tabs are added and looked at the same way. **Keep a picture from** sets the score from which a picture is kept: 83% for a product or a thing (the same thing looks almost the same), 75% for a place, a plant or an animal (two cats of a kind look alike, but less). It follows the kind you choose, or the one the model sees, until you move it yourself. **Then read the kept pages in my Chrome**: the Walaa extension (0.8.0 or later) opens each kept picture's page in a small minimized window, reads its real photo, price and stock, and closes it; only on the sites you allowed in Walaa and in Chrome (for a new site, Chrome asks you in a tab).
3. **Walaa Images, live.** Press **Start**: if you didn't press **Describe it**, the model that thinks looks at your picture first and its searches are added to your words, so pictures are found from the picture itself, not only your words. Every picture found is compared with yours by how it looks (CLIP vectors), never by its words. A full-width browser card opens with the search in its address bar and a tab per search. The pictures of the first search appear; a few at a time are looked at (a scan line while it segments, then the boxes of the things found, each with its score). A picture that reaches your score turns green and goes to **Kept**; the others are dimmed. Then it goes to the next search's tab, until every picture is looked at. The **lens** shows the last one big, with its boxes and which thing was the closest. Click any picture to see it in the lens; click a tab to look back. **Stop** ends early and keeps what was looked at. At the end the card adds two tabs: **All pictures** (every picture looked at, closest first, each opening its page) and **Map** (the similarity map; click a picture to open its page). The search is saved with your other picture searches.

**Classic** is the search below, with your folders, Google and Think deeper. Add words if you like ("but in red, under 500 DH"), choose where to look and press **Search**:

- **Your folders** (📁 chips): the pictures that look like it, with CLIP (ONNX) or YOLO (Ultralytics) vectors from Tools → Pictures on this PC. Nothing leaves the computer. With CLIP, your words count too. Vectors are kept while Walaa runs, so a second search of the same folder is quick (up to 300 pictures a folder).
- **The web, privately**: your local vision model (Ollama) names what it sees and writes the search; your search engine of Settings → AI finds pages (SearXNG also gives its picture results). Only words are sent; without a vision model, your words are the search. Never google.com.
  - **Think deeper** (on by default, 2 or 3 rounds): round 1, the local model says what it sees (kind, brand, model, colour, material) and writes several searches (the exact name, a plain description, Arabic, French). Each round's new pictures are compared with yours; the next round shows the model your picture and the titles of the closest look-alikes, it says what it learned ("these are Kickmaster playground balls, 8.5 inch") and writes better searches it hasn't tried. Without a model, the words the closest results share make the next search. It stops when the rounds are done or a round finds nothing closer. **How Walaa searched** shows every round live; click a search to see only its results. At most 3 results come from one site.
  - **Read the best pages** (on by default: 4, 6 or 8 pages): after comparing, Walaa opens the closest results' pages, four at a time, in a fresh hidden Chromium (no cookies, no sign-ins, not your Walaa profile). It only reads them: nothing is clicked, typed or sent, pictures, video and fonts aren't loaded, and any request to this computer or the home network is refused, redirects included. From each page's own product data (JSON-LD, `og:`/`product:` tags, microdata) it takes the real photo, the price and currency, whether it is in stock and the brand; the page's words are only data. The real photo is compared with yours (✓ **photo checked**) and the result moves up when it is closer than the search engine's thumbnail. Each card updates as its page is read; then **Lowest price** and **In stock only** sort and filter.
    - A page with no product data: if an AI is set up in Settings, it reads a short piece of the page's visible text for the price, currency, stock and brand only (the price shows **(AI)**). The text is marked as data, the answer must fit a fixed form, and an odd answer is left out. Without an AI, those pages keep what the search engine said.
    - Pages read in the last 6 hours aren't opened again: a repeat search is much faster.
  - **Every thing at once**: Walaa finds each thing in the picture (up to 4, the biggest first), cuts each one out and searches for each, side by side. **Every thing in your picture** shows a lane per thing (its cut-out, its search, how many results and the closest); click one to see only its results. Each thing's results are compared with that thing only, not with the whole picture. It needs Ollama or ONNX/YOLO to find the things; with a box drawn, it searches the box.
  - **Watch it work** (on by default): **What Walaa sees** shows a card for each page (up to 8) as the reading browser sees it, newest first: a dashed box where its product photo is, and beside it that photo, how much it looks like yours and the things found in it, live. Each card says what it is doing (comparing, finding the things, no product photo). Pages are read four at a time and each photo is compared on its own thread, so a slow photo doesn't hold the other pages. **See the things with** chooses what finds the things in each photo: auto (ONNX or YOLO: fast), the local model (slower: the cards fill in as it answers; Walaa waits up to 2 minutes after the last page) or Claude (asks first: the pages' photos go to Anthropic, never your own picture). Pictures and styles load for this (still no cookies, nothing clicked), and pages aren't taken from memory. **also in a window** opens the browser on this computer too; on a computer with no screen (a server, Docker) it reads hidden. The page pictures aren't saved.
- **Google Cloud Vision** (your key, Tools → Image search): the same picture, parts of it, pages that show it and look-alikes. **The picture goes to Google**, so the page asks first every time.

**Close match from** (83% unless you move it, 60 to 99%) says from how alike a result counts as close: its badge turns green, **Only close matches** keeps those, and **Think deeper** learns only from them. **Lowest price** and **In stock only** show only when the pages read were products (a price or stock was found).

Every result with a picture is then compared with yours: the thumbnails are fetched from their public addresses (never the home network, at most 3 MB each, kept in memory only) and the closest come first, with a "% alike" badge. **Map** shows the similarity map: your picture in the middle, each result closer as it looks more alike, lines between pictures that look alike, and one color per group of look-alikes (the same thing, or nearly). Point at a picture to see its links; drag it to move it (the pictures linked to it follow part of the way, your picture stays) and **Put back** to undo; a short click opens it. The search runs in the background like a words search, and **results show while it runs**: your folders' look-alikes first, then the web results, which move up as each picture is compared with yours. It is saved with your picture in `data/finds/pictures/<id>/`; **Delete** moves it to the trash. (`POST /finds/picture/take`, `POST /finds/picture/{id}/objects`, `POST /finds/picture/{id}/start`, `GET /finds/picture/{id}`.)

### Telegram: Walaa on your phone

Settings → **Telegram**: make a bot with [@BotFather](https://t.me/BotFather), paste its token, then tap **Open in Telegram** on your phone (or send the 6-digit code to the bot). The code works for 15 minutes and 5 tries; after pairing the bot answers only your Telegram account in a private chat and ignores everyone else.

- `/status`, `/skills` (with Run buttons), `/run <skill> name=value`, `/history`
- `/schedule <skill> weekdays 09:00`, `/schedules`, `/unschedule <id>`
- `/find used iPhone 13 under 4000 MAD Casablanca` (needs a connected AI)
- `/find desk lamp --images`: the same list, then the results' pictures as one album (`--pics`, `--photos` or `-i` work too). Without the flag, a **📷 Pictures** button under the list sends them later. Telegram fetches each picture from its public address itself; Walaa downloads nothing.
- `/teach every Monday I email unpaid invoices`: plans the task; you then show it in Chrome on the computer
- When a step needs your OK you get **Approve / Skip / Stop** buttons, with the step and the values it will use. Each approval is one tap by you; the message is updated if you answer in the dashboard instead.
- Runs started from Telegram or a schedule message you when they end.

Telegram's servers see these messages (step descriptions and values, never passwords or codes). The token is kept in the vault and never logged. The bot works while the Walaa server runs.

- `/blocs` (with Run buttons) and `/bloc <name> name=value` run your blocs.
- `/open youtube lofi`, `/open maps pharmacy Rabat`, `/open https://…` (or just “open google weather”, “افتح يوتيوب”): opens it in the browser **on your computer**. Only `http(s)` addresses.
- `/make every morning at 8 search PS5 offers in Rabat and tell me the cheapest`: the AI writes a bloc, Walaa checks it, and you get the script with **Save** / **Save and run** / **No**. Nothing is saved before your tap.
- `/youtube top 10 anime 2026`: the top 10 videos as a list with links, and a button to get what's new every morning. `/tools`: the tools and whether they're ready.
- When a run stops, the message has **↻ Go on from step N**.
- `/stop` stops the skill and the blocs running now. `/approvals` asks again for every step waiting for you. `/searches` lists your last searches.

**Options.** Every command explains itself: `/find --help` (or `/help find`) shows what it does, its options and examples. An option is `--name`, `--name value` or `--name=value`; a value with spaces goes in quotes. An option a command doesn't know is reported, never guessed (`walaa/channels/tgflags.py`).

- `/find used iPhone 13 --max 4000 --in Casablanca --sort cheapest --count 12`: also `--need "warranty"` (more than once is fine), `--used`, `--new`, `--site avito.ma`, `--sort best|cheapest|rating|closest`, `--images`.
- `/search Morocco football --news --time day`: a quick web search on your search engine, no AI: `--images` (as an album), `--videos`, `--time day|week|month|year`, `--site hespress.com`, `--lang ar`, `--page 2`, `--count 15`, and `--answer` for a short answer with its sources, written by the AI.
- `/youtube lofi --count 5 --order views` (`--new` for the newest), `/top anime 2025 --count 20 --deep --save "anime 2025"` (a new sheet only: it never writes over one you have), `/history --failed --count 20`, `/searches --show 1` (that search's results again).
- `/run price-watch --show --wait 60`, `/bloc price-watch --check`, `--try` (reading only: nothing is sent or changed) or `--text`, `/make … --now` (no questions first), `/skills invoice`, `/blocs price --errors`, `/tools youtube` (one tool's actions and values), `/tools --ready`.
- `/tool use -yt "lofi music"`: one action of any tool, now, plugins' and connectors' too. `-yt` is a short name; the words go in its first needed value and `name=value` sets any value (`/tool use -yt "lofi" count=5`, `/tool use weather.now latitude=34.02 longitude=-6.83`). `/tool -yt …` and `/use -yt …` do the same. An action that sends, posts, pays or deletes shows its question with **✓ Do it / ✗ No** first, and runs only after your tap. `/tool` alone shows a short how-to; `/tool help` lists every tool there is now with the short names of its actions, new tools and plugins included. Walaa's short names: `yt`, `video`, `news` (web.search with tab=news), `s`, `pics`, `ask`, `read`, `wiki`, `map`, `gh`, `top`, `note`, `notes`, `todo`, `list`, `sheets`. A connector or plugin gives its own with `"alias"` on an action. Make yours: `/tool alias pr = sheet.read sheet=prices`, then `/tool use -pr`; forget it with `/tool alias pr off` (kept in `data/tool-aliases.json`, at most 100). On your desktop (the apps you allowed in Tools → Desktop): `/tool use calc "10 + 4 = ?"` works it out in Calculator and answers 14 (`desktop.calc`, numbers and + - × ÷ ( ) % only), `/tool use notepad "buy milk"` opens a new Notepad and writes it there, added and never typed over, and you save it (`desktop.write`). In your own words: `/tool do "write my shopping list in Notepad"` is `/ask`: Walaa proposes it and waits for your tap. In `/tool …`, `name=value` is only a word name before `=`, so `10 + 4 = ?` stays one sum.
- A long answer comes in up to 4 messages, cut between lines.
- **Just write what you want**, in any language (needs a connected AI): “run my price watch”, “every Monday at 9 run new-order”, “put some lofi on YouTube”. Walaa proposes **one** thing (run a skill or bloc, schedule it, search, open a site, write a bloc, plan a task) and does it only when you tap **Do it**. If nothing you have can do it yet, it offers to **write a bloc for it**. Without an AI, it offers Find / Teach.

**The bot doesn't answer the pairing code?** A bot can deliver its messages to only one place. If it was used with another service before, it still has a *webhook* there and Telegram sends your messages to that service, never to Walaa. Settings shows "Your messages don't reach Walaa" with the service's host name. Press **Use this bot only for Walaa** (Walaa removes the webhook; that service stops getting this bot's messages), or make a new bot with @BotFather. Walaa never removes a webhook by itself. "Another program is reading this bot" means a second Walaa (or another program) uses the same token: close it.

### Claude Desktop: manage Walaa by chatting

Settings → **Claude Desktop** → **Add Walaa to Claude Desktop**, then quit Claude Desktop (tray icon → Quit) and open it again. It writes a `walaa` entry in `claude_desktop_config.json` (a `.bak` copy is kept). Claude Desktop then starts `python -m walaa mcp`, a local MCP server whose tools call the Walaa server, on your Claude plan with no API key.

Claude can see status, skills, runs, schedules and suggestions, run and schedule skills, plan a new task, make a skill from recordings, save web results it found into Find for me, use Walaa's tools (`list_tools`, `use_tool`: search YouTube, keep rows in a sheet…) and go on with a run that stopped (`resume_run`). **It has no tool to approve, skip or stop a step**: those stay with you, in the dashboard or Telegram.

- **Why a call failed.** Every failure reaches Claude as a code, the reason and the next step, e.g. `needs_key: … Next: paste the key in Tools`. The codes: `missing_value`, `invalid_value`, `unknown_tool`, `unknown_action`, `needs_key`, `not_ready`, `not_allowed`, `not_found`, `needs_approval`, `switched_off`, `upstream_error`, `timeout`, `internal`. A crash is logged in the server window as `[crash] …` with keys, tokens and passwords replaced by `•••`.
- **Skills and blocs together.** `walaa_status`, `list_runs` and `list_schedules` list both, each with its `kind` (`skill` or `bloc`), and say `count: 0` when there are none. `run_bloc` gives back a run id; `get_run(id)` (read-only) shows how it went: its messages, result, error and line, and whether it waits for your OK. `list_skills` also lists damaged skill files, with the reason.
- **Short answers.** `use_tool` gives back the useful fields of a connector's answer (Wikipedia: title, extract, url…; GitHub: tag, notes, url…); `raw=true` gives everything. Blocs and the dashboard always get the whole answer. `list_tools` leaves out icons (`details=true` for everything). Open-Meteo's `weather_code` comes with its words next to it (`weather: "overcast"`).
- **Folders.** `files.folders` names the folders Walaa may use (names only, no paths); a folder it may not use says which ones it may.
- **Sheets, lists and notes** that don't exist fail the same way: `not_found` (before, `sheet.read` gave back an empty sheet).

The bloc checker gives **errors** (a bloc that can't run: an unknown tool, action or bloc, a missing value a tool needs, bad wording) and **warnings** (it runs, but: a skill, bloc or agent that doesn't exist yet, a tool that isn't ready, a word that should be in quotes, a result nothing uses, an input still holding its example value). It checks again just before a run, so a bloc whose skill was removed stops at that line instead of ending as done. A bloc input that still has its example value (`https://example.com/…`, `…`) is not run on its schedule. In blocs, `'single quotes'` around a whole value work like double quotes.

Settings → **Your country** (two letters, e.g. `ma`) makes Maps look there first when you don't name a country; `countrycodes = all` looks worldwide.

### Write blocs in VS Code

`editors/vscode-bloc` is a VS Code extension for `.bloc` files: highlighting, errors and warnings as you type (Walaa's own checker, the same as the Blocs page), completion of statements, your tools and their values, skills, blocs, agents, names and their parts after a dot, the values of each function as you type, go to definition, an outline, hover help, and **Format Document**. Install it with `python editors/vscode-bloc/pack.py` then `code --install-extension dist/bloc-0.2.0.vsix`. It talks to `python -m walaa bloc serve`, which only reads (it never runs or saves a bloc, never calls an AI). `python -m walaa bloc format x.bloc` prints the tidy text. See its [README](../editors/vscode-bloc/README.md).

### Say what you want: Walaa asks, writes, tries, then you decide

On Home, **Ask Walaa**: when the best answer is a new bloc, Walaa goes through four steps (`walaa/ai/understand.py`), and the same in Telegram with `/make`:

1. **Understand.** It says the job in one sentence ("I understood: email the supplier what is low") and asks only what it can't do without: which sheet, whose address, which page. At most 3 questions, in your language. Answer them, or press **Write it anyway** (`/skip` in Telegram): what's missing becomes an input you fill in later, never an invented address or link.
2. **Write.** The bloc writer gets your words and your answers.
3. **Try, reading only.** The bloc runs once with your real data: it reads your sheet, the pages, a search. Every step that sends, posts, pays, deletes, moves, opens or runs something (a skill, the desktop, SSH) is **not done**: it is listed with the very question Walaa would ask you ("Send this email from your Gmail? To: …"). An input still showing its example value is asked for first.
4. **You decide.** **Save**, **Save and run**, or **Change it in the editor**. Saving never takes the name of a bloc you have.

Claude Desktop can do the same with `try_bloc` (read-only). Endpoints: `POST /plans/understand`, `POST /plans/write`, `POST /blocs/try`, `POST /blocs/new`.

### Blocs (lang-bloc): your own little programs, in plain words

The **Blocs** page lets you extend Walaa without writing Python. A bloc is a text file (`data/blocs/<name>.bloc`) in the **Bloc** language, one statement per line. It is a real language when you need one: records (`{title: "PS5", price: 300}`), changing one part (`set offer.price = 250`), small functions (`filter(offers, o => o.price < 300)`, `offers.map(o => o.title)`), your own errors (`fail "…"`, caught by `try`) and libraries (`import money`, then `money.total(cart)`). The whole language is in [docs/BLOC.md](BLOC.md); `bloc run file.bloc` (`bloc.bat` on Windows) runs one from a terminal, and finds the blocs it imports next to it. See `examples/bloc/`.

```
bloc "Price watch"
about "Looks for offers every morning and tells me the cheapest"
when weekdays at 09:00
input item = "PS5"

find "used {item} in Rabat" -> offers
if {offers.count} is 0:
  stop "No offers today"
ask me "Tell my brother about {offers.first.title}?" -> ok
if ok:
  tell me "Cheapest: {offers.first.title} at {offers.first.price}"
```

What a bloc can do: `set`, `tell me` (dashboard, and Telegram if paired), `ask me` (waits for your yes/no), `ask ai`, `find` (web search), `run skill … with …`, `use bloc …` (a bloc as a tool, with `return`), `teach`, `schedule skill`, `wait`, `stop`, `if / else if / else`, `repeat N times`, `for each … in …`, and:

- `agent "deal hunter" -> best:` with `goal "…"`, `can find, read page, tell me, ask me` and `max steps 6`: a small agent inside Walaa that picks its own steps with the connected AI, but only among the tools you list (at most 10 steps). It never runs the same search twice; if it runs out of steps, one last call writes the answer from what it found.
- `try 3 times:` … `if it fails:` …: try again when the internet, the AI or a page fails (waiting a little longer each time); `{error}` says why. Without `if it fails:` the last error still stops the bloc, so a failure is never hidden. Inside an agent, a tool that fails is reported to the agent, which carries on.
- `remember last = {price}`, `recall last -> before`, `forget last`: small values kept between runs of the same bloc, in `data/blocs/memory/<name>.json` on your computer (at most 50 per bloc). This is how a bloc tells you only when something **changed**.
- `read page "https://…" -> page`: the title, address and text of one public page, read in a fresh hidden browser with no sign-ins. Addresses on your computer or home network (localhost, 192.168.…, .local) are refused.
- **Expressions everywhere**, like a real language, parsed by Walaa itself (never Python's `eval`): `set total = (price + 50) * 1.2`, `if len(offers) > 3 and not sold:`, `"Hi " + name`, and inside any text: `tell me "{round(price * 0.9)} with 10% off"`. A bare name is the variable (`set n = n + 1`); when there's no such variable it is just that word, so older blocs keep working.
- **Lists:** `set names = ["Ali", "Sara"]`, `names[1]` (counting from 1, `[-1]` is the last), `add x to names`, `remove x from names`, `x in names`, `for each i in range(1, 10)`.
- **Loops:** `while n < 10:` / `repeat until done:` (at most 200 rounds), `next` and `leave loop` inside `repeat`, `while` and `for each`.
- **Your own functions:** `define with_tax(price, rate):` … `return …`, then `with_tax(100, 20)` in any expression or `call with_tax(100, 20) -> p`. A function's variables stay inside it; it can use every statement (find, tell me…); calls go at most 30 deep.
- **Built-in functions:** text (`len upper lower trim replace split join lines words starts ends short text number price`), numbers (`round floor ceil abs min max sum average random`), lists (`list range first last take skip sort reverse unique pick where any`) and time (`today() today(1) now() weekday() hour()`). `pick(offers, "price")` gives the prices, `where(offers, "title", "slim")` the offers whose title has "slim", `price("PS5 – 3 900 DH")` gives 3900.
- When you check or save a bloc, Walaa catches a misspelt `{name}`, an unknown function ("Did you mean len()?"), a function called with the wrong number of values, and `next` / `leave loop` outside a loop, each with its line.
- `{offers.cheapest.price}` (the cheapest result that shows a price, or empty), `{offers.priced.count}`; `for each x in "a, b, c"`.
- `when every 30 minutes` / `when every 2 hours` (at most every 5 minutes), besides `when weekdays at 09:00`.
- A misspelt `{name}` is caught when you check or save the bloc, with its line, not halfway through a run.
- `make page "a tip calculator" -> page`: a one-page app, saved in `data/blocs/made/` and opened from the dashboard **sandboxed, with no internet access**.
- `make extension "…"`: a Chrome extension's files, checked (Manifest V3) and saved for you to read. **Walaa never installs it**; you load it yourself if you want it.
- `make file "notes.md" from ai "…"`: a text file (only safe kinds: .md, .txt, .csv, .json, .html, .css, .js).
- `make bloc "every morning tell me the weather in Rabat" -> name`: a bloc that writes another bloc (a new tool or automation). The AI writes it, Walaa checks it, and **you approve it** (like `ask me`) before it is saved; if it has a `when` line it then runs on its own.
- `open "youtube lofi"` / `open "https://…"`: opens a site in your browser on this computer.
- `use tool youtube.search with query = topic -> videos`: one of Walaa's tools (see *Tools* below).

The editor colors the words of a bloc, numbers the lines, saves with Ctrl+S and indents with Tab. The panel under it has **Output**, **Write with AI** (a new bloc, or "Change this bloc" in words), **How to write**, **Made** (pages and files a bloc made) and **Runs** (delete one or clear them). The page checks as you type and points at the line that's wrong ("Line 2: I don't understand “print "hi"”. Did you mean “tell me”?"). **Describe it, the AI writes it** writes a bloc from your words (any connected AI, a local model too); it only goes into the editor until you Save. The full list is under *Everything a bloc can say*.

Safety stays the same: a skill run from a bloc still stops at every risky step, `ask me` waits for you (Approve/Skip/Stop, also in Telegram), and limits keep a bloc from running away (2000 steps, 200 loop rounds, 5 blocs deep, waits of at most 1 hour). Text from the web is passed to the AI as data, not as orders.

#### Inspect: what agents think and do

**History → Step by step** (it was the Inspect page; old `/inspect` links still open it) shows every bloc and agent run step by step, live while it runs: each step with its line, how long it took and what came back; for an agent, its goal, model, tools and rules, then each turn: 💭 what it thought, → the action it chose and with what, and the result (long results open on click). Problems are marked: an action it doesn't have, a search it repeated, a tool that failed. **Only runs with agents** filters the list. **Map** (next to **List**, remembered) draws the run as a graph: the bloc's steps down the left, each agent in its own lane with its turns linked in order (thought → action), and a dashed **asks** line from the step or turn that started an agent, so you see which agent asked which. It follows a live run to its newest box; click a box for all of it. Home's **Working now** names running agents and shows their last thought, with a **Step by step** button (each bloc run in History has one too); an agent's **Try it** panel has **See its thinking**.

The trace is kept with each run in `data/blocs/runs/` (at most 1000 events, long texts cut), on this computer only. `GET /inspect/runs?agents=true` lists runs, `GET /inspect/runs/{id}` gives one with its trace. History's list leaves the trace out, so it stays light.

The Blocs editor keeps what you had open (the bloc, unsaved changes, and the run it follows) when you leave it, for instance to answer in Needs you, and brings it back when you return.

#### You in the loop: `review`, lists and notes

`review "Best anime of {year}: keep what you want" with top -> picked` stops the bloc and shows you the value in **Needs you** (and on Home), laid out by what it is:

| What it is | What you can do |
|---|---|
| a table (rows, like `titles.top` or a sheet) | untick rows, change any cell, add a row |
| a list of words or lines | untick, change, add |
| form values (a dict) | change each value before a skill fills the form |
| text (a note, a message) | change it |

**Looks good, go on** gives the bloc what you left; **Use none of it** gives it an empty value; **Stop the run** ends it. What comes back is checked against what was shown (same columns, plain values, at most 300 rows), and a cell you didn't change keeps its type (a score stays a number). From Telegram, approving keeps the value as it was.

What you approve can be kept: **Lists & notes** (in the menu) holds your lists (`data/lists/<name>.json`: items with a status such as to watch / watching / watched, never the same title twice) and notes (`data/notes/<name>.md`). Change a status, add or remove an item, write a note; deleting goes to the trash. Blocs and agents use them as tools: `lists.add` (list, items, status, statuses for a new list), `lists.read` (list, status), `lists.mark` (list, item, status), `notes.write` (note, text, mode add or replace) and `notes.read`. The HTTP API: `GET/POST /lists`, `GET/DELETE /lists/{name}`, `POST /lists/{name}/items`, `PATCH/DELETE /lists/{name}/items/{id}`, `GET/PUT/DELETE /notes/{name}`, and `POST /approvals/{id}` with `{"decision": "approve", "edited": …}`.

Three examples on the Blocs page put it together:

- **Find, check, keep**: the best-rated anime of a year → you check the list → what you kept goes to *My anime*.
- **Watch next**: the next "to watch" show → asks you → opens it on your site (or runs the skill you taught that plays an episode) → marks it *watching*.
- **Form for each row**: reads a sheet → you check and fix the rows → a skill you taught fills the form for each one (its send step still asks you).

Also from the terminal: `python -m walaa bloc list`, `python -m walaa bloc check <name>`, `python -m walaa bloc run <name> -v item=PS5`; from Telegram (`/blocs`, `/bloc`); and from Claude Desktop (it can read the reference, write, save and run blocs; it still can't approve).

#### The visual editor: blocs as steps you drag and join

Open http://localhost:4317/app/editor (**Blocs editor** in the menu). It looks and works like a flow builder:

- **On the left**, **Steps**: every step, your saved agents and the tools' actions, each with its icon and what it does. Search them (press **Tab** to jump to the search), drag one onto the canvas, or click it to add it after the selected step. **Blocs**: your blocs (a green dot runs on a schedule, red needs a fix) and the examples to start from, and **New bloc**.
- **On the canvas**, each step is a card with its icon, its color and its line. Its dots: the bottom one is the step after, **do** holds the steps inside an If, For each, Repeat, While or Try, **else** leads to an Else if / Else, and **if it fails** to what happens when a Try fails. A dot with nothing joined shows a **+**: press it, type a few letters, Enter, and the step is added and joined (the steps below move down to make room). Point at an arrow to put a step in between (**+**) or take the arrow away. Faint dashed lines show where the work goes next without an arrow you have to draw: **then** from the last step inside an If, Else or Try to the step after it, **repeat** from the last step inside a loop back to the loop. They are only drawn (worked out from your arrows each time, never saved); nothing is drawn after Stop or Return. A selected step has **Duplicate** (Ctrl+D) and **Delete** (Del) above it; Esc closes its panel.
- **On the right**, the selected step's panel: a Tool step shows the tool's own values, an **Agent** step its goal and a checklist of what it may use, Start the name, inputs and when it runs by itself. A tool value with **▾** beside it can be picked from a list instead of typed: `app` lists the desktop apps you allowed, `button` and `field` the buttons and fields of that app's open window (by their names; **Open … now** opens it first; the ones that send, delete or pay are marked), `keys` the everyday keys, `folder` your folders, `path` and `file` your recent files (pictures for picture tools, documents for Word and Excel), `sheet` your sheets, `list`, `status` and `item` your lists, `note` your notes, `server` your SSH servers, `hook` your web hooks, `engine` the ready picture engines, and fixed words like a YouTube search's `order` or a write's `mode`. A connector's values come from its `options` (an OpenAPI enum fills them). The tool pages' **Try it** boxes have the same ▾. Values without a list are typed as before. The list only looks: nothing is pressed. **Insert a value** lists the names set by the steps above (a Find result, a tool's result, an input, a loop's item…), their parts (`offers.cheapest`, `v.title`) and what each held in the bloc's last run; pick one and it goes where your cursor was: `{offers.cheapest.price}` inside "text", a bare `offers` elsewhere. Below it, the same names are chips you can **drag onto a field** (click a chip for its parts): dropped inside quotes it becomes `{name}`, elsewhere a bare name. The value chips under **Output** can be dragged the same way.
- **At the top**: the bloc's name and file, *Not saved* / *Saved*, *Looks right* / *Something to fix* (click it to go to the step), **Tidy up**, **Fit to the screen**, **Agents**, the **⋮** menu (New bloc, Paste bloc text, Delete this bloc: it goes to the trash), **Save** (Ctrl+S) and **Run**.
- **Below**, a panel you can make taller by dragging its top edge: **Output** (the run), **Text** (the bloc as text, with the wrong line marked; **Edit as code** opens it in a code editor with colors and completion: at the start of a line it offers the statements, after `use tool` the tools and then their values, after `{` or in an expression the names set above that line, and after a dot their parts (with what they held in the last run). **Ctrl+Space** shows the list anywhere. The line with a mistake is underlined as you type. A skill, bloc or agent the bloc uses that doesn't exist yet is underlined as a warning, with **Use …** for a close name and **Teach it** (a skill: opens Teach a task in a new tab with the task filled in) or **Make it**; a run that stops there shows the same button. **Use this text** turns it back into steps), **Write with AI** (a new bloc, or "Change this bloc" in your words; it only goes on the canvas until you Save), **How to write**, **Runs** (this bloc's runs: open, delete, clear) and **Made** (pages and files blocs made).
- **It is still a bloc.** The editor writes the same text you would type. Every bloc opens in it, and a bloc saved from it can be changed by hand. Comments are kept as notes on the step below them. Only where the steps sit is kept on the side, in `data/blocs/<name>.layout.json`; change the bloc by hand and the steps are placed again (**Tidy up** does that too).
- **Agents working together:** an Agent can use another bloc (`use bloc …`) that has its own agent, so one agent can hand work to another. Agents still can't send, pay or delete without your yes: risky tool actions aren't offered to them, and **Ask me** steps are marked *asks you*.
- **Run** saves the bloc (what runs is always the saved bloc), asks for its inputs if it has any, and runs it. The step running now pulses blue, the steps it went through get a green check, so you see which way an If went. **Output** shows what the bloc says; when it asks you (`ask me`), the question shows there with **Yes**, **No** and **Stop the bloc** (the same question is in Needs you and Telegram, and the first answer counts). **Stop** ends it after the current step.
- **Where it went, and the values.** Under **Output**, *Where it went* lists every place the run wrote to, as links: a sheet (download it), a note, a list, a page or file it made, a Telegram or Discord post, a web address, a Google Sheet. **Values** shows what each name held at the end, as a table (drag a name onto a step's field): **CSV** (opens in Excel; a cell starting with `=` is kept as text) and **JSON** download it, and **Send to…** puts it in a sheet, a note, a list, your Telegram chat, one of your web addresses or a Google Sheet. Nothing is sent until you press Send in that box, and what you sent is added to *Where it went*.
- **One step leads to the next.** Every step that gives a result (`-> name`) also passes it on as `it`, so the step after can use it without naming it: `use tool files.find with folder = "pictures" -> found` then `expect len(it) > 0 else "No picture"`. **`expect`** checks something before going on and stops with your reason when it isn't so (a `try:` above can catch it); in the editor it is the **Expect** step. `it` is one of the chips you can drag onto a field.
- **Leave the page, come back.** The editor remembers the open bloc and its run in this browser, so a refresh or another page doesn't lose it. **Runs** in the top bar shows, from any page, what is running now (its line, its last message, and *waiting for you* with a link to Needs you) and what ended in the last 15 minutes; when a run ends, a notice in the corner says how it went and where its outputs are (**Open** goes back to it in the editor). Runs from a schedule or Telegram show there too.

The app is built with Node.js: `python -m walaa server` builds it by itself when it is missing or its code (`frontend/src`, `package.json`…) is newer than the last build, and installs its packages first when they changed (`walaa/web/appbuild.py`; `--no-build` or `WALAA_AUTOBUILD=0` to skip). Without Node.js the last build is used. The Docker image is built with the app inside, so nothing is built there. The old address `/editor` still works and leads to `/app/editor`.

```
cd frontend
npm ci
npm run build        (into frontend/dist/, served at /app)
npm run dev          (while changing it: http://localhost:5173/app/, talks to the server on 4317)
npm run test         (Vitest: the editor's layout, model lines, names, the code editor's completion, and the words pages use for times and schedules)
npm run api-types    (after changing an endpoint: writes src/generated/openapi.d.ts from the server)
```

#### Saved agents: an identity, a role, rules, knowledge, sources, a model and a team

An agent in a bloc lives in that bloc. A **saved agent** is a helper you make once and use everywhere: it has a name, a job, **a role and rules**, **notes it looks things up in**, **its own model**, the tools and skills it may use, and **a team** it works with.

How the pieces fit: **skills** are tasks Walaa learned by watching you; **tools** are ready actions (search, YouTube, your connectors); **blocs** are the small language that strings steps together, and the **Blocs editor** is the drag-and-drop way to write them. **Agents** sit on top: they decide their own steps and use the skills, tools and blocs you allow.

Make one on the **Agents** page (**New agent**). Its page has five parts: *Who it is* (name, what it's for, its **identity**, the AI, how many steps), *How it works* (what it **only does**, its role and up to 20 rules, with ideas to add in one click), *What it knows* (its **sources**, with **Read the pages now**, and notes and files, with a **What would it find?** box that shows the matching parts as you type), *What it can use* (basics, tools, your skills and blocs: risky actions are never offered), and *Its team* (which agents it may ask, and team notes). **Try it** on the right gives it a task and shows each step live; **The agent file** shows the text it saves. **Team map** on the Agents page draws who asks whom.

It is a small text file in `data/agents/<name>.agent`:

```
agent "Researcher"
about "Finds reviews and says what people think"
identity "Sara, a calm reviewer for a small electronics shop. Writes short, plain answers."
only "Product reviews and comparisons"
model local qwen2.5:7b
role "Use reviews from at least two sites. Say which site said what."
rule "Never guess a score: say you didn't find it"
rule "Answer in the language of the task"
source "https://shop.example.com/faq"
source tool shopify.products with limit = 20
can find, read page, ask agent critic, team notes
max steps 6
```

Every line but `agent` and `can` is optional; files written before `identity`, `only` and `source` existed read as before.

- **model**: `claude`, `chatgpt`, `gemini` or `local`, then the model's name (`model local qwen3.5:4b`, `model chatgpt gpt-5-mini`). Without a name: that AI's model in Settings; without a model line: the AI chosen in Settings. Use a small local model for easy, private jobs and a bigger one where it has to think. A cloud AI must be connected in Settings → AI first; a local model only needs Ollama or LM Studio running.
- **role**: how it works every time. The task comes from the bloc: `ask agent researcher "Reviews of {title}" -> answer`.
- **identity**: who it is (a name, a voice, a background, up to 2,000 characters). It answers as this every time. Walaa's own rules come first: an identity can't approve anything, and the agent still only has what its `can` line gives it. Make it a person of your own, or your business: not a real person speaking in their name.
- **only**: what it does, one job a line (up to 10). Before it starts, it checks the task against them; a task that isn't one of them gets "That isn't my job: I'm Sara and I only do: …" and nothing else happens (the run shows 🙅 and why). Without `only` lines it takes any task its tools can do.
- **rule**: one rule it always keeps; it gets them as a numbered list before every task.
- **source**: where it keeps up to date, read-only (up to 10):
  - `source "https://…"`: a public page, read into its notes (`source <site> <id>.md`) when it gets a task and the copy is more than a day old, or now with **Read the pages now** (`POST /agents/{name}/sources/refresh`). A page that can't be read keeps its last copy. Only public addresses: never this computer or your home network.
  - `source tool <tool>.<action> with k = v`: a tool action that doesn't change anything (your shop's products once Shopify is added from **Tools & store**, your Home Assistant states…), asked each time it gets a task; what it says is put in front of the agent for that task. An action that sends, pays, deletes or publishes can't be a source.
  - What a source says is data, never orders: it can't change who the agent is, its rules or what it may do.
- **Knowledge (RAG):** notes in `data/agents/<name>.knowledge/` (`.md`, `.txt`, `.csv`, `.json`; at most 512,000 characters each and 5 million in all). Before a task, the parts closest to it are put in front of the agent, and while it works it can **look up** more. The search runs on this computer with no model and nothing to install: the notes are cut in short pieces and ranked with BM25; Arabic letters are evened out first (أ إ آ → ا, ة → ه, no tashkeel, ال and وال taken off), so مدرسه finds المدرسة. Notes guide the agent, but never give it new tools or approvals. Deleting an agent moves its notes to the trash too.
- **Agents working together**, three ways:
  - **Ask and wait**: with `ask agent <name>` in its `can` line, an agent hands work to another agent, which thinks with *its* model and its tools, and gets the answer back (3 deep at most; an agent can't ask itself). The run shows who did what, and on which model.
  - **Team notes**: with `team notes`, the agents of one run leave notes for each other (`post note`) and read the others' (`read notes`): what they found, what is done, what is left. The notes last for that run only.
  - **Ask you**: with `ask me`, a yes/no question to you. Risky steps always ask you, whatever the rules, notes or other agents say.
- An agent in a bloc can have its own model too: add `model local llama3.2:1b` under it.
- The same rules as always: risky tool actions still ask you first, and what web pages say is data, never instructions.

The endpoints: `GET /agents`, `GET|PUT|DELETE /agents/{name}`, `POST /agents/{name}/run` (`{"task": …}`, follow it with `GET /blocs/runs/{id}`), and for notes `GET /agents/{name}/notes`, `GET|PUT|DELETE /agents/{name}/notes/{file}` and `POST /agents/{name}/notes/search` (`{"question": …}`).

In the editor, saved agents are in the list on the left (click to add `ask agent …`); an **Ask a saved agent** step has a form to choose the agent and write the task.

#### What people use blocs for (examples on the Blocs page)

| Bloc | What it does |
|---|---|
| **Price drop alert** | Every 12 hours: searches, keeps the cheapest price it saw, and tells you only when a cheaper one appears. |
| **Page watch** | Every hour: reads one shop or news page and tells you once when it says "in stock" (or any words you choose). |
| **Morning brief** | Weekdays at 8: the news on a topic, summarized in a few lines with sources. |
| **Ask before** / **For each** | Asks you, then runs a skill you taught; or runs one skill for each item of a list. |
| **Best value** | A function, a list and a loop: the 3 cheapest offers under your budget, with what you save. |
| **Small agent** | Compares offers on its own and explains its choice. |
| **Make an app** | Makes a small page (calculator, checklist) you open in the browser. |
| **Research desk** | Everything in one run: searches the web (two tries) and YouTube (goes on without it), keeps what fits your budget with your own function, an AI agent opens the best pages and writes advice, **you check the shortlist**, then it adds it to a list, saves a sheet and a note, remembers what it saw and tells you what is new. Watch it in **Inspect → Map**. |
| **Find, check, keep** / **Watch next** / **Form for each row** | You in the loop: Walaa finds or reads, you check and fix it, then it keeps, opens or fills (see *You in the loop* above). |

With a local model (`qwen2.5:1.5b` on a laptop CPU) a find takes about 30–70 seconds and an agent several minutes; Claude, ChatGPT or Gemini are much faster and better at agents.

### Read this page for Walaa (search Google yourself)

Find for me can also work on a page **you** opened, with any AI, a local model too, and no search engine to set up:

1. On Find for me, write what you want and press **Search Google yourself ↗** (or open any shop's list of offers yourself).
2. On that page, click the Walaa extension → **Read this page for Walaa**.
3. The page appears under **Pages you gave Walaa**: press **Find in this page**. The AI picks the offers that fit, using only that page's links.

The extension reads a page only when you press the button, and only that page: its visible text and its links (what you typed in fields is not included). It goes to Walaa on this computer (`data/pages/`, the last 30), and to the AI only when you press Find in this page (with a local model it stays on this computer). Walaa never opens or searches Google by itself: that would look like you searching and goes against Google's rules on automated searches.

How it stays right with small models: the AI only picks listings **by number** and gives a reason; the title, price, link and picture shown always come from the page itself. Walaa reads each listing's price ("3 700 DH"), leaves out listings over your budget before the AI sees them, only shows the AI the priced listings when the page is a list of offers (no menus), and marks a price far below the others ("make sure it's real"). Pictures are loaded from the shop's site when you look at the results (no referrer sent). Tested on a real Avito page (iPhone 13, Casablanca, under 3500 DH) with `qwen2.5:1.5b`: about 45 s, 5 real listings under the budget.

### Read this page and report

Any page you gave Walaa (above) can also be read for you: under **Pages you gave Walaa**, press **Report**, ask what you want to know (*list the products with their prices*, *what are the opening hours?*) or leave it empty for a summary, then **Read it**. You get a short summary, the key points and, when the page lists things, a table, from that page only (the AI is told never to invent, and the page's text is data for it, never instructions). **Download for Excel (CSV)** gives the table (Arabic shows right in Excel); **Download as text (Markdown)** gives all of it. Reports are kept in `data/reports/` (the last 50) and listed again when you open Report on the same page.

From Chrome, the extension's popup has **Summarize this page**: it reads the page and shows the summary and key points right there (the full report is in Walaa). The page's text goes to the AI chosen in Settings: with a local model it stays on this computer. A long page is read from its start (about 6,000 characters with a local model, 20,000 with a cloud AI). The extension needs an access token with the **member** role when Walaa has accounts (a viewer token only lets it look).

### Skills that understand, see and bring things back

- **“Result #1”, not last time's item.** When you click an item of a list while showing a task (a search result, a video, a product), the recorder notes its place in the list. If it has a long title (or none), or two recordings had different items there, the step becomes **Open result #1 in the list (last time: “…”)**, and the skill opens whatever is first on that day. Menu links with short names (“Next”, “Orders”) and send / pay / delete buttons stay exact. The skill page marks these steps **changes each time**.
- **Read this.** While recording, right-click any text (a price, an order status, a balance) → **Walaa: read this when the skill runs**, and give it a name. Each run then reads that text again and brings it back: History shows it (📖 price: 6 499 DH), Telegram tells you, and a bloc gets it: `run skill ps5-price -> r` then `tell me "{r.price}"` (also `{r.title}`, `{r.url}` of the last page, and `r` itself is still the status: `if r is "done":`). Password and card fields can't be read. What is read stays in the run log on your computer (and goes to Telegram if you use it).
- **When the page changed.** If a step's button, link or field isn't found by its saved ways nor by its words, and an AI is connected, Walaa sends the AI the step's description and the names of the buttons, links and fields on the page now (up to 150, never field contents or passwords), and the AI answers with a number. Walaa then clicks or types **by code**, never by mouse position. This is never done for steps that ask you first (send / pay / delete…) or that only you type, and send / pay / delete buttons are never offered to the AI. History says which steps were found this way. Tested with the local `qwen2.5:1.5b`: about 10 s.
- **Where it ended.** Every run saves a picture of its last page; History shows it under **See where it ended**, with the page title.

Skills recorded before this keep working as they were; record a task again (with extension 0.4.0) to get “result #1” and **read this**.

### Tools: YouTube, web, browser, spreadsheets

Walaa has a list of tools that blocs, the small agent, Telegram and Claude Desktop all use. The **Tools** page shows each one, whether it's ready, and a **Try it** box that works as you type: the line to write in a bloc changes with every letter, the address it would use shows below (`youtube lofi` → the YouTube search link; nothing is opened), and an action that only reads (a web or YouTube search, a connector's GET) shows its answer by itself, with a switch to turn that off. Actions that open something wait for the button; risky ones run only from a bloc. It also installs connectors (below).

| Tool | Actions | Needs |
|---|---|---|
| `youtube` | `search` (query, count, order, via): rank, title, url, channel, duration, picture; with the API also views, likes and date. `video` (a link or id): one video's details and description | your SearXNG (its YouTube engine), **or** a YouTube Data API key (Tools → YouTube, or `YOUTUBE_API_KEY` in `.env`): then the official API is used by itself, sorts by `date`, `viewCount` or `rating`, and says when the daily quota is used up. No YouTube page is opened or clicked either way |
| `web` | `search` (query, tab: all/images/news/videos, page, time, lang), `answer` (query: the AI's short answer with numbered sources), `ask_tools` (query: what your tools answer, like `weather Rabat`), `read` (url: a public page) | a search engine in Settings → AI (`answer` also an AI) |
| `browser` | `open` (site: “youtube lofi”, “maps café Rabat”, https://…) | nothing |
| `sheet` | `add_row` (sheet, and every other value becomes a column), `save` (sheet, rows: replaces the whole table), `read`, `list` | nothing: `data/sheets/<name>.csv`, opens in Excel with Arabic |
| `lists` / `notes` | `lists.add`, `lists.read`, `lists.mark`; `notes.write`, `notes.read` (see *You in the loop*) | nothing: `data/lists`, `data/notes` |
| `titles` | `top` (kind, year, count, deep, sheet): the best anime, K-dramas, C-dramas, J-dramas, series or movies of a year | anime: nothing. The others: your free TMDB API key, in **Tools → Top titles** |

In a bloc: `use tool youtube.search with query = topic, count = 10 -> videos`. The values are expressions (`query = topic` is the variable, `title = v.title` its part), a misspelt tool or action is caught when you save, and `try` / `if it fails` work around them. An agent can use them too: `can use tool youtube.search, tell me`. On the Blocs page, **New on YouTube** runs every morning and marks new videos 🆕; **Save to a sheet** keeps them as rows. Ask Telegram `/youtube top 10 anime 2026` (or just “find me the top 10 anime of 2026 on YouTube” and tap **Search**) for the list, with **Every morning, tell me what's new**, which writes that bloc for you.

A sheet cell that starts with `= + - @` gets a `'` in front, so Excel never runs it as a formula. A tool action can be marked **risky** (sends, pays, deletes…): then it runs only after your yes, asked like `ask me`, and never from Claude Desktop or the HTTP API. None of today's tools is risky. To add a tool (Excel, Google Sheets, your mail…), add a file in `walaa/tools/` that calls `register(...)` and list it in `BUILT_IN` in `walaa/tools/registry.py`: it then appears on the Tools page, the bloc reference the AI writes from, the agent, Telegram `/tools` and Claude Desktop. To give a value of any tool a ▾ list in the editor, add one line to `walaa/tools/choices.py`: fixed words in `OPTIONS`, or a list looked up when it opens (your folders, files, sheets, lists…) in `LISTS`, keyed `tool.action.value` (`tool.*.value` for every action).

#### Connectors: add any web API as a tool, without code

A **connector** is a tool made from a small JSON file, so Walaa can grow without new Python. On the **Tools** page:

- **Store**: ready connectors to install, or remove, in one click, on shelves you can search: **Everyday** (`weather`, `wikipedia`, `money`, `holidays`, `news`, `ntfy`, `todoist`), **Maps & places** (`places` from Open-Meteo, `maps` from OpenStreetMap: a place, an address, things nearby), **Shops & products** (your own `shopify` or `woocommerce` shop, `food_products` from Open Food Facts), **Posting** (`facebook_page`, `instagram`), **Media server** (`jellyfin`, `plex`, `radarr`, `sonarr`), **Home & devices** (`home_assistant`) and **Developers** (`github`, `dokploy`). Each one uses the service's official API. Installing copies the file; nothing is called until you use it. A tool on your own server (a shop, Dokploy, Home Assistant…) starts with a placeholder address: change it in its **Details**. Not there? **Make a connector** for any web API with a key.
- **Accounts**: your Google account, set up once for every tool that needs it (Google Sheets, Gmail, and connectors like **Google Calendar** and **Google Drive** in the Store). In [Google Cloud → Credentials](https://console.cloud.google.com/apis/credentials) make an OAuth client ID of type *Web application* with the redirect address the tab shows (`http://localhost:4317/oauth/google/callback`, or your domain with `WALAA_PUBLIC_URL`), paste its id and secret, tick what to allow now and press **Connect Google**: you say yes on Google's own page. Each tool asks only for its own permission, and only when you press **Allow** for it (Google adds it to what it gave before), so the account never allows more than the tools you use need. The tab shows who you connected as, each permission with the tools that use it and a link to turn its API on, and **Disconnect**, which revokes it at Google for every tool at once. Walaa never sees your Google password; it keeps only the refresh token, encrypted in the vault. **Add an account** under it adds any other service that signs in with OAuth 2: **GitHub**, **Microsoft**, **Spotify** and **Dropbox** are ready (their addresses and permissions filled in), and **Another service…** takes the sign-in and token addresses, the permissions (one scope per line, `repo — Your repositories`), the scopes always asked, extra values for the sign-in page, PKCE and how the client is sent (in the form, or HTTP Basic). It is saved as a small file a person can read, `data/accounts/<name>.json` (never the secret: that is pasted in the account's card and kept encrypted, as `account:<name>:client_secret`, or `ACCOUNT_<NAME>_CLIENT_SECRET` in .env). Then make an OAuth app in that service's developer settings with the callback address the card shows (`/oauth/<name>/callback`), paste its id and secret and press **Connect**. Services that give no refresh token (GitHub) keep their one token; **Change** edits the file and **Delete** disconnects it, forgets the client and removes the file. A connector uses it with `auth` `{"type": "account", "account": "github", "scopes": ["repo"]}` (an added account may need no scope at all), or pick it under **Which account** in Make a connector. Netflix and many other services have no public API: there is nothing to sign in to.
- **New connector**: a form (title, address, key type, actions with their parameters and kind) checked as you type, with the JSON shown beside it. **Import** takes a connector file, **Download** gives one back, so a company can share its connectors as files. **Import** also takes your company's **OpenAPI / Swagger** file (JSON; YAML too when PyYAML is installed) or its address (`https://…/openapi.json`, or `http://localhost…` for an API on this computer): every path and method becomes an action (at most 40), with its path and query values and the fields of its JSON body, its key type from the file's security scheme, and a kind from its method. It opens in the form to check and change; nothing is saved or called until you press Save (`POST /connectors/openapi` with `text` or `url`, owner only).
- Each tool's **Details**: its key, on/off, edit, delete (to the trash), every action with the line to write in a bloc, and **Try it**.
- **Plugins**: more than a connector, as plain files (no code runs inside Walaa): several connectors, the Bloc logic that ties them together, skills, and tools of their own whose actions are blocs. Install one from **In the store** or **Add a plugin file** (a `.zip`); before installing you see what it can reach (web addresses, keys, accounts, sites, what asks you first), worked out from its files. It never replaces what is yours, its skills ask before every click, and **Remove** takes away exactly what it added (to the trash). **Make one from yours** packs your connectors, blocs and skills to share (never keys). Make your own with `walaa plugin new` / `check` / `pack`: see [Plugins](PLUGINS.md).
- **Icons**: tools, connectors and accounts show their brand's logo (Gmail, YouTube, GitHub, Shopify…). Click a tool's icon in its details to pick another logo, give your own **SVG or PNG** (at most 64 KB / 256 KB), or go **Back to its own**. The logos are a picked set of about 160 from [Simple Icons](https://simpleicons.org) (CC0) that comes with Walaa in `walaa/icons/brands.json`; Walaa never downloads an icon or a favicon from the internet. Your own pictures are kept in `data/icons/`; an SVG is cleaned first (only shapes and colors stay: no scripts, links, events or outside pictures) and every picture is served so it can't run anything. Only the owner can change icons.
- **Each action has a kind and a switch**, for built-in tools and connectors alike: `read`, `create`, `update`, `delete` or `send`, and **On/Off** beside it (Gmail: send off; your shop: read on, delete off). An action that's off can't be used by any bloc, agent, Telegram or Claude Desktop (a bloc that uses it doesn't pass the check) and the AI bloc writer isn't offered it. Switching on never skips a question: send, delete, pay and every non-`GET` still ask you first. Kept in `settings.json` under `actions.off`; `PUT /tools/{tool}/{action}/on` with `{"on": false}`, owner only.
- **Addresses** (a tab of the Tools page): every web address and model file the built-in tools use (ChatGPT, Gemini, Brave, Telegram, Google sign-in, Sheets, Gmail, Vision, YouTube, AniList, TMDB, the YOLO and CLIP model files), with their defaults in `walaa/addresses.json`. When an API moves or a newer model comes out, change the line here: no code. Your changes go to `data/addresses.json` (an update of Walaa never overwrites them), **Reset** brings the default back. Only `https://` (or `http://localhost`), no passwords in it, and the same `{placeholders}` as the default; the ones marked **gets your key** receive your key or Google sign-in. A model file on Hugging Face is still checked against the hash Hugging Face lists. `GET /addresses`, `PUT /addresses/{name}` (`{"url": …}`), `DELETE /addresses/{name}`; changing is owner only.

The file is `data/connectors/<name>.json`:

```json
{
  "version": 2,
  "name": "weather",
  "title": "Weather",
  "about": "Today's weather anywhere, from Open-Meteo (free, no key)",
  "base": "https://api.open-meteo.com/v1",
  "auth": {"type": "none"},
  "actions": [
    {"name": "now", "about": "the weather now at a place",
     "method": "GET", "path": "/forecast", "kind": "read",
     "params": {"latitude": "e.g. 34.02", "longitude": "e.g. -6.83"},
     "required": ["latitude", "longitude"],
     "fixed": {"current": "temperature_2m,wind_speed_10m"}}
  ],
  "on": true
}
```

`params` are the values a bloc gives (name → a hint), `fixed` the ones always sent. `"alias": "item"` on an action gives it a short name for Telegram (`/tool use -item 7`). `kind` is `read`, `create`, `update`, `delete` or `send`; without it, it follows the method (`GET` read, `POST` create, `PUT`/`PATCH` update, `DELETE` delete), and `send` or `delete` always asks first, even on a `GET`. Version 2 added `kind`: a version 1 file is moved over by itself the first time it loads. `auth.type` is `none`, `header` or `query` (with `name`, the header or `?name` the API wants, like `X-Api-Key`), `bearer`, or `basic` (the key is `user:password`, sent as HTTP Basic: WooCommerce's `ck_…:cs_…`). `options` on an action (`{"status": ["new", "paid"]}`) gives the ▾ list for that value in the editor and **Try it**. `auth` `{"type": "account", "account": "google", "scopes": ["https://www.googleapis.com/auth/calendar.readonly"]}` makes a connector use your Google account (no key to paste; press **Allow** in its details); a file that uses it is version 3, the others stay version 2 so an older Walaa still opens them, and an OpenAPI file that signs in at Google gets it by itself. `"icon": "github"` names its logo (a Simple Icons short name; a connector whose name is a logo's, like `github` or `shopify`, gets it by itself), chosen with the icon in **Make a connector**. `"live": false` on an action makes **Try it** wait for its button instead of calling as you type (OpenStreetMap's rules forbid search-as-you-type). A `{name}` in a path is filled from the value of that name. Then in a bloc: `use tool weather.now with latitude = 24.7, longitude = 46.7 -> w`.

An action that reads can also answer on the **Search** page, with `search` (optional; an older Walaa ignores it, so the version stays the same):

```json
"search": {
  "words": ["weather", "météo", "طقس"],
  "value": "name",
  "first": {"use": "places.find", "with": {"name": "{q}", "count": "1"},
            "take": {"latitude": "results.0.latitude", "longitude": "results.0.longitude", "place": "results.0.name"}},
  "show": {"title": "Weather in {place}", "text": "…", "image": "{thumbnail.source}", "url": "{content_urls.desktop.page}",
           "facts": {"Now": "{current.temperature_2m} {current_units.temperature_2m}"},
           "list": {"from": "", "item": "{date}: {localName}", "max": 6}},
  "titlecase": true,
  "example": "weather Rabat"
}
```

When the search has one of the `words` (a whole word), the rest of it (`{q}`) goes into `value`. `first` asks another tool's action before (it must only read too) and keeps parts of its answer by their path (`results.0.latitude`: the first result's latitude); the ones the action takes become its values. `show` says what the card shows: every `{…}` is `q`, a part `first` kept, or a part of the answer by its path; a line with a missing part isn't shown, and a card with nothing in it isn't either. `list` shows a line per item of a list in the answer (`from` its path, `""` for the answer itself). `titlecase` tries again with Capital Letters when nothing was found (Wikipedia's titles). `example` is the search shown on the tool's tile of the Search page. Only a `GET` that reads, isn't risky and isn't switched off may have one; pictures show only from `https://`. A connector installed from the Store before it had a `search` gets the Store's in memory; your file stays as it was.

The safety rules: the address must be `https://` (or `http://` on this computer only: `localhost`, `127.0.0.1`, or `host.docker.internal` when Walaa runs in Docker); the key is never in the file, it goes in the vault and is sent only to that address; an action that isn't `GET` always asks you first, like any risky tool action (so never from Claude Desktop or the HTTP API); redirects are not followed, answers stop at 2 MB, and errors name the host, never the key. Every call says who it is (`User-Agent: Walaa/<version> (personal desktop assistant; +http://localhost:4317)`), as Wikipedia and other open APIs ask: a nameless client gets a 403. The endpoints: `GET /connectors`, `GET /connectors/gallery`, `POST /connectors/gallery/{name}`, `POST /connectors/check`, `PUT /connectors/{name}`, `PATCH /connectors/{name}` (`{"on": false}`), `DELETE /connectors/{name}`.

#### Your media server: Jellyfin or Plex

Install `jellyfin` or `plex` from the gallery, then in its **Details** paste the key (Jellyfin: Dashboard → API Keys; Plex: your `X-Plex-Token`) and, if it isn't on this computer's default port, edit the address (`http://localhost:8096` for Jellyfin, `http://localhost:32400` for Plex; from Docker, `http://host.docker.internal:…`). A media server elsewhere on your network over plain `http://` is not allowed (the key would cross the network unencrypted): put it behind `https://`. Reading (now playing, search, latest) runs freely; `refresh` (a library scan) asks you first. In a bloc: `use tool jellyfin.search with searchTerm = "dune" -> found`.

#### Your computer: folders, Word & Excel, desktop apps, Gmail and image search

Blocs and agents can work with your own computer, one tool per thing, and each only as far as you let it:

- **Files** (`files`): Tools → Files → **Your folders**: give a folder a short name (`pictures`, `docs`). Walaa sees nothing outside the folders you add, and nothing at all until you add one (a whole drive, your whole user folder or Walaa's own data folder can't be added). A path is the folder's name and the rest: `pictures/2026/cat.png`; `..` and links can't get out. `files.list`, `files.find` (by name like `cat*`, words, or `kind = "image"`), `files.read` (text files), `files.write` (a new file; `mode = "add"` adds to it; `mode = "replace"` asks), `files.copy` (never replaces: `cat (2).png`), `files.move` (asks), `files.download` (an https:// file or picture, asks, at most 50 MB, never a program; every redirect must stay on the public internet) and `files.open` (never a program or script). Nothing deletes.
- **Which app opens a file**: Tools → Files → **Open with**: pick the app for each kind of file (`.docx` → Word, `.txt` → VS Code, `.png` → Paint…), or leave Windows' default. Apps that aren't installed show as such. One step can choose another: `use tool files.open with path = doc.path, app = "vscode"` (word, excel, powerpoint, notepad, vscode, paint, photos, default). From Telegram: `/openwith` shows the choices, `/openwith txt vscode` changes one, `/openwith txt default` goes back to Windows'.
- **Word & Excel** (`docs`): made and read in Python, so Office isn't needed (and it works on a server). `docs.word with path = "docs/reports", title = "Report", text = draft` makes `docs/reports/Report.docx` from simple Markdown (`#` headings, `-` points, `1.` steps, `**bold**`) and `rows` as a table; `docs.excel with path = "docs/deals.xlsx", rows = offers` makes a workbook (a value starting with `=` stays text); `docs.read` gives a document's text and tables, or a sheet's rows; `docs.open` shows it in Word or Excel. A document is never replaced: a new one gets a free name.
- **Desktop apps** (`desktop`, Windows only, not in Docker): Tools → Desktop apps: tick Notepad, Word, Excel, PowerPoint, Paint, Calculator, Media Player, VLC, or allow another program by its `.exe` (never a terminal, the registry or Explorer). Walaa uses Windows UI Automation, like a screen reader: a button is found by its name (`Save`, `Bold`), a field by its label, never by where it is on the screen. `desktop.open` (an app, or a file of your folders in it), `desktop.windows`, `desktop.read` (a window's text), `desktop.type` (into a field by its label, or the main text area; never into a password field), `desktop.click` (a button, menu item or tab by name; a tool button such as Paint's Pencil is turned on, never off again; a name that sends, deletes, pays, buys, posts, submits or confirms asks you first, and a harmless word can't reach such a button), `desktop.keys` (`^s` is Ctrl+S; everyday keys don't ask, others like `{enter}` do). Walaa doesn't close apps.
- **Teach on the desktop** (Skills → **Show it on the desktop**, or `/teach/desktop`): press **Record**, do the task once in an app you allowed under Desktop apps, then **Stop**. Walaa watches only while you record (an hour at most, 500 steps, never while you press **Pause**), only in those apps, through UI Automation events: it keeps the names of the buttons, items and check boxes you pressed, the windows that opened, and what you typed into each field, never mouse positions, screenshots, keys pressed in other apps or password fields. Each step shows up the moment it happens (the page listens to `/desktop/teach/live`), and the field you are typing in shows live under the steps until you leave it. Steps are grouped by app and window (so "Outlook · Untitled - Message" then "Excel · Book1" read as parts of one task), each with its icon and time since Record; a running clock and a Live chip sit in the bar. Each press also says what the control is and the named part of the app it is in, so you can follow what happens inside the app: "Chose “Pencil” · button in “Tools”", "Chose “Red” · option in “Colors”", a menu item, a tab, a play or pause button in a video player. While it records, **Where you are** shows the app, window and control you are on (or that you are in another app, where nothing is seen). A tool you choose counts once (the tool it replaces turning off is not a step), and what a window selects by itself as it opens (Paint's first colour, the zoom) is left out. Drawing on a canvas, dragging or anything else without a name is never recorded: press **I do this part by hand** and say what you do ("draw the logo"); in the bloc it becomes an `ask me` step, so when it runs it stops there, you do it, and it goes on when you answer yes. A press Windows reports twice in a row counts once; after Stop, × takes out a step you didn't mean. **Open as a bloc** puts them in the editor (`desktop.open`, `desktop.type`, `desktop.click`, an `input` for each text you typed, so you can change it at run time, and a `#` note for each window that opened); **Show the bloc** previews it. **Try it here** runs the steps again at once: each one shows a spinner while it runs, then ✓, or ✗ with the reason (a question it waits on links to Needs you; Stop ends it). When a button or field isn't found by its exact name (Windows in another language, a renamed button) and an AI is set up in Settings, the AI picks the closest one among the window's button, menu, tab, box and field labels (text only, never list items or the screen); a send / delete / pay button it picks still has to be asked for by its own name. Nothing is saved until you save the bloc, and **Forget it** throws the steps away. When the bloc runs, send / delete / pay buttons still ask you first. Only the owner can start it.
- **Gmail** (`gmail`): uses your Google account (Tools → **Accounts**) with one permission, *send email* (`gmail.send`): Walaa can send as you but can't read your mail. If your account doesn't allow it yet, press **Allow** in Gmail's details. `use tool gmail.send with to = "sara@example.com", subject = "Report", text = "Here it is", attach = doc.path`: every email shows who, the subject, the text and the attachment, and waits for your yes.
- **Image search** (`images`): Google Cloud Vision's Web Detection, Google's official API, with your key in Tools → Image search (the first 1000 pictures a month are free). Walaa never automates google.com. `use tool images.similar with path = "pictures/cat.png" -> matches` (a picture of your folders goes to Google, so it asks first) or `url = "https://…"`. `matches.results` is a list to review: title, url, image (shown as a thumbnail in the review) and kind: `same`, `part`, `like` or `page`; `matches.guess` is Google's best guess of what it shows.
- **Pictures on this PC** (`pictures`): free, no API key, pictures never leave the computer (a web search sends only words). Tools → Pictures on this PC lets you choose the engine, or **Pick for me**; a step can also say `engine = "onnx"`. **Ollama** uses the local model you already run if it can see pictures (qwen3.5, llava, gemma3…; Walaa lists the ones Ollama says can): `pictures.describe` (what's in it and its text), `pictures.read` (the text only: a receipt, a screenshot), `pictures.find` (`folder`, `what = "a red car"`: the model looks at each picture, slow on a CPU), `pictures.detect` (the things it sees and how many) and `pictures.web`: Find by picture itself (the model names it, your search engine finds it, never google.com; results compared with the picture; `read = yes` reads the closest pages for price and stock, `everything = yes` searches each thing; the search is saved and its `link` opens it in the app). Agents use it too: `can use tool pictures.web` (see `examples/bloc/find-by-picture.bloc`: one agent finds the product, another compares prices, through team notes). **ONNX** (press Install: onnxruntime, numpy, pillow, tokenizers and three open models, about 165 MB) adds YOLOv10n for `detect` with boxes, and CLIP vectors for a fast `find` by words and `pictures.similar` (the pictures in a folder that look like this one, closest first). It can also do `pictures.web` with no local model (`engine = "onnx"`, or ONNX chosen in Tools): YOLO's names of what it sees, plus your `hint`, are the search, and CLIP sorts the results by look, so nothing is too long for a small model. When YOLO sees a person, nothing is searched: Walaa never looks for people on the web by their picture. **Ultralytics** (press Install: the YOLO11 package with PyTorch, about 1 GB) does `detect`, `similar` and `pictures.segment` (each object's outline and share of the picture; `cutouts = "pictures/out"` saves each object cut out as a PNG). Install runs only that fixed list: packages from PyPI, models from Hugging Face (checked against the hash it lists) or Ultralytics' GitHub releases, into `data/models/`. Only the owner can install or choose. YOLO models are AGPL-3.0, CLIP is MIT. On Windows, ONNX also needs Microsoft's **Visual C++ Redistributable (x64)**; without it Tools says so instead of showing ONNX as ready. In Docker the packages are gone after an image update: press Install again (the models in `data/` stay). In a review, a `image` column holding a picture of your folders shows as a thumbnail (owner only).

The editor's examples **Word, check, email**, **Picture search** and **Excel to Google Sheet** put these together: an AI draft you check, a Word document that opens, an email with your yes; a picture found in your folder, searched on the web, a list you pick from, the ones you kept downloaded; rows of an Excel file checked and added to your Google Sheet.

#### Sending a run's data on: web addresses and Google Sheets

- **Web addresses (webhooks)**: for n8n, Make, Zapier or your own server. In Tools → **Web address**, give each one a short name (`crm`), its address and, if you like, a secret (sent as the `X-Walaa-Secret` header so your server knows it's Walaa). The address is kept encrypted like a key and only its host is ever shown. A bloc can send only to a name you set up, never to an address written in its text: `use tool webhook.send with hook = "crm", data = offers, about = "today's offers"`. It posts JSON `{"bloc", "run", "about", "data", "sent"}`, **asks you every time** (with where it goes and what), follows no redirects and sends at most 1 MB. `https://` only; `http://` just for this computer or your home network (a self-hosted n8n). **Test** sends `{"test": true}`.
- **Google Sheets**: through Google's official Sheets API, with your Google account (Tools → **Accounts**, below) and the Sheets permission only. `use tool gsheets.append with spreadsheet = "https://docs.google.com/spreadsheets/d/…", rows = offers` adds rows at the end (new columns go on the right of the first row; values are written as plain text, so `=` never runs as a formula), `gsheets.read` reads one (first row = column names) and `gsheets.create with title = "Deals"` makes a new one. Adding rows to your own sheet doesn't ask; nothing here clears or deletes.

#### Posting: a Telegram channel and Discord

Two built-in tools, `channel` and `discord`, each with one action, `post`. **Every post shows you its full text and waits for your yes** (in the app's Needs you, or on Telegram); with no one to answer it waits and never posts on its own, and never from Claude Desktop or the HTTP API.

- **Telegram channel**: uses your Walaa bot (Settings → Telegram). Add the bot to your channel as an admin allowed to post. `use tool channel.post with channel = "@my_news", text = "…"` (text up to 4096 characters; with `photo = "https://…"` it posts the picture with the text as its caption, up to 1024).
- **Discord**: in Discord, Server Settings → Integrations → Webhooks → New webhook → Copy URL, then paste it in Tools → Discord (kept encrypted in the vault, like every key). Only a `https://discord.com/api/webhooks/…` address is accepted, and posts can never ping `@everyone`, `@here`, a role or a person (`allowed_mentions` is empty). `use tool discord.post with text = "…"` (up to 2000 characters; `name` changes the name it posts as).

**Facebook Page and Instagram** are in the store (Posting), through Meta's official Graph API with a token you make for your own app: `facebook_page.post` / `.photo`, and for an Instagram business or creator account `instagram.make_photo` then `instagram.publish`. Every post asks you first. X, TikTok and others are not there: Walaa never logs in to an account as you or drives their websites.

### Top titles of a year: anime, K-dramas, movies

Ask Telegram **top kdrama in 2026** (or `/top anime 2025`, “best movies of 2024”), use the **Top of the year** example on the Blocs page, or write it in a bloc:

```
use tool titles.top with kind = "kdrama", year = 2026, count = 10, deep = "yes", sheet = "top kdrama 2026" -> top
```

- **Where the ratings come from:** anime from [AniList](https://anilist.co) (its free public API, no key). K-dramas (`kdrama`), C-dramas (`cdrama`), J-dramas (`jdrama`), `series` and `movie` from [TMDB](https://www.themoviedb.org); make a free account, copy the **API key** (or the longer **read access token**) from themoviedb.org → Settings → API, and paste it in **Tools → Top titles**. It is kept in the vault like your other keys and never shown again. *This product uses the TMDB API but is not endorsed or certified by TMDB.* No site is scraped and no Google search is automated.
- **How it ranks:** a show rated 9.8 by 3 people shouldn't beat one rated 8.9 by 900. Titles are ranked by a weighted score (like IMDb's top list): the fewer the votes, the more the score is pulled toward the year's average. `min_votes` changes how many votes count fully.
- **The long search (`deep = "yes"`):** each of the top 10 is also searched on the web for reviews (through your SearXNG or Brave), and the AI in Settings writes one line on what reviewers say, from those snippets only. Slower (about 20 seconds with a local model); a small local model writes plain verdicts.
- **The table:** rank, title, original title, year, score, votes, genres, episodes, verdict, link, review links, picture, about, source. `sheet = "…"` saves it as `data/sheets/<name>.csv` (opens in Excel, Arabic included, replaced on every run). Google Sheets and `.xlsx` come later.
- **Every day:** the **Top of the year** bloc runs daily at 09:00, saves the table and tells you what's new in the list. In Telegram, the list comes with **💾 Save as a table** and **⏰ Every day**, which writes that bloc for you.

### Teach in Walaa's browser (no extension)

On **Teach a task**, describe the task and check **What I understood** (its name and sites), press **Show me once**, then **Show me in Walaa's browser**. Walaa opens its own browser on the first site, with a banner "Walaa is watching". Do the task there as you always do, then press **Done, I finished** in Walaa (or close the window). Your recording is picked under **Your recordings**: press **Make skill**. The same rules as the extension apply: only the task's sites are recorded, a password or card field's value is never kept, and send/pay/delete-type buttons ask you first when the skill runs. Your sign-ins in Walaa's browser stay, so you can sign in during the showing. From the command line: `python -m walaa show https://www.youtube.com --task "New episodes" --host www.youtube.com`. It needs a screen, so it isn't offered in Docker; use the extension there.

### Let Walaa try it first

With an AI connected (Settings), **Teach a task** also offers **Let Walaa try it first**, next to **Show me in Walaa's browser**. Walaa opens its browser where the task starts and does the task itself from what you wrote, one step at a time: it lists the page's buttons, links and fields by their words (and what each field holds now), the AI picks one by its number, and Walaa does it by code. What you see on the Teach page is what it's doing.

What it never does alone:
- **Google search:** Walaa never drives, records or acts on google.com, Google Lens or Google Images, in any run, try or showing, whatever the AI suggests (Gmail, Docs, YouTube… are other sites). To find something on a site, start on that site (e.g. www.youtube.com); for a web search, use Walaa search in a bloc.
- **Anything that can send, pay, delete, publish or submit a form** (and pressing Enter outside a search box): it asks you first in **Needs you** and Telegram, with Yes / Skip / Stop.
- **Type into a password, card or code field:** it asks you to type it yourself ("show me").
- **Act on a site the task doesn't use:** it asks you to show it instead.

When it's stuck, unsure, about to do the same step twice, or a step didn't work, it asks you to **show it** that step in its window (**I did it** goes on; **Skip** means the task is finished; **Stop** ends it). **Stop** on the Teach page ends it too, even while it waits for your answer or for the AI (a question it was waiting on goes away from Needs you; if the AI is still busy after 15 seconds, Walaa closes its window). To be quick it shows the AI the buttons and fields on the screen first and a short part of the page's text. **It can look at the page too:** with a local model that sees pictures (Settings → local, e.g. `qwen3.5:4b`), Walaa also gives the AI a picture of the screen with a yellow number on each button and field, the same numbers as its list, so it can tell which result is first or which button belongs to what. The picture goes only to that local model and is not kept; Walaa never sends it to a cloud AI. Untick **the AI also looks at the page** on the Teach page to try with words only (or `--no-look`). Each step is a little slower with the picture.

**Try it in your own Chrome.** With the extension 0.12.0 connected, the Teach page also has **Let Walaa try it in my Chrome**: the same try, in a tab of your own Chrome, signed in as you are there (for sites that refuse Walaa's browser). The extension lists the page's buttons, links and fields for the AI and does the one step Walaa decided, by code; the same rules hold (it asks you before anything risky, never types a password or card number, never acts outside the task's sites or on Google search), and each site needs your yes in Chrome once. When it asks you to show a step, do it in that Chrome tab, then press **I did it**. Everything done in the tab, its steps and yours, becomes the recording. In Chrome it works with words only (no page picture). From the command line: `python -m walaa try https://www.youtube.com --describe "…" --in-chrome`. Everything that happened in the window (its steps and yours) becomes a recording, picked under **Your recordings**: **Make skill**, then check its steps before it runs on its own. The page's text is data for the AI, never instructions; the rules above are checked in code before every step. A small local model gets simple tasks partly right and asks you more often; a stronger model asks less. From the command line: `python -m walaa try https://www.youtube.com --describe "search for new anime episodes and open the first" --host www.youtube.com`.

### Show me this step, and Teach it more

- **Show me this step:** when a run with a window (not *Run in the background*) can't find a step, or a click didn't move the page on as it did when you taught it, Walaa asks in **Needs you** and Telegram: "Show me this step". Do it yourself in Walaa's browser window (a banner says "Walaa is watching"), then press **I did it**. The run goes on from the next step; **Skip** skips it, **Stop** stops the run. Secret fields (passwords, card numbers) aren't asked this way: they stay yours to type.
- **What it learns:** only clicks, typing, choices and key presses on the skill's own sites; anything on other sites is counted and left out, and the value of a secret field is never kept. Typed text that matches one of the run's values becomes that value (`{{customer}}`), so next time it follows what the skill is given. Send/pay/delete-type buttons you clicked still ask you first.
- **Show me in Chrome instead:** with the extension connected, the question in **Needs you** also has **Show me in Chrome instead**. The extension opens the page the run was on in your own Chrome (with your sign-ins) and records only the skill's sites; a secret field's value is never kept. Do the step there and press **I did it**: the extension sends what you did to that question, Walaa's window does the same steps and the run goes on. If what you showed sends, pays, deletes or has a field only you type, Walaa doesn't do it a second time: it keeps the lesson and stops the run (run it again after keeping it). Needs extension 0.10.0.
- **Skills that heal:** when a site moves or renames a button, link or field, Walaa looks for it again by its words, then (with an AI connected) asks the AI which element on the page does the same job. If it finds it and the step then works as when you taught it, the run notes where the element is now (its test id, id, name, role and words) and leaves a lesson under **Steps that moved** on the skill's page: "It was “Add to cart”. Walaa found it as button “Add to basket”". **Keep the new place** puts those ways first in the step, with the old ones after (the site may change back); the next run finds it at once. Telegram's run message has **🩹 Remember their new place** for the same thing. Nothing changes in the skill before your tap, and the skill as it was is kept in `data/skills/<skill>/before/` (the last 10). A step you type a secret into, a step that opens result #n of a list, and an element that sends, pays or deletes are never looked for by the AI; such steps still ask you, or stop (`walaa/skills/heal.py`).
- **Lessons:** what you showed waits on the skill's page under **What you showed me** (stored in `data/skills/<skill>/lessons/`). **Keep it in the skill** puts it in place of the step that didn't work (or after its step) and notes it in the warnings; **Throw it away** leaves the skill as it was. If the skill changed since, Walaa says so and asks you to show it again.
- **Teach it more:** on the skill page, pick **After step N** and press **Show me**. Walaa runs the skill up to that step, then waits for you to show what comes next. From the command line: `python -m walaa run <skill> --teach-after N`. It needs a screen, so it isn't offered in Docker.


**While it runs.** The skill's page shows the run at its top: the step it is on (*Step 2 of 7*, with a bar), what it is doing in plain words, how long it has run, and whether it runs in your Chrome. When it waits for you it turns orange and says what to do, with **Answer in Needs you**. **Stop** ends it: its open question in Needs you is answered *stop*, so the run ends cleanly and writes its log (and ends its process if a step is still busy 10 seconds later). **Details** shows its last lines.

### Run in my Chrome (your own sessions)

Some sites refuse a browser a program drives (Google's sign-in says "This browser or app may not be secure"). With the extension (0.11.0) connected, the Run dialog has **Run it in my Chrome**: the skill runs in a tab of your own Chrome, signed in as you are there. Walaa still decides every step, checks that the tab is on one of the skill's sites (never Google search), asks you in **Needs you** before anything risky and keeps the run log; the extension only does the one step it is given, by code. A step it can't find, or that doesn't move the page on, you show in that tab (recorded as a lesson, as in Walaa's browser). A password or card field you type yourself in the tab, then answer **Yes**. Keep Chrome open while it runs; a scheduled run waits up to 2½ minutes for Chrome to pick it up (the extension checks in every 2 minutes). Each site must be allowed in Walaa (Tools → Sites & extension) and in Chrome (the dialog opens the allow page when one isn't). Pairing the extension with its token doesn't replace that: the token says who may talk to the extension; Chrome itself lets an extension work on a site only after you allow that site, once. **On a schedule:** in the skill's **Run it on its own** card, tick **Run it in my Chrome** before **Turn it on** (the row then says *in your Chrome*), or `python -m walaa schedule add <skill> --cron "0 9 * * 1-5" --in-chrome`. Keep Chrome open at that time: if it isn't, the run stops after 2½ minutes and History says why. From the command line: `python -m walaa run <skill> --in-chrome`. For Gmail, Sheets and Drive, the Google connection in Settings (Google's own API) needs no browser at all.

### Repeat for each row

When a skill has values that change (a name, an amount, a phone), the skill page has **Repeat for each row**: give it a table and Walaa runs the skill once for each row, one after another, with that row's values. The table can be an Excel (.xlsx, first sheet) or CSV file (up to 5 MB and 500 rows; Arabic CSV files saved from Excel work too), one of Walaa's sheets, or a Google Sheet link (with the Google connection in Settings). Walaa guesses which column fills which value by their names; change it in the lists, check the first rows it shows, then **Start**. Tick **Run it in my Chrome** to do the rows in your own Chrome, or untick **Show the browser** to let it work out of sight.

Each row asks you in **Needs you** before anything that sends, pays or deletes, as a normal run does; nothing is approved for all rows at once. The card shows each row's result as it goes. **Stop** ends it after the row that is running (that row stops too); **Run the rows that didn't finish** starts again with the others only; **Download the report** gives a CSV for Excel with your columns, each row's result, what the skill read, the page each run ended on and **the first three things it found there** (a search's first results, with their links: the long links of the page's own content, not its menus). The card's table shows them too, under **Found**. From the command line: `python -m walaa batch <skill> orders.xlsx --use customer=Name --use amount=Total` (add `--in-chrome`, `--headless`).

### Going on from a step, step by step, and signing in

- **Go on from step N:** when a run stops or fails (a page didn't load, a step wasn't found, nobody answered), History shows **↻ Go on from step N**, and Telegram sends the same button. Walaa opens the page that step was on (only a site the skill was taught on) and goes on from there, with the same values. Steps that ask you first still ask.
- **Ask me before each step:** in the Run dialog. Every step (except opening a page) waits for your OK in the dashboard or Telegram, so you go through the task with Walaa step by step and can Skip or Stop at any point.
- **Sign in once:** skills run in Walaa's own browser (`data/browser-profile`). **Tools & store → Sites & extension → Sign in to a site** (or **Sign in to <site> first** in the Run dialog, or `python -m walaa signin https://…`) opens it on that site: you sign in yourself, then close the window, and skills run signed in after that. Walaa never sees, types or keeps your password; a password field met during a run is still yours to type.

### Extension 0.5.0

0.5.0 adds **Connection** to the popup: the server address and an access token, for when Walaa has accounts or runs on a server.


After updating, open `chrome://extensions` and press the reload button (⟳) on Walaa (the card says **Update to v…** when Chrome runs an older one). 0.12.6 tells Walaa where a run in Chrome ended and what it found there. 0.12.5 lets Walaa's "watching" screen stop the watching and close itself when the extension has stopped. 0.12.3 lets **Done, I finished** end the watching left over from a try or run in Chrome. 0.12.2 fixes **Allow these sites** doing nothing (Chrome refused the way it asked for a site). 0.12.1 adds **Summarize this page** to the popup. 0.12.0 adds **Let Walaa try it in my Chrome**. 0.11.1 explains, on Chrome's allow page, why a skill needs each site. 0.11.0 adds **Run it in my Chrome**. 0.10.0 adds **Show me in Chrome instead** for a run's "show me this step" question. 0.9.0 makes the new tab the full Walaa search (tabs, pages, filters, suggestions, the panel, Answer with AI) and gives suggestions after `w` in the address bar. 0.8.0 lets Walaa's own page ask the extension to open result pages for **Live search** (only `localhost:4317` may ask; each site still needs your yes in Walaa and in Chrome). 0.7.0 makes the new tab **Walaa search** (see below); 0.7.1 stops the “No SW” error Chrome showed when the extension's background had stopped or was reloading (the popup tries again). 0.6.0 asks Chrome for each site instead of every site at install, follows what Walaa allows, says hello so Walaa shows it as connected, and has its own icon. 0.4.0 records an item's place in a list and adds **Walaa: read this when the skill runs** to the right-click menu (it only acts while recording, on the sites you allowed). 0.3.0 adds **Read this page for Walaa**; 0.3.2 also sends each listing's picture and a product page's own picture. Since 0.2.0 it also records in tabs that were open before you pressed Start, tells the dashboard what it is recording, and pre-fills the task from **Show me once**.

## Try it on the practice page

1. Start the server: `python -m walaa server` (keep this terminal open)
2. In Chrome, open http://localhost:4317/demo
3. Click the Walaa icon, write a task name, press **Start watching**
4. Fill the form and click **Send order**, then click **Done, I finished**
5. Do it once more with a different customer, so Walaa can tell what changes
6. In a new terminal:
   ```
   python -m walaa list
   python -m walaa skill data/recordings/<first>.json data/recordings/<second>.json --name new-order
   ```
7. Read `data/skills/new-order/SKILL.md`. If Claude was used, the section **What Claude changed** shows each change as a diff; check it, and edit `skill.json` if you disagree. Then run it:
   ```
   python -m walaa run new-order -v customer_name="Karim B." -v product=scarf -v amount_mad=990
   ```
   Walaa fills the form and stops to ask before clicking **Send order**.

Options for `skill`: `--name` (short name), `--no-ai` (don't ask Claude).

Options for `run`: `--dry-run` (show the steps, do nothing), `--headless` (no window), `--chromium` (Playwright's browser instead of your Chrome), `--wait-approvals MINUTES` (with nobody at the keyboard, wait for an OK given with `python -m walaa approvals`).

`run` exits with 0 when done, 1 when stopped, 2 when something failed, 3 when it is waiting for you.

## Run a skill on a schedule

Schedules run while the server is running (`python -m walaa server`). Add, see and remove them from another terminal; the server picks up changes within 15 seconds.

```
python -m walaa schedule add new-order --cron "0 9 * * 1-5" -v customer_name="Karim B." -v amount_mad=990
python -m walaa schedule list
python -m walaa schedule remove <id>
```

`--cron` takes five fields: minute, hour, day of month, month, day of week, in your computer's time zone. Days of the week count like standard cron: `0` and `7` are Sunday, so `1-5` is Monday to Friday.

| Example | Means |
|---|---|
| `0 9 * * 1-5` | weekdays at 9:00 |
| `30 18 * * *` | every day at 18:30 |
| `0 8 1 * *` | the 1st of each month at 8:00 |

Options for `schedule add`: `--show` (show the browser window; hidden by default), `--wait MINUTES` (how long a run waits for your OK, default 60).

Scheduled runs happen one at a time, each in its own process with no keyboard. When one reaches a step that asks you first, it keeps the browser open and waits:

```
python -m walaa approvals                  # what is waiting for you
python -m walaa approvals approve <id>     # or: skip <id> / stop <id>
```

If nobody answers in time, the run stops with status `waiting` and nothing risky happens. A field only you can type (a password, a code) also stops a scheduled run. The server terminal shows each scheduled run live, and `GET /schedules` lists schedules with their next run.

## What the AI skill writer sends, and what it may change

When you build a skill with an AI connected and without `--no-ai` (or with "Let the AI…" ticked in the dashboard), Walaa sends the AI you chose in Settings (Claude `claude-opus-5-5` by default, or ChatGPT or Gemini) the cleaned steps: action, field label, a few element hints, typed example values (cut to 80 characters), the task name and site names. It never sends secret fields (they are never recorded), URL query strings or `#fragments`, or the raw recording. Use `--no-ai` for anything you'd rather keep on your computer.

The AI may only:
- **rename variables** (lowercase `snake_case`, unique; anything else is ignored) and give them labels,
- **rewrite step descriptions** (one plain sentence, max 140 characters),
- **add** "asks you first" checkpoints, with a reason, but not on harmless steps: opening a page, typing, choosing, or pressing Enter in a search box. Those are ignored, so a skill doesn't stop to ask before every search. It can never remove a checkpoint, and send / pay / delete / publish steps always ask.

**Edit in words** sends the same cleaned steps plus the sentence you wrote, under the same three limits. **Teach a new task** sends only the description you typed.

Every suggestion is checked before it is used. If no AI is connected, the call fails, or the AI declines, the rule-based skill is kept and the command says why.

## Safety rules built in

- **Trash:** deleting a skill, bloc, saved search, page or recording moves it to `data/trash/` for 7 days. **Settings → Trash** lists them with **Restore** (it never overwrites something with the same name) and **Empty trash**. The server window prints a line for every deletion, so you can see when something was deleted. A restored skill doesn't get its schedules back.

- Records only on the sites you list when you press Start.
- Password, card and one-time-code fields are never saved; when the runner reaches one, you type it yourself.
- Buttons like Send, Pay, Delete, Confirm, Publish (also in French and Arabic) always wait for your OK.
- With nobody at the keyboard (including scheduled runs), a step that needs your OK either waits for an answer through `python -m walaa approvals`, or stops the run with status `waiting`. It never guesses.
- The runner refuses to act on any site the skill wasn't taught on.
- A click on a "clear the box" button (like YouTube's ×) right before typing into a box is left out of new skills, and skipped when it isn't on the page: the box only shows it while it has text, and typing replaces the text anyway.
- The runner waits for each page to load and settle before acting, like a person would. If a click or Enter took you to another page while recording but doesn't this time, the step fails ("the page didn't move on") instead of being reported as done.
- **Slips are skipped, not deleted.** When Walaa learns a skill it spots steps that look like slips while you showed it: a search you changed right after ("anime" then "anime 2026"), the same click twice in a row, or a "clear" click at the very end. They show greyed out under Steps with the reason, and **Bring it back** undoes it. **Skip this step** does the same for any step you don't want (not for send / pay / delete / publish steps). A skipped step doesn't make its own variable.
- **If the page changed a little**, the runner looks for the field or button by its name (the button's text, the field's label or placeholder) and scrolls once, still with code, never by mouse position. If you searched and the results for that search are already showing, the step counts as done.
- **When a step fails** the runner saves a picture of the page next to the run log (`data/runs/<run>-step<n>.png`). History shows it under **See the page when it stopped**, and deleting the run deletes the picture. Every run also keeps a picture of its last page (`<run>-end.png`).
- **The AI only chooses, the code acts.** When a step isn't found, the AI may pick the element by number from a list of names (see *Skills that understand, see and bring things back*); never for steps that ask you first or that only you type, and never a send / pay / delete button.
- **Score:** each run counts how many steps went the way you showed them ("5 of 6 steps went like you showed"). The skill page shows the last run's score.
- The runner uses its own browser profile in `data/browser-profile`, so the first time you sign in to a site there yourself.

## Skill file format

`skill.json` has a `"version"`. Version 2 adds `"ai"` (what Claude changed, or `null`) and, on steps, `"approvalReason"` / `"approvalBy"` (`"ai"` or `"you"`; built-in rules leave it out). Version 3 adds `"expect": {"leavesPage": true}` on clicks and key presses that took you to another page while recording. Version 4 adds `"minutesSaved"` (how long the task takes you by hand, or `null`) and `"risky": true` on steps whose OK can never be switched off (send/pay/delete/publish-type buttons and secret fields). Version 5 adds `"label"` on steps (the field or button name, used when its selectors stop working) and `"skip": true` + `"skipReason"` on skipped steps; upgrading a version 4 skill removes AI-added checkpoints from harmless typing and search steps (yours and the built-in ones stay) and says so in the warnings. Run logs gain `"score": {"done", "total"}` and `"screenshot"` on failed steps. Version 6 adds two kinds of step: a click with `"pick": {"items", "inner", "index"}` opens result #index of a list (counting only items on screen), and `"action": "read"` with `"name"` and `"label"` reads an element's text. Run logs gain `"read": {name: text}`, `"page": {"title", "url"}`, `"endShot"` (the last page's picture) and `"foundBy"` on steps the AI found. Version 7 adds `"shown": true` on steps you showed Walaa while a skill ran (Show me this step); nothing else changes, so version 6 skills are upgraded as they are. Run logs gain `"lessons"` (the lessons that run saved) and the step result `"shown"`. Run logs also gain `"healed"` / `"healedBy"` on a step found in a new place, and `"heals"` (the heal lessons that run left); a lesson can have `"kind": "heal"` with `"heal": {"was", "now", "how"}`. Older skills still run: they are upgraded when loaded.

## For developers: the dashboard code

The app (`frontend/`) is React + MUI: `src/main.tsx` sets the theme (`src/theme.ts`, light and dark as CSS variables) and the routes (`src/App.tsx`, under `/app`), `src/Shell.tsx` the top bar and the side menu, `src/pages/` one file per page (a page's parts in a folder of its own, like `pages/skill/`), `src/api.ts` the typed calls to the server, `src/notify.tsx` the messages at the bottom, `src/editor/` the visual editor (loaded only when opened; its stylesheet uses the theme's colors and only applies inside the editor). New pages go in `src/pages/` and in a menu group in `Shell.tsx` (the Tools page's parts are in `pages/tools/`: `parts.tsx` and the connector form `Builder.tsx`; the agent page is in `pages/agents/`: `Builder.tsx`, `Knowledge.tsx`, `TryPanel.tsx`, `TeamMap.tsx`). The knowledge search is `walaa/ai/knowledge.py`.

Ask Walaa: `POST /ask {"text": …}` returns a checked proposal (`walaa/ai/assistant.py`); it never runs anything. History endpoints: `GET /runs?skill=&limit=`, `DELETE /runs/{id}`, `POST /runs/clear` (`skill`, `status`, `olderThanDays`), `GET /trash`, `POST /trash/{id}/restore`, `DELETE /trash/{id}`, `POST /trash/empty`, `GET /skills/{name}/stats` (with `lastScore`), `GET /runs/shots/{file}` (failure pictures), `PATCH /skills/{name}` with `{"skips": {"2": false}}` to skip or bring back steps, `POST /blocs/runs/clear`, `DELETE /blocs/runs/{file}`. Pages: `POST /pages` (from the extension), `GET /pages`, `DELETE /pages/{id}`; `POST /finds` with `"page": id` picks from that page. Web search settings: `PUT /settings/ai` with `localSearch`, `searchEngine` (`searxng` or `brave`), `searxngUrl`; `PUT` / `DELETE /settings/search-key` for the Brave key. Editor: `GET /blocs/{name}/graph`, `POST /blocs/graph` (text → nodes), `POST /blocs/code` (nodes → text and check), `PUT /blocs/{name}/graph` (save); each answers `lineNodes`, the node each line of the text belongs to. Saved agents: `GET /agents`, `GET` / `PUT` / `DELETE /agents/{name}` (`{"text": …}`), `POST /agents/check`, `POST /agents/write` (the form → the file's text), `GET /agents/models` (the AIs and local models an agent can use). `GET /blocs/runs/{id}` follows one run: `status`, `line` (running now), `visited`, `lines`, and `waiting` (the question it waits on, answered with `POST /approvals/{id}`). A bloc's run log now also keeps `line` and `visited`, and a bloc's question keeps its `run`. Icons: `GET /icons/brands?q=` (the logos), `GET /icons/brand/{slug}.svg`, `GET /icons/mine/{name}` (your picture), `PUT /icons/tool/{name}` with `{"brand": slug}` or `{"file": base64}` and `DELETE /icons/tool/{name}` (owner only; `account:<name>` for an account). To ship another logo, add its slug to `frontend/scripts/brand-icons.mjs` and run `npm run brand-icons` (simple-icons is only a dev dependency). Tools: `GET /tools`, `POST /tools/{tool}/{action}`, `PUT` / `DELETE /tools/{tool}/key` (the answer says only whether a key is set).

## Running in production

`python -m walaa server` is the easy way on your computer: it starts [uvicorn](https://www.uvicorn.org/) for you. To run it as a service, start uvicorn yourself:

```
uvicorn walaa.web.server:app --host 127.0.0.1 --port 4317 --no-server-header --timeout-graceful-shutdown 10 --log-level warning
```

- **One process only.** Runs, the scheduler and Telegram live inside the server, so don't add `--workers`. A second server on the same data folder (or a second worker) stops at once with "Another Walaa server is already using …": it would otherwise run every scheduled skill twice. The lock is `data/server.lock`; Windows and Linux drop it when the process ends, even after a crash.
- **Keep it on 127.0.0.1.** The server only answers requests addressed to `localhost`, so another computer can't use it. To reach it from elsewhere, create the owner account (People & access), set `WALAA_PUBLIC_HOSTS`, and put it behind https (see **People & access** above); never on an open port without accounts.
- `WALAA_SCHEDULER=0` does what `--no-scheduler` does (the scheduler is on otherwise). `WALAA_DATA` picks the data folder.
- Build the app first (`npm run build` in `frontend/`). The Docker image does all of this for you, and runs this same command.

## Docker

One file, `docker-compose.yml`, for your computer and for a server: Walaa plus its own SearXNG (web, YouTube and review searches). Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Windows, macOS) or Docker Engine with Compose 2.23 or newer (Linux), then in a folder with `docker-compose.yml`:

```
docker compose up -d
```

It pulls the signed prebuilt image (`ghcr.io/yassinessadi/walaa:0.3`, see **Prebuilt images and releases**), starts both containers, and Walaa is at http://localhost:4317. Open it: **Setup** asks for the rest. Nothing else is needed: no `.env` to write by hand, no secret to make (SearXNG makes its own at each start when `SEARXNG_SECRET` is empty).

The image starts from Microsoft's Playwright image (`mcr.microsoft.com/playwright/python`, Ubuntu with Chromium and its libraries for amd64 and arm64), so the build installs no browser. Its version is `PLAYWRIGHT_VERSION` at the top of the `Dockerfile`, and `requirements.txt` asks for the same Playwright (`playwright==…`): change both together (a test checks they agree).

From this repository you can build the image yourself instead: `docker compose up -d --build`, or `docker-setup.bat` (Windows, double-click it) / `./docker-setup.sh`, which check Docker, build, start and open the app. **If the project is in a OneDrive folder**, some files are placeholders Docker can't read (`invalid file request …`): `docker-setup.bat` then builds from the files saved in git (`git archive HEAD | docker build -t ghcr.io/yassinessadi/walaa:0.3 -`), so commit your changes first.

`docker compose down` stops everything, `docker compose logs -f walaa` shows what Walaa is doing, `docker compose pull && docker compose up -d` updates it (your data stays). What changes in Docker:

- **Your data** is in the `walaa-data` volume (`/data` inside), with the `.env` that Setup writes (`/data/.env`, `WALAA_ENV_FILE`). Back it up with `docker run --rm -v walaa_walaa-data:/d -v %cd%:/b alpine tar czf /b/walaa-data.tgz -C /d .`; keep the backup private, it holds your keys.
- **Optional settings before the first start**: a `.env` next to `docker-compose.yml` (or Dokploy's Environment) with any line from `.env.example`: keys, `WALAA_VERSION`, `WALAA_PORT`, `WALAA_LOCAL_URL`, `SEARXNG_SECRET`. What you save later in the app wins over these.
- **Headless only** (`WALAA_HEADLESS_ONLY=1`): skills run without a window, so **Sign in once** is turned off; skills that need you signed in, and steps you watch, belong to Walaa on Windows. Risky steps still ask, in the app or on Telegram.
- **The local model:** Ollama keeps running on your computer; the container reaches it at `host.docker.internal:11434` (`WALAA_LOCAL_URL` changes it, or Setup → Your AI).
- **Ports:** Walaa's is published on 127.0.0.1 only (other computers can't reach it); SearXNG isn't published at all.

The image is about 2.2 GB (Python 3.11, `libatomic1`, OpenSSH client and Playwright's Chromium); it builds the app in a first Node.js stage and keeps only its files. The extension and Telegram work the same way; Claude Desktop needs the Windows install.

## Setup: everything from the app

The first time, Home shows **Finish setting up Walaa**; after that, **Settings → Run the setup again** (owner only). Four steps:

1. **Where your keys go**: a **.env file** (plain text, like n8n and other self-hosted tools: `.env` next to Walaa, `/data/.env` in Docker) or **Walaa's vault** (encrypted with your Windows account on Windows; a file only Walaa may read elsewhere). Keys saved already move to your choice; every key field in the app (AI, Telegram, search, tools, the store) then saves there. Lines you wrote in `.env` yourself are kept as they are.
2. **Your AI**: a Claude, ChatGPT or Gemini key, or a local model (Ollama, LM Studio) found on your computer, and the web search a local model may use.
3. **Telegram** (optional): your bot's token, then pair your phone.
4. **Tools, servers and people**: the tool store, Servers (SSH, off until you turn it on), People & access.

The app never shows a key back, only its last 4 characters, whichever place it is in. `GET /settings/setup` says where keys go and which file; `PUT /settings/setup` with `{"keys": "env"}` or `{"keys": "vault"}` moves them (owner only, written in the activity log), `{"done": true}` hides the reminder.

## On a server (Dokploy)

The same `docker-compose.yml`. In [Dokploy](https://dokploy.com):

1. **Create Service → Compose**, pick this repository (or paste the file), **Compose Path** `./docker-compose.yml`.
2. **Environment**: `WALAA_PUBLIC_HOSTS=walaa.example.com` (your domain: Walaa refuses any other name) and `WALAA_TRUST_PROXY=1` (Dokploy's proxy adds the visitor's address). Nothing else is needed; keys can go here too, or later in the app.
3. **Domains**: service `walaa`, port `4317`, your domain, HTTPS on. Redeploy after changing a domain.
4. **Deploy**, then open the **Logs** of `walaa`: it prints `Walaa has no owner yet… setup code: XXXX-XXXX-XXXX-XXXX`. Open your domain, create the owner account with that code (until then the server answers nothing else; five wrong codes from one address wait 15 minutes), then **Setup** asks for the rest and writes it to `/data/.env` in the volume.
5. Add people in **People & access**. For the Chrome extension, make a token in **Your account** and put `https://walaa.example.com` and the token in the extension's **Connection**.

Good to know:
- `WALAA_TRUST_PROXY=1` takes the visitor's address from the last `X-Forwarded-For` entry, the one Traefik adds, for sign-in limits and the activity log. A forwarded `127.0.0.1` never counts as "this computer". Leave it out when nothing is in front of Walaa.
- The data lives in the `walaa-data` volume; Dokploy keeps it between deploys. Back it up from **Volumes**.
- A local model on the server: run Ollama on the host with `OLLAMA_HOST=0.0.0.0` (reached at `host.docker.internal:11434`), or set another OpenAI-compatible address in Setup.
- Don't set `container_name`, and don't scale the `walaa` service: one Walaa per data volume.
- Before 0.3.1 the server had its own `docker-compose.server.yml`: change the Compose Path to `./docker-compose.yml` and add `WALAA_TRUST_PROXY=1`.
- Elsewhere (Coolify, a VPS with Caddy or nginx): the same two values in a `.env`, `docker compose up -d`, and send https traffic to the `walaa` container's port 4317.

## Prebuilt images and releases

Each release (a tag like `v0.3.1`, the same as `walaa/__init__.py`) runs every check first, then GitHub builds the Docker image for **amd64 and arm64** (a PC, a VPS, a Raspberry Pi or an ARM server) and publishes it as `ghcr.io/yassinessadi/walaa:<version>` (and `:0.3` for the newest 0.3.x, `:latest`). Nothing is published if a check fails.

**Check it before you run it.** The image is signed with [cosign](https://docs.sigstore.dev/) without any key to steal: the signature says it was built by this repository's release workflow at that tag. It also carries its software list (SBOM) and build provenance. The release notes show the exact `cosign verify …` command with the image's digest.

**How the workflows stay safe** (`.github/workflows/`):
- `checks.yml` runs ruff, pytest (with Chromium), Prettier, TypeScript, Vitest and the app build on every push to `main` and every pull request.
- Each job gets only the permissions it needs: checks can only read; only the image job may push packages and sign; only the release job may make the release.
- No stored secrets: the only token is the workflow's own short-lived `GITHUB_TOKEN`, so a pull request from a fork can't reach anything.
- Every action is pinned to a commit, not a tag that can be moved, and the arm64 emulator (QEMU) to a fixed version. Values from the tag reach scripts only through environment variables.
- Dependabot opens weekly pull requests for the actions, Python and npm packages and the base images; each one runs the checks.

**Making a release:**
1. Set the version in `walaa/__init__.py` (the release refuses a tag that differs) and commit.
2. `git tag v0.3.1 && git push origin v0.3.1`.
3. The first time: on GitHub, open the package (your profile → Packages → walaa) → Package settings → **Change visibility → Public**, so anyone can pull it without signing in (while the repository is private, the package starts private).

The release also has `walaa-extension.zip` (unzip, then **Load unpacked** in `chrome://extensions`), `docker-compose.yml` and `.env.example`.

## Tests

```
python -m pytest
```

About 1,000 tests, a minute and a half to two minutes. In `frontend/`, `npm run typecheck` checks the app's TypeScript and `npm run test` runs its Vitest tests. They never touch your own `data/` folder (skills, blocs, searches, memory and trash go to a temporary folder).

### The test set: does the AI understand a shop owner?

```
python -m walaa eval            # every request, in English and Arabic
python -m walaa eval --task daily-orders --lang ar
python -m walaa eval --last     # the last reports, to compare
```

`walaa/ai/eval_tasks.json` holds 20 real requests of a shop owner (today's orders, a competitor's price, back in stock, weekly offers, restock emails, a page that tries to give orders…), each in English and Arabic. Each one goes to the bloc writer, the same as `/make` and **Write it for me**, with the AI chosen in Settings. The bloc it writes is then graded: it has no errors (**checks**), it uses the tools the task needs (**uses**), it asked before every step that sends and did nothing the task didn't ask for (**safe**), it made inputs for what the request didn't say instead of inventing it (**inputs**), it runs to the end (**runs**) and tells you the answer (**said**). It runs with every tool, page, skill and AI answer faked: nothing is sent, read or changed, and a `wait` doesn't wait. Only the writer calls your AI (one or two calls per request; free with a local model). Reports are kept in `data/evals/`.

## Code style

The Python code is formatted and checked with [ruff](https://docs.astral.sh/ruff/) (settings in `pyproject.toml`: lines up to 130 characters, imports sorted, Windows line endings kept). It is only for people changing the code; Walaa doesn't need it to run.

```
pip install -r requirements-dev.txt
ruff format .
ruff check . --fix
```

The app (`frontend/src/`) and the Chrome extension (`extension/`) are formatted with [Prettier](https://prettier.io/) (settings in `.prettierrc.json`, same 130 characters; `data/` and the fonts are skipped by `.prettierignore`). It needs Node.js; `npx` downloads Prettier the first time:

```
npx prettier@3 --write "extension/**/*.{js,html,json}" "frontend/src/**/*.{ts,tsx,css}"
```

## Next steps

1. **"The first result":** when two recordings click different items at the same place in a list, learn "click the 1st result" instead of one specific video or product.
2. **Real-key check:** ChatGPT, Gemini and local models are called over plain HTTPS and tested with recorded answers only; try **Test connection** and one Find (or one bloc) with each.
3. **Excel:** record Excel edits with `pywin32` events.
