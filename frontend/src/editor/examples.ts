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
about "Reads a shop page every hour and tells me once when it's back in stock (English, French and Arabic shops)"
when every 1 hour
input url = "https://example.com/product"
# Put your product's page in url: until you do, it won't run on its own.

# Sold-out words first ("not in stock" also has "in stock" in it), then the words of a page you can buy from
set sold_out = ["out of stock", "sold out", "not in stock", "unavailable", "rupture de stock", "épuisé", "epuise", "indisponible", "نفد", "نفذ", "غير متوفر", "غير متاح"]
set available = ["in stock", "add to cart", "buy now", "en stock", "ajouter au panier", "acheter", "متوفر", "أضف إلى السلة", "اشتر الآن"]

recall told -> already
if already is yes:
  stop "Already told you"
try 2 times:
  read page "{url}" -> page
set text = lower("{page}")
set gone = first_where(sold_out, w => text contains w)
set back = first_where(available, w => text contains w)
if gone:
  stop "Still sold out (the page says “{gone}”)"
if not back:
  stop "I can't tell: the page says neither sold out nor in stock. Open it: {url}"
tell me "Back in stock (the page says “{back}”): {url}"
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
    "Photos on this PC",
    "Finds your photos of something with a free local model, you pick, they're copied and described",
    `bloc "Photos on this PC"
about "Finds my photos that show something, with a model on this PC (no API key), I pick, it copies them and writes what each shows"
input look_for = "a red car"
input copy_to = "pictures/picked"

use tool pictures.find with folder = "pictures", what = look_for, count = 20 -> found
expect len(found) > 0 else "No photo shows {look_for}"
review "Pick the photos to keep" with found -> picked
set notes = []
for each p in picked:
  use tool files.copy with path = p.path, to = copy_to
  use tool pictures.describe with path = p.path -> seen
  set notes = notes + ["{p.name}: {seen.summary}"]
tell me "Copied {len(picked)} photos to {copy_to}\\n" + join(notes, "\\n")`,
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
  [
    "Product research desk",
    "Web search, the AI cleans the offers, you check, Excel in a new folder, then your Google Form",
    `bloc "Product research desk"
about "Searches a product on the web, keeps the priced offers, an agent advises, I check, it saves an Excel file in a new folder and opens it, then fills my Google Form once per offer through a skill I teach once (it asks before it sends)"
input product = "iPhone 13 128GB"
input city = "Casablanca"
# Folders: allow one called docs in Tools → Files. The form: teach the skill fill-my-google-form once in Chrome.

# 1. Search the web (your SearXNG, Brave or the AI's search: never google.com)
try 2 times:
  find "{product} price {city}" -> found
if it fails:
  stop "The web search didn't work: {error}"
expect found.count > 0 else "Nothing found for {product}"

# 2. Clean: only offers with a price, cheapest first, at most 15
set offers = take(sort(found.priced, "price"), 15)
expect len(offers) > 0 else "None of the {found.count} results had a price"
set lines = join(pick(offers, "title"), " | ")
agent "analyst" -> advice:
  goal "Which of these offers for {product} in {city} looks the best deal, and which look suspicious (too cheap, no shop)? Open one or two pages if you need to. Offers: {lines}"
  can read page
  max steps 4

# 3. You check: untick bad offers, fix a price
review "Offers for {product} (advice: {advice})" with offers -> kept
expect kept is not empty else "You kept none"

# 4. Excel in a new folder, opened in your app
use tool docs.excel with path = "docs/research/{product}", title = "{product} {today()}", rows = kept -> book
use tool files.open with path = book.path

# 5. Each offer into your Google Form (the skill asks you before it submits)
for each k in kept:
  run skill fill-my-google-form with product = "{k.title}", price = "{k.price}", link = "{k.url}" -> sent
tell me "{len(kept)} offers for {product}: Excel in {book.path}, and {len(kept)} form entries. Advice: {advice}"`,
  ],
  [
    "COD order confirmation",
    "New cash-on-delivery orders, an agent team writes and checks each confirmation, you approve, it emails and logs",
    `bloc "COD order confirmation"
about "Every morning: new cash-on-delivery orders from my Google Sheet; a writer agent and a checker agent prepare each confirmation, I approve every email, and confirmed orders go to the Confirmed tab"
when weekdays at 09:30
input orders = "https://docs.google.com/spreadsheets/d/..."
input shop = "My shop"
# The orders sheet has the columns order, name, email, product, total, status (new for new orders),
# and a second tab called Confirmed. Connect your Google account (Sheets and Gmail) in Tools → Accounts.

use tool gsheets.read with spreadsheet = orders -> book
set todo = where(book.rows, "status", "new")
if todo is empty:
  stop "No new orders today"

# You choose which ones get an email (untick the ones you'll call instead)
review "New orders to confirm" with todo -> picked
set sent = 0
for each o in picked:
  agent "writer" -> draft:
    goal "Write a short, warm cash-on-delivery confirmation email from {shop} to {o.name} for order {o.order}: {o.product}, total {o.total} MAD, paid on delivery. Ask them to reply YES to confirm, or to answer with any change. Leave a note for the checker if something looks odd. Text only."
    can team notes
    max steps 2
  agent "checker" -> final:
    goal "Check this confirmation for order {o.order} ({o.product}, {o.total} MAD, to {o.name}): the order, product and total must be exactly these. Read the writer's notes. Fix anything wrong, keep it short and polite, and give only the final text. Draft: {draft}"
    can team notes
    max steps 2
  # gmail.send shows you the email and waits for your yes
  try:
    use tool gmail.send with to = o.email, subject = "{shop}: please confirm your order {o.order}", text = final
    use tool gsheets.append with spreadsheet = orders, tab = "Confirmed", order = o.order, name = o.name, total = o.total, emailed = today()
    set sent = sent + 1
  if it fails:
    tell me "Order {o.order} wasn't emailed: {error}"
tell me "{sent} of {len(picked)} confirmations sent and logged in the Confirmed tab"`,
  ],
  [
    "Reply desk",
    "Questions from your Google Form: a writer and a checker agent answer from your notes, you approve each reply",
    `bloc "Reply desk"
about "Answers the new questions people sent through my Google Form: a writer agent answers from my notes, in my way of writing; a checker agent removes anything not in my notes; I approve every reply before it is emailed"
when every 2 hours
input form = "https://docs.google.com/spreadsheets/d/..."
input facts_note = "my answers"
# The form's sheet has the columns email and question. Write your prices, hours, rules and a few of your
# own replies in the note “my answers” (Lists & notes): that is how the agents learn your style.

use tool notes.read with note = facts_note -> facts
use tool gsheets.read with spreadsheet = form -> book
recall done -> before
if before is empty:
  set before = 0
set new = skip(book.rows, before)
if new is empty:
  stop "No new questions"

set answered = 0
for each q in new:
  agent "writer" -> draft:
    goal "Answer this question the way I write in my notes, using only the facts in them. If the notes don't answer it, say I'll get back to them soon. Question from {q.email}: {q.question}. My notes: {facts}"
    can team notes
    max steps 3
  agent "checker" -> answer:
    goal "Check this reply against my notes: take out any fact, price or promise that isn't in them, keep it short and kind, and give only the final text. Notes: {facts}. Reply: {draft}"
    can team notes
    max steps 2
  # You read it, change it if you like; Skip leaves it unanswered
  review "Reply to {q.email}: {q.question}" with answer -> final
  if final is empty:
    next
  use tool gmail.send with to = q.email, subject = "Re: your question", text = final
  use tool notes.write with note = "reply desk log", text = "{q.email}: {q.question} → {final}"
  set answered = answered + 1
remember done = len(book.rows)
tell me "{answered} of {len(new)} new questions answered (log: the note “reply desk log”)"`,
  ],
  [
    "Desktop organizer",
    "Sorts a folder into Pictures, Documents and Archives, writes a Word summary and opens it",
    `bloc "Desktop organizer"
about "Sorts the files of a folder into Pictures, Documents and Archives, makes those folders if needed, writes a Word summary of what moved and opens it in my app. Every move asks me first"
input folder = "downloads"
# Allow the folder in Tools → Files with the name downloads (or change the input).

use tool files.list with folder = folder -> all
set moved = []
for each f in all:
  if f.kind is "folder":
    next
  set ext = lower(last(split(f.name, ".")))
  if ext in ["png", "jpg", "jpeg", "gif", "webp", "heic"]:
    set to = "{folder}/Pictures"
  else if ext in ["pdf", "docx", "xlsx", "pptx", "txt", "md", "csv"]:
    set to = "{folder}/Documents"
  else if ext in ["zip", "rar", "7z"]:
    set to = "{folder}/Archives"
  else:
    next
  use tool files.move with path = f.path, to = to
  add "- {f.name} → {to}" to moved
expect len(moved) > 0 else "Nothing to sort in {folder}"
set summary = "# Sorted {len(moved)} files\\n\\n" + join(moved, "\\n")
use tool docs.word with path = "{folder}/Documents", title = "Sorted {today()}", text = summary -> doc
use tool files.open with path = doc.path
tell me "Sorted {len(moved)} files in {folder}. Summary: {doc.path}"`,
  ],
  [
    "Competitor price watch",
    "Reads a competitor page for each of your products, finds their price, and warns you in an Excel report where they are cheaper",
    `bloc "Competitor price watch"
about "Every Monday: reads my products and a competitor page for each from my Google Sheet, finds the competitor's price on the page, and makes an Excel report that warns me where they are cheaper"
when monday at 08:00
input products = "https://docs.google.com/spreadsheets/d/..."
input report_in = "docs/prices"
# The sheet has the columns product, my_price and competitor (the page's https:// address).
# Walaa reads public pages like a visitor: it never signs in. Allow the folder docs in Tools → Files.

use tool gsheets.read with spreadsheet = products -> book
expect len(book.rows) > 0 else "The sheet has no products"
set rows = []
set cheaper = []
for each p in book.rows:
  set theirs = ""
  try:
    use tool web.read with url = p.competitor -> page
    set theirs = price(page)
  if it fails:
    tell me "Couldn't read the page for {p.product}: {error}"
  if theirs is "":
    set note = "no price found"
  else if number(theirs) < number(p.my_price):
    set note = "they are cheaper by {number(p.my_price) - number(theirs)}"
    add "- {p.product}: you {p.my_price}, they {theirs}" to cheaper
  else:
    set note = "you are cheaper or the same"
  add {product: p.product, mine: p.my_price, theirs: theirs, note: note, page: p.competitor} to rows

use tool docs.excel with path = report_in, title = "Prices {today()}", rows = rows -> book_file
if cheaper is empty:
  tell me "Prices checked for {len(rows)} products: you are never more expensive. Report: {book_file.path}"
else:
  tell me "{len(cheaper)} of {len(rows)} products are cheaper elsewhere:\\n{join(cheaper, "\\n")}\\nReport: {book_file.path}"`,
  ],
  [
    "Weekly offers",
    "This week's offers from your Google Sheet, the AI writes the post, you check it, it goes to your Telegram channel",
    `bloc "Weekly offers"
about "Every Friday: takes this week's offers from my Google Sheet, the AI writes a short post, I check and change it, then it goes to my Telegram channel (it asks before posting)"
when friday at 11:00
input offers = "https://docs.google.com/spreadsheets/d/..."
input channel = "@my_shop_channel"
input shop = "My shop"
# The sheet has the columns product, price, old_price and active (yes for this week's offers).
# Your Walaa bot must be an admin of the channel: Tools → Telegram.

use tool gsheets.read with spreadsheet = offers -> book
set week = where(book.rows, "active", "yes")
if week is empty:
  stop "No offer is marked active this week"
review "This week's offers" with week -> picked
expect picked is not empty else "You kept no offer"
set lines = []
for each o in picked:
  add "{o.product}: {o.price} MAD (was {o.old_price})" to lines
set list_text = join(lines, "\\n")
ask ai "Write a short, friendly post for the customers of {shop} about this week's offers. Keep every product and price exactly as written, add two or three emojis, and end with how to order. The offers:\\n{list_text}" -> post
review "The post (change anything you like)" with post -> final
expect final is not empty else "You left the post empty"
use tool channel.post with channel = channel, text = final -> sent
tell me "Posted {len(picked)} offers to {channel}"`,
  ],
  [
    "Restock from stock",
    "Finds what is below its limit in your stock file, you check, it makes the order sheet and emails your supplier",
    `bloc "Restock from stock"
about "Every Thursday: reads my stock in Excel, finds what is below its limit, I check the list, it makes an order sheet in Word and emails it to my supplier (it asks before sending)"
when thursday at 10:00
input stock = "docs/stock.xlsx"
input supplier = "supplier@example.com"
input shop = "My shop"
# The workbook has the columns product, in_stock, limit and order (how many to order; empty: twice the limit).
# Allow the folder docs in Tools → Files.

use tool docs.read with path = stock -> book
expect len(book.rows) > 0 else "{stock} has no rows"
set low = filter(book.rows, r => number(r.in_stock) < number(r.limit))
if low is empty:
  stop "Everything is above its limit"
review "Products to order (untick, or change how many)" with low -> picked
expect picked is not empty else "You ordered nothing"
set lines = []
set table = []
for each r in picked:
  set how_many = default(r.order, number(r.limit) * 2)
  add "- {r.product}: {how_many}" to lines
  add {product: r.product, quantity: how_many, in_stock: r.in_stock} to table
set text = "Hello,\\n\\nPlease prepare this order for {shop}:\\n\\n" + join(lines, "\\n") + "\\n\\nThank you."
use tool docs.word with path = "docs/orders", title = "Order {today()}", text = text, rows = table -> doc
use tool gmail.send with to = supplier, subject = "{shop}: order of {today()}", text = text, attach = doc.path
tell me "Ordered {len(picked)} products from {supplier}. Order sheet: {doc.path}"`,
  ],
  [
    "Daily orders summary",
    "Every evening: today's orders, the money and the best sellers, in one short message to you",
    `bloc "Daily orders summary"
about "Every evening: reads today's orders from my Google Sheet, counts them, adds up the money, finds the best sellers, and sends me a short summary (on Telegram if it is connected)"
when daily at 21:00
input orders = "https://docs.google.com/spreadsheets/d/..."
# The sheet has the columns date (like 2026-12-24), product, quantity and total.

use tool gsheets.read with spreadsheet = orders -> book
set todays = where(book.rows, "date", today())
if todays is empty:
  stop "No orders today ({today()})"
set money = sum(pick(todays, "total"))
set by_product = group_by(todays, o => o.product)
set sold = []
for each g in pairs(by_product):
  add {product: g.key, sold: sum(pick(g.value, "quantity"))} to sold
set best = take(reverse(sort(sold, "sold")), 3)
set lines = []
for each b in best:
  add "- {b.product}: {b.sold}" to lines
tell me "Today {today()}: {len(todays)} orders, {format(money, 2)} MAD.\\nBest sellers:\\n{join(lines, "\\n")}"`,
  ],
];
