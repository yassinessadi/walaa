# Bloc (Walaa) for VS Code

The Bloc language of [Walaa](../../docs/BLOC.md), in VS Code:

- **Highlighting**: statements, tools (`youtube.search`), skills, `{…}` inside messages, results after `->`, comments.
- **Errors and warnings as you type**, from Walaa's own checker, so VS Code says exactly what the Blocs page says:
  an unknown tool or a missing value is an error; a skill that doesn't exist yet, a tool that isn't ready, a word that
  should be in quotes or a result nothing uses is a warning (Problems panel, and a wavy line).
- **Completion**: statements at the start of a line (with their template), the tools of your Walaa after `use tool`
  (with the values they need), each tool's values after `with`, your skills after `run skill`, your blocs after
  `use bloc` and `import`, your agents after `ask agent`, and the names set above plus the functions in expressions
  and `{…}` (with your own `define` functions, and the words `and`, `or`, `contains`, `is empty`…).
- **The parts of a value after a dot**: `product.` offers `name`, `price`… of the records you wrote, `offers.` what
  `find` gives (`cheapest`, `first`…), `o.` in `for each o in offers` the parts of one offer, and after them the
  functions you can chain (`offers.filter(…)`). It follows `filter`, `sort_by`, `first`, `map(list, x => {…})` and the like.
- **The values of a function as you type** (like Pylance's parameter hints): `round(` shows `round(number, digits?)`
  and which value you are on; it works for your own `define` functions too.
- **Go to definition** (F12, or Ctrl+click) on a name: where it was set, the input, the loop or the `define`.
- **Outline** (and Ctrl+Shift+O): the bloc, its `when`, inputs, functions, agents and main loops.
- **Hover** on a tool, a function, a statement or a name: what it does, its values, whether it asks you first, where a
  name was set and what parts it has.
- **Format Document** (Shift+Alt+F): 2 spaces per level, one space between words outside quotes, ` -> `, no spaces at
  line ends, at most one empty line. What is in quotes stays as written; if the tidy bloc would do anything
  differently, only the line ends are tidied.

It starts `python -m walaa bloc serve` (`walaa/blocs/service.py`) in your Walaa folder. That service only reads: it
never runs, saves or changes a bloc, and never calls an AI. Nothing leaves your computer.

## Install

Pack it and install it (no npm needed), then reload VS Code:

```
python editors/vscode-bloc/pack.py
code --install-extension dist/bloc-0.2.0.vsix
```

Or copy this folder into your VS Code extensions:

```
# Windows (PowerShell)
Copy-Item -Recurse editors\vscode-bloc "$env:USERPROFILE\.vscode\extensions\walaa.bloc-0.2.0"
# macOS / Linux
cp -r editors/vscode-bloc ~/.vscode/extensions/walaa.bloc-0.2.0
```

To remove it, delete that folder.

## Settings

- `bloc.walaaFolder`: the Walaa folder (empty: the open folder, or the folders above the `.bloc` file).
- `bloc.python`: the Python that runs Walaa (empty: `.venv` in the Walaa folder, else `python`).
- `bloc.checkWhileTyping`: check as you type (else when you save).

Commands: **Bloc: Check this bloc**, **Bloc: Reload tools, skills and blocs**, **Bloc: Restart the Bloc service**.
The service's messages are in Output → Bloc (Walaa).

## For developers

The statements and functions come from the web editor (`frontend/src/editor/code/blocLang.ts`); a test fails when
`statements.json` falls behind. `signatures.json` names the values of each function; a Python test checks it
against Walaa's functions (`tests/test_bloc_service.py`). Update it with `UPDATE_VSCODE=1 npx vitest run vscodeSync` in `frontend/`.
