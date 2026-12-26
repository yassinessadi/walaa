# Walaa plugins

A plugin adds to Walaa what a connector alone can't: several web APIs, the logic that ties them together, skills, and tools of its own. It is made only of files: JSON, the [Bloc language](BLOC.md), Markdown and pictures. No code runs inside Walaa, so anyone can install anyone's plugin without handing over their computer.

Install them in **Tools → Plugins**: from the store, or **Add a plugin file** (a `.zip`). Before installing, Walaa shows what the plugin can reach, worked out from its files.

## Make one

```
walaa plugin new shop_helper            a new folder to start from
walaa plugin check shop_helper          read it as Walaa will: what's wrong, what it reaches
walaa plugin pack shop_helper           shop_helper-0.1.0.zip, to share
walaa plugin install shop_helper-0.1.0.zip
walaa plugin list                       installed, and what is in the store
walaa plugin remove shop_helper
```

Have connectors, blocs or skills already? Put them in a plugin as they are: **Make one from yours** in Tools → Plugins, or

```
walaa plugin make shop_helper --connector shopify --bloc weekly-report --skill new-order
```

Keys and sign-ins never go in a plugin: whoever installs it pastes their own.

## What is in a plugin

```
shop_helper/
  plugin.json          who it is, and the tools it adds
  connectors/*.json    web APIs: the same files as Tools → Make a connector
  blocs/*.bloc         its logic, in Bloc
  services/*.json      values its blocs share, set once (a folder, a model): see Services in BLOC.md
  skills/<name>/       skills: skill.json and SKILL.md, as Walaa writes them
  icon.svg / icon.png  its picture (optional)
  README.md            what it does and how to set it up, for people
```

Only `.json`, `.bloc`, `.md`, `.txt`, `.svg` and `.png` files, at most 300 files and 20 MB (5 MB as a `.zip`). Files and folders whose name starts with `.` are left out.

### plugin.json

```json
{
  "version": 1,
  "name": "shop_helper",
  "title": "Shop helper",
  "release": "1.0.0",
  "about": "Restock alerts and a weekly report for a Shopify shop",
  "author": "Sara",
  "homepage": "https://example.com/shop-helper",
  "icon": "shopify",
  "walaa": "0.3.12",
  "tools": [
    {
      "name": "shop_report",
      "title": "Shop report",
      "about": "Reports about your shop",
      "actions": [
        {
          "name": "weekly",
          "about": "the week's orders, best sellers and what to restock",
          "bloc": "weekly-report",
          "params": {"week": "which week, like 2026-W52"},
          "required": ["week"],
          "kind": "read",
          "alias": "week"
        }
      ]
    }
  ]
}
```

| Field | |
|---|---|
| `version` | The file's format: `1`. |
| `name` | 2 to 30 small letters, digits or `_`, starting with a letter. |
| `release` | Its own version, like `1.0.0`. Installing a newer release over an older one is an update. |
| `icon` | A logo that comes with Walaa (`shopify`, `github`…; search them in any tool's icon picker), or `icon.svg` / `icon.png` in the folder. |
| `walaa` | The oldest Walaa it works with. |
| `tools` | Tools whose actions are blocs of this plugin (below). Optional. |

### Tools made of blocs

An action of a plugin's tool runs one of its blocs: the action's values are the bloc's inputs, and what the bloc returns (`return …`) is the action's result. So a bloc anywhere can do `use tool shop_report.weekly with week = "2026-W52" -> report`, an agent can be given `can use tool shop_report.weekly`, and Telegram and Claude Desktop see it like any tool.

`kind` is `read`, `create`, `update`, `delete` or `send`. A `send` or `delete` action asks you before it starts. `alias` (optional, 1 to 20 small letters, digits, `-` or `_`) is a short name for Telegram: `/tool use -week "2026-W52"`. It works as soon as the plugin is installed, and `/tool help` lists it. Inside, the bloc asks you before anything risky it does, as every bloc does.

The example in the store, **Weather report** (`walaa/plugins/weather_report/`), is a connector, a bloc and a tool that runs it:

```
bloc "Weather report: today"
input city = "Rabat"
input latitude = 34.02
input longitude = -6.83

use tool openmeteo_daily.days with latitude = latitude, longitude = longitude, forecast_days = 1 -> w
set low = w.daily.temperature_2m_min[1]
set high = w.daily.temperature_2m_max[1]
set rain = w.daily.precipitation_sum[1]
return "{city} today: {low}° to {high}°, rain {rain} mm"
```

The second example, **Describe a picture** (`walaa/plugins/picture_describe/`), has real logic and no connector: one
bloc checks what you asked, finds the picture by its name in one of your folders (`files.find`), describes it
with the local model you pick (`pictures.describe`), keeps the answer in a list, a note or a sheet if you say
so (`lists.add`, `notes.write`, `sheet.add_row`) and returns it. Its action has the short name `see`, so from
Telegram `/tool use -see "cat" save=note` sends back the answer and the picture itself (a tool whose answer has
a `picture` of your folders gets it sent as a photo). Nothing leaves the computer.

A plugin's blocs may use its own connectors and tools, Walaa's tools, and `import` one another.

## Safe by design

- **No code.** Only data files; anything else, a link, or a path outside the folder refuses the whole plugin.
- **Checked like your own.** Connectors go through the same checks as Make a connector, blocs must read as Bloc, and plugin.json must be right, before anything is installed.
- **What it can reach is shown first**, worked out from its files rather than from what it says: the web addresses its connectors call, the keys and accounts they need, the sites its skills work on, and what will ask you first.
- **Never over what is yours.** If a connector, bloc, skill or tool with the same name is yours (or built in), it isn't installed.
- **You stay in the loop.** Anything that sends, pays, deletes or publishes asks you, as always. A plugin's skills ask before every click and key press until you change that in the skill.
- **Removing takes away exactly what it added**: its tools go, and its connectors, blocs and skills go to the trash (History → Trash brings them back). Turning it off turns its tools and connectors off.
- Only an owner can install, turn off or remove plugins.

## Where things go

The plugin as it came is kept in `data/plugins/<name>/`, with `.installed.json` saying what it put where. Its connectors go in `data/connectors/` (marked `"from": "plugin:<name>"`), its blocs in `data/blocs/` and its skills in `data/skills/`, so you can open, run and change them like your own.

## For Walaa's own store

A plugin in `walaa/plugins/<name>/` shows in Tools → Plugins → **In the store**. The server's API: `GET /plugins`, `POST /plugins/preview` and `POST /plugins` (`{"file": base64 zip, "update": false}`), `POST /plugins/store/{name}`, `PUT /plugins/{name}/on`, `DELETE /plugins/{name}`, `GET /plugins/{name}/download`, `POST /plugins/make`. The code is `walaa/core/plugins.py`.
