# The Bloc language

Bloc is Walaa's language: plain text a person can read, with real logic when you need it.
A bloc is a `.bloc` file, one statement per line; lines ending with `:` have indented lines under them.

```bloc
bloc "Cart total"
about "Records, small functions and an imported library"
import money

set cart = [{name: "PS5", price: 3900, count: 1}, {name: "Controller", price: 600, count: 2}]
set cart[2].count = 3
set cheap = filter(cart, item => item.price < 1000)
tell me "Items: {join(cart.map(item => item.name))}"
tell me "Total with tax: {format(money.total(cart), 2)} MAD"
try:
  if money.total(cart) > 10000:
    fail "That is more than the budget"
if it fails:
  tell me "Careful: {error}"
```

Run one: `bloc run examples/bloc/cart.bloc` (on Windows `bloc.bat run …`). The other commands are
`bloc check file.bloc` and `bloc list`. You can also open any bloc in Walaa's Blocs editor (text and nodes).

## Values

| Kind | Written | Notes |
|---|---|---|
| number | `3`, `2.5`, `-1` | |
| text | `"Hello {name}"` | `{…}` puts in any expression: `"{price * 0.9} MAD"`. `\"` is a quote and `\n` a new line |
| yes/no | `yes`, `no` (also `true`, `false`) | |
| nothing | `nothing` (also `none`) | what a function gives without `return` |
| list | `[1, 2, 3]` | `items[1]` is the first, `items[-1]` the last; `items.first`, `items.last`, `items.count` |
| record | `{title: "PS5", "the price": 300}` | `r.title`, `r["the price"]`; an empty record is `{}` |
| function | `o => o.price`, `(a, b) => a + b` | a small function, a value like any other |

A bare word that isn't a variable is just that word, so `set city = Rabat` and `set url = https://…` stay text.
Inside `{…}` a name must be a variable: a misspelt `{nmae}` is caught when the bloc is checked, before it runs.

## Expressions

From the loosest to the tightest:

1. `x => …`: a small function
2. `or`
3. `and`
4. `not`
5. comparisons: `is`, `is not`, `=`, `==`, `!=`, `>`, `<`, `>=`, `<=`, `contains`, `in`, `not in`, `is empty`, `is not empty`
6. `+` and `-`: `+` adds numbers, joins texts (`"Hi " + name`) and joins lists
7. `*`, `/` and `%` (remainder)
8. `^` (power; `2 ^ 3 ^ 2` is `2 ^ 9`)
9. `-x`
10. `a.b`, `a[1]`, `f(x)`, `x.f(y)` and `( )`

`x.f(y)` is the same as `f(x, y)`, so you can chain: `offers.filter(o => o.price < 300).sort_by(o => o.price).first`.
`is` compares without caring about upper and lower case or spaces at the ends; numbers compare as numbers.

## Statements

```bloc
set total = 0                      # a value, kept while the bloc runs
set offer.price = 250              # change one part of a record or list (a copy is made)
set items[3] = "new"               # one past the end adds it
add price to prices                # add to a list (it starts empty)
remove "x" from names
tell me "Found {len(offers)}"      # a message to you (dashboard, and Telegram if connected)
expect len(offers) > 0 else "Nothing found"   # stop with the reason unless it is so
fail "No stock for {item}"         # stop with your own error
stop "reason"                      # end here, with no error
return summary                     # end and give a value back (from a function, or to the bloc that used this one)
wait 10 minutes                    # seconds, minutes, hours: at most 1 hour
```

### Deciding and repeating

```bloc
if len(offers) > 5 and not sold:
  tell me "Lots of offers"
else if offers.count is 0:
  stop "Nothing today"
else:
  tell me "A few offers"

for each offer in offers:          # a list, a number (1 to n), range(1, 10), the lines of a text, or "a, b, c"
  if offer.price > 5000:
    next                           # go to the next round
  if offer.title contains "broken":
    leave loop                     # end the loop
repeat 3 times:
  …
while n < 10:                      # also: repeat until n is 10:
  set n = n + 1
```

### Errors

```bloc
try 3 times:                       # try again when something fails (the internet, the AI, a page, a fail)
  find "used {item}" -> offers
if it fails:                       # optional: {error} says why; without it the last error stops the bloc
  stop "Search is down: {error}"
```

### Functions

```bloc
define with_tax(price, rate):      # at the top level of the bloc
  return round(price * (1 + rate / 100), 2)

set p = with_tax(100, 20)          # in any expression; or: call with_tax(100, 20) -> p
set f = x => with_tax(x, 20)       # a small function: one expression, sees the values around it
set prices = map([100, 250], f)    # a function's name works too: map(prices, double)
```

A function sees the bloc's values, and what it sets stays inside it. Functions can call each other
(also themselves), at most 30 deep.

### Libraries: `import`

```bloc
import money                       # the bloc "money": call its functions as money.total(cart)
import "price tools" as prices     # another name
```

An imported bloc gives its `define` functions only: its own steps don't run. It can import others too.
Blocs are found in Walaa's blocs folder, and, with the `bloc` command, next to the file you run. This is how
plugins will ship logic.

## What a bloc can do in Walaa

These are Walaa's own steps (the Blocs editor's "How to write" tab lists them all, with the tools you have now):

- **Asking you**: `ask me "Order it?" -> ok` and `review "Best of 2026" with top -> picked`.
- **The AI**: `ask ai "…" -> answer`, `agent "name" -> result:` (a small agent with `goal`, `can`, `max steps` and `model`
  lines) and `ask agent researcher "…" -> answer`.
- **The web**: `find "…" -> offers`, `read page "https://…" -> page` and `open "youtube lofi"`.
- **Your skills and blocs**: `run skill name with x = 1 -> status`, `use bloc other with x = 1 -> result`,
  `use tool gmail.send with to = …` and `teach "…"`.
- **Memory**: `remember last = price`, `recall last -> before` and `forget last`.
- **Making things**: `make page`, `make extension`, `make file "x.md" from ai "…"` and `make bloc "…"`, which you
  review before anything is used.
- **The bloc itself**: `bloc "Title"`, `about "…"`, `input item = "PS5"` and `when weekdays at 09:00`.
  An input can have a kind, written after a colon, and say what it is for with `about`:

  ```bloc
  input save: yes/no = no about "Keep the answer"     # a switch
  input count: number = 5                            # "7" given is 7; "many" stops the run
  input where: folder = "pictures"                   # ▾ your folders (also file, picture, list, note, sheet)
  input ai: model                                    # ▾ the AIs you connected, and your local models
  input how: one of "fast", "slow"                   # ▾ these words; the first is where it starts
  input save = "no" one of "no", "list", "note"      # the same, starting somewhere else
  input pic: picture in where                        # ▾ the pictures in the folder chosen in where
  input save_in = "pets" if save is not "no"         # shown only once you say to save
  ```

  Write the inputs in the order you fill them in: the folder, then the picture in it, then what to do.
  "yes" given to a `one of` input picks its first choice that isn't a no (`yes` is `list` above).

  When you run the bloc, or use it as a plugin's tool, each input shows as its control (a switch, a
  number, a ▾ list) with its `about` under it, and a value that isn't of its kind stops the run before it
  starts ("List" is taken as `list`, "yes" as yes). An input with no kind is text as before; given as it is
  to a tool value (`use tool files.find with folder = folder`) it gets that value's list too.

## Services: values set once, shared by many blocs

Like NiFi's parameter contexts. Make a service in the Blocs editor (the box button at the top, or **Services…**
in a bloc's Start panel): a name like `shop`, and its values, each with a kind (folder, model, text…) and what
it is for. Every bloc on this computer can read its values anywhere a value goes, as `shop.folder` (in a step,
⇢ offers them):

```bloc
bloc "Describe a shop photo"
input folder: folder = shop.folder         # starts where the service says; you can still pick another
use tool pictures.describe with path = "{folder}/front.png", model = shop.model -> seen
```

A name of the bloc's own wins: if a bloc has `input shop`, `shop` is that input, not the service. A tool's name
(`use tool pictures.describe`) is never read as a service. Older blocs that say `use service shop` at the top
still work, and say clearly that they need it: a missing service is then a warning when the bloc is checked and
stops it when it runs. Without that line, a missing service is an unknown name, like any other.

Change the folder in the service and every bloc that reads it follows. A service is a file,
`data/services/<name>.json`; a plugin can bring its own (`services/<name>.json` in it), and a service of yours
with the same name wins. Services keep folders, names and models, never passwords, tokens or keys (Settings
keeps those), and `count` can't be a key (`shop.count` is how many values the service has).

## The library

Text:
- `len`, `count`, `upper`, `lower`, `trim`, `title`, `replace(t, a, b)`, `split(t, ",")` and `join(list, ", ")`
- `lines`, `words`, `starts(t, x)`, `ends(t, x)` and `short(t, n)`
- `text`, `number`, `price(t)` (the first price in a text) and `format(n, 2)` (`3,900.50`)
- `matches(t, pattern)` (a regular expression) and `repeat_text(t, n)`

Numbers: `round(x, 2)`, `floor`, `ceil`, `abs`, `min`, `max`, `sum`, `average`, `random(a, b)`, `sqrt` and `power(a, b)`.

Lists:
- `list`, `range(a, b)`, `first`, `last`, `take(l, n)`, `skip(l, n)` and `slice(l, from, to)`
- `sort(l)`, `sort(l, "price")`, `reverse` and `unique`
- `pick(l, "price")`, `where(l, "title", "slim")`, `index_of(l, x)`, `flatten` and `any` (one at random)

With a small function:
- `map(l, f)`, `filter(l, f)`, `reduce(l, (acc, x) => …, start)` and `sort_by(l, f)`
- `group_by(l, f)` (a record), `first_where(l, f)`, `every(l, f)`, `some(l, f)` and `count_where(l, f)`
- `apply(f, x)`

Records: `keys`, `values`, `has(r, "k")`, `get(r, "k", default)`, `merge(a, b)`, `without(r, "k")` and `pairs(r)`.

Values: `type_of(v)` (number, text, yes/no, nothing, list, record or function), `to_json`, `from_json` and
`default(v, "if empty")`.

Time:
- `today()` (2026-12-24), `today(1)` (tomorrow) and `today(-7)`
- `now()` (14:30), `weekday()` and `hour()`
- `add_days(date, n)` and `days_between(a, b)`

## Limits and safety

- **Steps**: a run takes at most 2,000 steps and 200 rounds per loop. A loop that never ends stops with a clear message.
- **Sizes**: a list holds at most 10,000 items, a text at most 200,000 characters, and a bloc runs at most 100,000 small
  functions. A bloc file is at most 100,000 characters.
- **Your OK**: skills a bloc starts still wait for your OK at risky steps. Tools that send, pay or delete always ask
  you. An agent only uses the tools on its `can` line and never approves anything.
- **Only through Walaa's tools**: a bloc can't run code of its own. It reaches your computer only through Walaa's
  tools, with their rules: only the folders and apps you allowed, and never Walaa's settings or keys.

## Old blocs

Every bloc written before still reads the same way. The library functions added later (`map`, `keys`, `title`,
`format`…) can still be the names of your own functions: yours win. A text that looks like JSON or CSS
(`"a {color: red}"`) stays text.
