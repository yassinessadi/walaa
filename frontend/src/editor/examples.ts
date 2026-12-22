// Blocs to start from: ready to open, change and save.

export const EXAMPLES: [label: string, about: string, text: string][] = [
  [
    "Hello",
    "Says hello: the smallest bloc",
    `bloc "Hello"
about "My first bloc: says hello"
input who = "friend"

tell me "Hello {who}!"
return "said hello to {who}"`,
  ],
  [
    "Price watch",
    "Searches every morning, tells you the cheapest",
    `bloc "Price watch"
about "Looks for offers every morning and tells me the cheapest"
when weekdays at 09:00
input item = "PS5"
input city = "Rabat"

find "used {item} in {city}" -> offers
if {offers.count} is 0:
  stop "No offers today"
tell me "{offers.count} offers. Cheapest pick: {offers.first.title} at {offers.first.price}"`,
  ],
  [
    "Ask before",
    "Asks you, then runs a skill",
    `bloc "Watch something"
about "Asks me first, then opens the anime search skill"
input show = "naruto"

ask me "Search for {show} now?" -> ok
if ok is no:
  stop "Not now"
run skill find-anime with search = "{show}" -> status
tell me "Search finished: {status}"`,
  ],
  [
    "For each",
    "Runs a skill for a list of values",
    `bloc "Several searches"
about "Runs one skill for each line of a list"
input shows = "naruto, one piece, bleach"

for each show in {shows}:
  run skill find-anime with search = "{show}" -> status
  tell me "{show}: {status}"`,
  ],
  [
    "Price drop alert",
    "Tells you only when the price goes down",
    `bloc "Price drop alert"
about "Checks offers twice a day and tells me only when the cheapest one is cheaper than last time"
when every 12 hours
input item = "iPhone 13"
input city = "Casablanca"

try 2 times:
  find "used {item} in {city}" -> offers
if it fails:
  stop "The search didn't work this time: {error}"
set deal = {offers.cheapest}
if deal is empty:
  stop "No prices in today's results"
set price = {deal.price}
recall cheapest -> before
if before is empty:
  tell me "{item}: watching from {price}. {deal.title} {deal.url}"
  remember cheapest = {price}
else if {price} < {before}:
  tell me "{item} is cheaper: {price} (was {before}). {deal.title} {deal.url}"
  remember cheapest = {price}`,
  ],
  [
    "Page watch",
    "Tells you when a page says something",
    `bloc "Back in stock"
about "Reads a shop page every hour and tells me once when it's back in stock"
when every 1 hour
input url = "https://example.com/product"
input words = "in stock"

recall told -> already
if already is yes:
  stop "Already told you"
try 2 times:
  read page "{url}" -> page
if {page} contains "{words}":
  tell me "It says “{words}” now: {url}"
  remember told = yes`,
  ],
  [
    "Daily brief",
    "A morning summary of news on a topic",
    `bloc "Morning brief"
about "Every morning: the news on a topic in 5 short lines"
when weekdays at 08:00
input topic = "AI in Morocco"

try 2 times:
  find "latest news {topic}" -> news
ask ai "Summarize in 5 short lines with the source of each: {news}" -> brief
tell me "{brief}"`,
  ],
  [
    "New on YouTube",
    "A tool, every morning: the top 10 videos for a topic, and which are new",
    `bloc "New on YouTube"
about "Every morning: the top 10 YouTube videos for a topic; new ones get 🆕"
input topic = "top 10 anime 2026"
when daily at 09:00

try 2 times:
  use tool youtube.search with query = topic, count = 10 -> videos
recall seen -> before
set new = 0
for each v in videos:
  if v.url in before:
    tell me "{v.rank}. {v.title} ({v.channel})"
  else:
    tell me "🆕 {v.rank}. {v.title} ({v.channel}) {v.url}"
    set new = new + 1
remember seen = join(pick(videos, "url"), " ")
tell me "{new} new since last time"`,
  ],
  [
    "Top of the year",
    "The best K-dramas (or anime, movies) of a year by rating, saved as a table, every day",
    `bloc "Top K-dramas"
about "Every day: the 10 best-rated K-dramas of the year, with reviews, saved as a table; new ones get 🆕"
input kind = "kdrama"
input year = "2026"
when daily at 09:00

try 2 times:
  use tool titles.top with kind = kind, year = year, count = 10, deep = "yes" -> top
use tool sheet.save with sheet = "top {kind} {year}", rows = top
recall seen -> before
for each t in top:
  if t.url in before:
    tell me "{t.rank}. {t.title} ★{t.score} ({t.votes} votes)"
  else:
    tell me "🆕 {t.rank}. {t.title} ★{t.score} ({t.votes} votes) {t.url}"
remember seen = join(pick(top, "url"), " ")
tell me "Saved in the sheet “top {kind} {year}” (data/sheets)"`,
  ],
  [
    "Find, check, keep",
    "You in the loop: finds the best anime of a year, you check the list, it keeps what you left",
    `bloc "Best anime to my list"
about "Finds the best-rated anime of a year, lets me check the list, then adds what I kept to My anime"
input year = "2026"

try 2 times:
  use tool titles.top with kind = "anime", year = year, count = 15 -> top
if it fails:
  stop "Couldn't get the ratings: {error}"
# waits in Needs you: untick what you don't want, fix a title, then approve
review "Best anime of {year}: keep what you want to watch" with top -> picked
if picked is empty:
  stop "You kept none"
use tool lists.add with list = "my-anime", items = picked, statuses = "to watch, watching, watched" -> saved
tell me "Added {saved.added} to My anime ({saved.skipped} were already there)"`,
  ],
  [
    "Research desk",
    "Everything together: web and YouTube, an AI agent, your check, then a list, a sheet and a note",
    `bloc "Research desk"
about "A full job in one bloc: searches the web and YouTube, an AI agent compares, I check the shortlist, then it keeps a list, a sheet and a note, and tells me what is new since last time"
input topic = "best budget laptop 2026"
input budget = 7000
input count = 8
# to run it every Monday morning, add: when weekdays at 09:00

define fits(item):
  if item.price is empty:
    return yes
  return item.price <= budget

# 1. Gather: the web (two tries), then YouTube (it may be off: go on without it)
try 2 times:
  find "{topic} review price Morocco" -> web
if it fails:
  stop "The web search didn't work: {error}"
try:
  use tool youtube.search with query = "{topic} review", count = 5 -> videos
if it fails:
  set videos = []

# 2. Keep what fits the budget, at most {count}
set picks = []
set options = []
for each o in web:
  if fits(o):
    add o to picks
    add "{o.title} ({o.price}) {o.url}" to options
  if len(picks) is count:
    leave loop
if picks is empty:
  stop "Nothing under {budget} in today's results"

# 3. An AI agent reads the best pages and writes the advice (short lines: small local models think faster)
set choices = join(options, " | ")
set clips = join(pick(videos, "title"), "; ")
agent "analyst" -> advice:
  goal "Compare these options for “{topic}” under {budget} MAD and open the most promising page. Then give the best pick, a runner-up and one thing to avoid, each with its link. Options: {choices}. Videos people watch: {clips}"
  can read page, find
  max steps 6

# 4. You check: untick what you don't want, fix a title or a price, then approve
review "Shortlist for {topic}: keep what is worth buying" with picks -> kept
if kept is empty:
  stop "You kept none"

# 5. What is new since last time
recall seen -> before
set new = 0
for each k in kept:
  if k.url not in before:
    set new = new + 1
remember seen = join(pick(kept, "url"), " ")

# 6. Keep it: a list to follow, a sheet for Excel, a note with the advice
use tool lists.add with list = "shopping", items = kept, statuses = "to check, ordered, done" -> saved
use tool sheet.save with sheet = "research {topic}", rows = kept
set links = join(pick(videos, "url"), "\\n")
use tool notes.write with note = "research-desk", text = "# {topic}\\n\\n{advice}\\n\\nVideos:\\n{links}"
tell me "{topic}: kept {len(kept)} ({new} new since last time), {saved.added} added to Shopping. Advice in the note “research-desk”, the table in the sheet “research {topic}”.\\n\\n{advice}"`,
  ],
  [
    "Watch next",
    "Takes the next show from your list, asks you, opens it, and marks it watching",
    `bloc "Watch next"
about "Takes the next anime from My anime, asks me, opens it, then marks it watching"
input episode = "1"
input site = "youtube"

use tool lists.read with list = "my-anime", status = "to watch" -> waiting
if waiting is empty:
  stop "Nothing left to watch in My anime"
set show = {waiting.first}
ask me "Watch {show.title}, episode {episode}, now?" -> ok
if ok is no:
  stop "Not now"
# Taught Walaa a skill that plays an episode on your site? Use it instead of the next line:
#   run skill watch-anime with search = "{show.title}", episode = "{episode}" -> status
use tool browser.open with site = "{site} {show.title} episode {episode}"
use tool lists.mark with list = "my-anime", item = show.id, status = "watching"
tell me "Enjoy {show.title}! It's “watching” now in My anime"`,
  ],
  [
    "Form for each row",
    "Reads a sheet, you check the rows, then a taught skill fills the form for each one",
    `bloc "Form for each row"
about "Reads a sheet, lets me check and fix each row, then fills the form with my taught skill (which still asks before it sends)"
input sheet = "people"

use tool sheet.read with sheet = sheet -> rows
if rows is empty:
  stop "The sheet “{sheet}” is empty (data/sheets/{sheet}.csv)"
review "Rows for the form: untick or fix any before Walaa fills it" with rows -> checked
for each r in checked:
  # teach a skill called fill-form first (Teach a task), with the inputs name and email
  run skill fill-form with name = "{r.name}", email = "{r.email}" -> status
  tell me "{r.name}: {status}"
use tool notes.write with note = "forms-sent", text = "Filled {len(checked)} forms from {sheet}"`,
  ],
  [
    "Save to a sheet",
    "Tools together: search YouTube, keep each video as a row you open in Excel",
    `bloc "Save to a sheet"
about "Adds the top videos for a topic to a spreadsheet (data/sheets/videos.csv)"
input topic = "learn python"

use tool youtube.search with query = topic, count = 5 -> videos
for each v in videos:
  use tool sheet.add_row with sheet = "videos", day = today(), topic = topic, title = v.title, link = v.url
tell me "Added {len(videos)} rows to the sheet “videos”"`,
  ],
  [
    "Best value",
    "Lists, a function and a loop: ranks offers under your budget",
    `bloc "Best value"
about "Finds offers and lists the 3 cheapest under my budget, with what I save"
input item = "PS5"
input budget = 5000

define saving(price):
  return budget - price

try 2 times:
  find "used {item} Morocco" -> offers
if it fails:
  stop "The search didn't work: {error}"
set picks = []
for each o in offers.priced:
  if o.price > budget:
    next
  add "{o.title}: {o.price} (saves {saving(o.price)})" to picks
  if len(picks) is 3:
    leave loop
if picks is empty:
  stop "Nothing under {budget} today"
tell me "Under {budget}:\\n" + join(picks, "\\n")`,
  ],
  [
    "Small agent",
    "An AI agent that picks its own steps",
    `bloc "Deal hunter"
about "A small agent that compares offers and asks me before anything"
input item = "PS5"

agent "deal hunter" -> best:
  goal "Find the 3 best offers for a used {item} in Morocco and explain why"
  can find, read page, tell me, ask me
  max steps 6
tell me "{best}"`,
  ],
  [
    "Make an app",
    "Makes a small page you can open",
    `bloc "Tip calculator"
about "Makes a small page I can open in my browser"

make page "a tip calculator: bill, tip %, number of people; big friendly buttons" -> page
tell me "Your page is ready: {page}"`,
  ],
  [
    "Word, check, email",
    "Writes a Word report, you check it, then it emails it",
    `bloc "Report by email"
about "The AI writes a report, I check it, it becomes a Word document and goes by Gmail"
input topic = "This week's sales"
input to = "someone@example.com"

ask ai "Write a short report about {topic}. Use # for headings and - for points." -> draft
review "Check the report before it becomes a document" with draft -> text
expect text is not empty else "You skipped it: nothing was written"
use tool docs.word with path = "docs/reports", title = topic, text = text -> doc
use tool files.open with path = doc.path
use tool gmail.send with to = to, subject = topic, text = "Here is the report.", attach = doc.path -> mail
tell me "Done: {doc.name} sent to {mail.to}"`,
  ],
  [
    "Picture search",
    "Finds a picture in a folder, searches the web by it, keeps the ones you pick",
    `bloc "Picture search"
about "Finds my picture, searches the web by it, I pick, it downloads the ones I kept"
input look_for = "cat"
input keep_in = "pictures/found"

use tool files.find with folder = "pictures", name = "*{look_for}*", kind = "image" -> found
expect len(found) > 0 else "No picture called {look_for} in pictures"
use tool images.similar with path = found[1].path -> matches
expect matches.count > 0 else "Nothing like it on the web"
review "Pick the pictures to keep" with matches.results -> picked
for each p in picked:
  use tool files.download with url = p.image, to = keep_in
tell me "Kept {len(picked)} pictures in {keep_in}"`,
  ],
  [
    "Excel to Google Sheet",
    "Copies the rows of an Excel file to a Google Sheet, after you check them",
    `bloc "Excel to Google Sheet"
about "Reads my Excel file, I check the rows, they go to my Google Sheet"
input workbook = "docs/orders.xlsx"
input sheet = "https://docs.google.com/spreadsheets/d/..."

use tool docs.read with path = workbook -> book
expect len(book.rows) > 0 else "{workbook} has no rows"
review "Rows to add to the Google Sheet" with book.rows -> rows
use tool gsheets.append with spreadsheet = sheet, rows = rows -> added
tell me "Added {added.rows} rows: {added.url}"`,
  ],
];
