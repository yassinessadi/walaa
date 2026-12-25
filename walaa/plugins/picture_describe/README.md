# Describe a picture

Finds a picture in one of your folders by its name, describes it with the local model you pick, and
keeps the answer in a list, a note or a sheet if you ask. Nothing leaves this computer.

It needs **Files** (a folder you allowed in Tools → Files) and **Pictures on this PC** with Ollama
and a model that sees pictures (like `ollama pull qwen3.5:4b`).

From Telegram:

```
/tool use -see "cat"
/tool use -see "receipt" question="what's the total?" save=sheet save_in=receipts
/tool use -see "cat" folder=pictures model=qwen3.5:4b save=note
```

The answer comes back with the picture itself. In a bloc:

```
use tool picture_describe.describe with name = "cat", folder = "pictures", save = "list" -> seen
tell me seen.summary
```

It is also an example of a plugin with real logic, all in plain files:

- `plugin.json`: the tool `picture_describe.describe`, its values, and its short name `see`.
- `blocs/picture-describe.bloc`: the logic. It checks what you asked, finds the picture
  (`files.find`), describes it (`pictures.describe`), keeps it (`lists.add`, `notes.write` or
  `sheet.add_row`) and returns the answer.

No code of the plugin runs inside Walaa: the bloc can only use the tools you have, and every tool
keeps its own limits (only your folders, never a password field, sending asks you).
