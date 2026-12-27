/**
 * The library of swarm, as it stands in the language itself. It is not edited here:
 * `npm run library -- update <folder>` takes it over from there, and `compare` says what is new.
 */
export const SOURCES = {
  actors: `# Messages between actors, and what is known about them. \`call\`, \`cast\`, \`!\` and
# \`!?\` need no import.

## Sends a message, and gives the address back, for the next step. \`to ! Message()\` is short
## for it. With a delay, it goes off so many milliseconds later.
pub extern fn cast[M](to: Address, message: M) Address
pub extern fn cast[M](to: Address, message: M, delay: Int) Address

## Sends a message and waits for the reply. \`to !? Message()\` is short for it. Without a
## limit, it gives up after 5 seconds.
pub extern fn call[M, R](to: Address, message: M) R
pub extern fn call[M, R](to: Address, message: M, limit: Int) R

## Whether an actor still runs.
pub extern fn alive(actor: Address) Bool

## The same address, if it leads to this kind of server, or to one that keeps this protocol. It
## also knows for an actor that is gone, so \`Down\` can ask: \`actors.as(who, Guest)\`.
pub extern fn as(address: Address, kind: Address) Option[Address]

## Sets how much memory the running actor may have, in bytes. With more it crashes, and the others go
## on. Without this it is a quarter of what the program may have. Only \`main\` has no limit.
pub extern fn limit_memory(bytes: Int)

## Sets how long the running actor may take from now on, in milliseconds. After that it crashes. A
## server has this limit for the message it is at, and not for the next one. A request to an
## \`HttpServer\` starts with 60 seconds, and its route can set another limit.
pub extern fn limit_time(milliseconds: Int)

## The addresses in a registry.
pub extern fn registered(names: fn(String) Address) List[Address]

## Somebody who waits for a reply of type \`R\`. \`on Take() R from caller do\` gives it, and the server
## keeps it to reply later. Any actor that has it can reply, and the first reply counts. When nobody
## has it any more, whoever waits hears that no reply comes.
pub struct Caller[R] do
end

## Gives a reply to somebody who waits, and says whether anybody still did: not after another reply,
## not when its time was over, not when it is gone, and not after a \`cast\`. For a message without a
## reply there is no value.
pub extern fn reply[R](to: Caller[R], value: R) Bool
pub extern fn reply(to: Caller[Void]) Bool

## The address of whoever waits, to \`monitor\` it.
pub extern fn address[R](caller: Caller[R]) Address
`,

  args: `# Reads the command line into a struct: each field is an option, and its type says what fits.
#
# \`\`\`swarm
# ## Counts words.
# struct Options do
#   ## What to read.
#   @args.Positional
#   file: String
#   ## How many to show.
#   @args.Short("n")
#   top: Int = 10
#   verbose: Bool
# end
#
# options: Options = args.read(Options) |> args.or_exit
# \`\`\`
#
# takes \`notes.txt -n 5 --verbose\`. A field \`dry_run\` is \`--dry-run\`. A Bool needs no value, and
# \`--no-verbose\` turns it off. A List can be given several times. \`--help\` shows all of them
# with the \`##\` comments, and rules of \`validations\` are looked at too, if they need no \`look\`.

import io
import json
import lists
import maps
import options
import reflection
import results
import strings
import system
import validations

## One letter for a field, as in \`-p 8080\`.
pub annotation Short(letter: String)

## The field is given by its place, without its name. A List takes everything that is left.
pub annotation Positional

## Why there are no options: somebody asked for help, or something does not fit.
pub type Stop =
  | Help(text: String)
  | Wrong(problem: String)

struct Part do
  name: String
  flag: String
  short: Option[String]
  kind: String
  docs: String
  default: Option[String]
  is_placed: Bool
  is_switch: Bool
  is_many: Bool
  is_option: Bool
  is_needed: Bool
end

extern fn fit[A](of: Type[A], fields: Map[String, Json]) Result[A, String]

## The options that this program was started with.
pub fn read[A](of: Type[A]) Result[A, Stop], do: parse(of, system.args())

## The same for words from anywhere, for example in a test.
pub fn parse[A](of: Type[A], words: List[String]) Result[A, Stop] do
  parts = lists.map(reflection.fields(of), part)
  match gather(words, parts, {}) do
    Ok(found) -> finish(of, parts, found)
    Err(Help(_)) -> Err(Help(help(of)))
    Err(wrong) -> Err(wrong)
  end
end

## The options, or the end of the program: with the help and 0, or with what is wrong and 2.
pub fn or_exit[A](read: Result[A, Stop]) A
pub fn or_exit(Ok(options)), do: options
pub fn or_exit(Err(Help(text))), do: leave(text, 0)
pub fn or_exit(Err(Wrong(problem))), do: leave("#{problem}\\nTry --help", 2)

## What \`--help\` shows.
pub fn help[A](of: Type[A]) String do
  parts = lists.map(reflection.fields(of), part)
  placed = lists.filter(parts, p -> p.is_placed)
  usage = lists.join(["Usage: [options]"] + lists.map(placed, usage_of), " ")
  own = if takes_help(parts, "-h") do "-h, --help" else "    --help" end
  first = lists.map(placed, p -> (usage_of(p), about(p)))
  others = lists.map(lists.filter(parts, p -> not p.is_placed), p -> (named(p), about(p)))
  rows = first + others + [(own, "Shows this.")]
  width = lists.reduce(rows, 0, (most, row) -> wider(most, strings.length(row[0])))
  lines = lists.map(rows, row -> if row[1] == "" do "  " + row[0] else "  #{pad(row[0], width)}  #{row[1]}" end)
  docs = reflection.docs(of)
  top = if docs == "" do [usage, ""] else [docs, "", usage, ""] end
  lists.join(top + lines, "\\n")
end

fn leave[A](text: String, code: Int) A do
  io.print(text)
  system.exit(code)
end

# ---- what a field takes

fn part(field: Field) Part do
  inner = field.kind |> strings.replace("Option[", "") |> strings.replace("]", "")
  is_many = strings.starts_with(field.kind, "List[")
  is_switch = inner == "Bool"
  is_option = strings.starts_with(field.kind, "Option[")
  Part(
    name: field.name,
    flag: "--" + strings.replace(field.name, "_", "-"),
    short: match reflection.note(field, Short) do
      Some(letter) -> Some("-" + letter)
      None -> None
    end,
    kind: strings.replace(inner, "List[", ""),
    docs: field.docs,
    default: field.default,
    is_placed: options.is_some(reflection.note(field, Positional)),
    is_switch: is_switch,
    is_many: is_many,
    is_option: is_option,
    is_needed: not (is_many or is_switch or is_option or options.is_some(field.default)),
  )
end

fn label(p: Part) String, do: if p.is_placed do "<#{p.name}>" else p.flag end

fn usage_of(p: Part) String do
  name = if p.is_many do label(p) + "..." else label(p) end
  if p.is_needed do name else "[#{name}]" end
end

fn named(p: Part) String do
  start = match p.short do
    Some(short) -> short + ", " + p.flag
    None -> "    " + p.flag
  end
  if p.is_switch do start else "#{start} <#{p.kind}>#{if p.is_many do "..." else "" end}" end
end

fn about(p: Part) String do
  more = match p.default do
    _ when p.is_needed and not p.is_placed -> ["(needed)"]
    Some(value) when value != "" and value != "[]" and not (p.is_switch and value == "false") -> ["(default: #{value})"]
    _ -> []
  end
  docs = if p.docs == "" do [] else [strings.replace(p.docs, "\\n", " ")] end
  lists.join(docs + more, " ")
end

fn wider(a: Int, b: Int) Int, do: if a > b do a else b end

fn pad(text: String, width: Int) String do
  if strings.length(text) < width do pad(text + " ", width) else text end
end

fn takes_help(parts: List[Part], word: String) Bool do
  word == "--help" or word == "-h" and lists.is_empty(lists.filter(parts, p -> p.short == Some("-h")))
end

# ---- the words, one after another

fn gather(words: List[String], parts: List[Part], found: Map[String, Json]) Result[Map[String, Json], Stop]
fn gather([], _, found), do: Ok(found)
fn gather(["--" | rest], parts, found), do: place_all(rest, parts, found)
fn gather([word | rest], parts, found) do
  if takes_help(parts, word) do
    Err(Help(""))
  elsif strings.starts_with(word, "-") and word != "-" do
    match strings.split(word, "=") do
      [name | [_ | _] as value] -> option(name, Some(lists.join(value, "=")), rest, parts, found)
      _ -> option(word, None, rest, parts, found)
    end
  else
    gather(rest, parts, place(word, parts, found)?)
  end
end

fn option(name: String, value: Option[String], rest: List[String], parts: List[Part], found: Map[String, Json]) Result[Map[String, Json], Stop] do
  named = lists.filter(parts, p -> not p.is_placed)
  meant = lists.filter(named, p -> p.flag == name or p.short == Some(name))
  turned_off = lists.filter(named, p -> p.is_switch and "--no-" + strings.replace(p.name, "_", "-") == name)
  match (meant, turned_off, value, rest) do
    ([p | _], _, Some(text), _) -> gather(rest, parts, add(p, Text(text), found)?)
    ([p | _], _, None, _) when p.is_switch -> gather(rest, parts, add(p, Flag(true), found)?)
    ([p | _], _, None, [text | others]) -> gather(others, parts, add(p, Text(text), found)?)
    ([_ | _], _, None, []) -> Err(Wrong("#{name} needs a value"))
    ([], [p | _], None, _) -> gather(rest, parts, add(p, Flag(false), found)?)
    _ -> Err(Wrong("there is no option #{name}"))
  end
end

fn add(p: Part, value: Json, found: Map[String, Json]) Result[Map[String, Json], Stop] do
  match maps.get(found, p.name) do
    Some(Array(items)) -> Ok(maps.put(found, p.name, Array(lists.append(items, value))))
    Some(_) -> Err(Wrong("#{label(p)} is there twice"))
    None when p.is_many -> Ok(maps.put(found, p.name, Array([value])))
    None -> Ok(maps.put(found, p.name, value))
  end
end

fn place(word: String, parts: List[Part], found: Map[String, Json]) Result[Map[String, Json], Stop] do
  match lists.filter(parts, p -> p.is_placed and (p.is_many or not maps.has_key(found, p.name))) do
    [p | _] -> add(p, Text(word), found)
    [] -> Err(Wrong("nothing takes \`#{word}\`"))
  end
end

fn place_all(words: List[String], parts: List[Part], found: Map[String, Json]) Result[Map[String, Json], Stop]
fn place_all([], _, found), do: Ok(found)
fn place_all([word | rest], parts, found), do: place_all(rest, parts, place(word, parts, found)?)

# ---- the struct

fn finish[A](of: Type[A], parts: List[Part], found: Map[String, Json]) Result[A, Stop] do
  missing = lists.filter(parts, p -> p.is_needed and not maps.has_key(found, p.name))
  if missing != [] do
    return Err(Wrong(lists.join(lists.map(missing, p -> "#{label(p)} is missing"), "\\n")))
  end
  value = fit(of, lists.reduce(parts, found, fill)) |> results.map_err(e -> Wrong(relabel(e, parts)))
  validations.check(value?) |> results.map_err(all -> Wrong(lists.join(lists.map(all, p -> said(p, parts)), "\\n")))
end

fn said(problem: Problem, parts: List[Part]) String
fn said(Problem(path: "", message:), _), do: message
fn said(Problem(path:, message:), parts), do: relabel("#{path}: #{message}", parts)

# What a switch and a list are if nobody gives them.
fn fill(found: Map[String, Json], p: Part) Map[String, Json] do
  if maps.has_key(found, p.name) or options.is_some(p.default) do
    found
  elsif p.is_many do
    maps.put(found, p.name, Array([]))
  elsif p.is_switch and not p.is_option do
    maps.put(found, p.name, Flag(false))
  else
    found
  end
end

# \`port: expected ...\` is about \`--port\`, and \`tags[1]: ...\` about \`--tags\`.
fn relabel(problem: String, parts: List[Part]) String do
  match strings.split(problem, ":") do
    [path | rest] -> named_in(path, parts) + ":" + lists.join(rest, ":")
    [] -> problem
  end
end

fn named_in(path: String, parts: List[Part]) String do
  match lists.filter(parts, p -> path == p.name or strings.starts_with(path, p.name + "[")) do
    [p | _] -> label(p)
    [] -> path
  end
end
`,

  assert: `# What a test expects. A test that crashes has failed.

## Crashes if it is false.
pub extern fn is_true(ok: Bool)

## Crashes if the values differ.
pub extern fn equal[A](got: A, want: A)
`,

  assets: `# Files that become a part of the program: pages, templates, migrations, pictures. They are read when
# the program is compiled, so \`swarm run\` and a file from \`swarm build\` find the same ones, and nobody
# has to bring them along.
#
# \`\`\`swarm
# PAGE = assets.text("templates/page.html")
#
# fn main(), do: io.print(strings.replace(PAGE, "{name}", "Ada"))  # => <h1>Hello Ada</h1>
# \`\`\`
#
# A path starts at the folder with the \`swarm.toml\`, or at that of the package it is written in. It is
# written out, and a file that is not there is a mistake before the program runs. What changes on the
# disk later changes nothing in a program that runs.
#
# All of them together can have 64 MB, and they stay in the memory. A constant holds them once for all
# actors. What is larger, or only known while the program runs, is for the module \`files\`.

## The text in a file. It has to be UTF-8.
pub extern fn text(path: String) String

## Everything in a file, also if it is no text.
pub extern fn bytes(path: String) Bytes

## All files in a folder and in the folders inside of it, by their paths from there, in the order of
## their names. Those that start with a dot stay out.
##
## \`\`\`swarm
## MIGRATIONS = assets.folder("migrations")
##
## fn main(), do: io.print(maps.keys(MIGRATIONS))  # => ["1_users.sql", "2_notes.sql"]
## \`\`\`
pub extern fn folder(path: String) Map[String, Bytes]
`,

  bytes: `# Bytes, as they are in files and on the wire. They never change: every function gives new
# ones. \`strings.bytes\` and \`strings.from_bytes\` turn a text into them and back.

## How many bytes there are.
pub extern fn length(data: Bytes) Int

## Whether there are no bytes.
pub extern fn is_empty(data: Bytes) Bool

## The byte at a position, from 0 to 255. The first one is at 0.
##
## \`\`\`swarm
## bytes.at(b"abc", 0)  # => Some(97)
## \`\`\`
pub extern fn at(data: Bytes, position: Int) Option[Int]

## The bytes from one position up to another, which is not part of it. Positions outside
## count as the ends. Nothing is copied.
##
## \`\`\`swarm
## bytes.slice(b"abcd", 1, 3)  # => b"bc"
## \`\`\`
pub extern fn slice(data: Bytes, from: Int, to: Int) Bytes

## Where some bytes are in others for the first time.
##
## \`\`\`swarm
## bytes.find(b"abc", b"c")  # => Some(2)
## \`\`\`
pub extern fn find(data: Bytes, part: Bytes) Option[Int]

## Whether bytes begin with others.
pub extern fn starts_with(data: Bytes, start: Bytes) Bool

## All of them in a row.
##
## \`\`\`swarm
## bytes.join([b"a", b"b"])  # => b"ab"
## \`\`\`
pub extern fn join(parts: List[Bytes]) Bytes

## Bytes from numbers.
pub extern fn from_list(numbers: List[U8]) Bytes

## Bytes as numbers.
pub extern fn to_list(data: Bytes) List[U8]

## Bytes as letters and digits, four for three bytes. JSON has no other way to hold them.
##
## \`\`\`swarm
## bytes.to_base64(b"swarm")  # => "c3dhcm0="
## \`\`\`
pub extern fn to_base64(data: Bytes) String

## The bytes that \`to_base64\` wrote.
pub extern fn from_base64(text: String) Result[Bytes, String]

## Bytes in less room, as a \`.gz\` file has them. What repeats itself gets small, like text and JSON, and
## pictures and films stay as they are.
##
## \`\`\`swarm
## packed = bytes.gzip(b"many many many words")
## bytes.gunzip(packed, 1000)  # => Ok(b"many many many words")
## \`\`\`
pub extern fn gzip(data: Bytes) Bytes

## What \`gzip\` packed, or another program that knows the format. A few bytes can stand for very many, so
## with more than \`most\` of them it is an \`Err\`, and also if something is broken or missing.
pub extern fn gunzip(data: Bytes, most: Int) Result[Bytes, String]

## Two digits for each byte, like \`ff00\`.
##
## \`\`\`swarm
## bytes.to_hex(b"az")  # => "617a"
## \`\`\`
pub extern fn to_hex(data: Bytes) String

## The bytes that such digits stand for.
pub extern fn from_hex(text: String) Result[Bytes, String]
`,

  clib: `# Programs for the command line that have several commands, like \`git add\` and \`git log\`.
#
# \`\`\`swarm
# ## Writes a note down.
# struct Add do
#   ## What to write.
#   @args.Positional
#   text: String
#   @args.Short("t")
#   tags: List[String]
# end
#
# fn main() do
#   clib.run("notes", "Keeps notes in a file.", [
#     clib.command("add", Add, add),
#     clib.simple("list", "Shows all notes.", list),
#   ])
# end
#
# fn add(options: Add) Result[Void, String], do: files.append("notes.txt", options.text)
# #| fn list() Result[Void, String], do: Ok()
# \`\`\`
#
# Each command has a struct for its options, as in \`args\`. \`notes --help\` shows the commands, and
# \`notes add --help\` what one of them takes.

import args
import io
import lists
import math
import reflection
import results
import strings
import system

## One command, made by \`clib.command\` or \`clib.simple\`.
pub struct Command do
  name: String
  about: String
  start: fn(String, List[String]) Result[Void, End]
end

## Why a program ends early: somebody asked for help, the words make no sense, or the command
## did not work.
pub type End =
  | Asked(help: String)
  | Misused(problem: String)
  | Failed(reason: String)

## A command with options, which are a struct. The comment of the struct says what it does.
pub fn command[A](name: String, of: Type[A], run: fn(A) Result[Void, String]) Command do
  Command(name:, about: strings.replace(reflection.docs(of), "\\n", " "), start: (program, words) -> do
    match args.parse(of, words) do
      Ok(options) -> run(options) |> results.map_err(reason -> Failed(reason))
      Err(Help(text)) -> Err(Asked(strings.replace(text, "Usage:", "Usage: #{program} #{name}")))
      Err(Wrong(problem)) -> Err(Misused("#{problem}\\nTry #{program} #{name} --help"))
    end
  end)
end

## A command that takes no options.
pub fn simple(name: String, about: String, run: fn() Result[Void, String]) Command do
  Command(name:, about:, start: (program, words) -> do
    match words do
      [] -> run() |> results.map_err(reason -> Failed(reason))
      ["--help"] -> Err(Asked("#{about}\\n\\nUsage: #{program} #{name}"))
      ["-h"] -> Err(Asked("#{about}\\n\\nUsage: #{program} #{name}"))
      [word | _] -> Err(Misused("nothing takes \`#{word}\`\\nTry #{program} #{name} --help"))
    end
  end)
end

## Does what the command line says. The program ends with 0 if that worked, with 1 if not, and
## with 2 if the words make no sense.
pub fn run(program: String, about: String, commands: List[Command]) do
  match start(program, about, commands, system.args()) do
    Ok() -> None
    Err(Asked(text)) -> leave(text, 0)
    Err(Misused(problem)) -> leave(problem, 2)
    Err(Failed(reason)) -> leave(reason, 1)
  end
end

## The same for words from anywhere, for example in a test.
pub fn start(program: String, about: String, commands: List[Command], words: List[String]) Result[Void, End] do
  match words do
    [] -> Err(Misused(help(program, about, commands)))
    ["help", name] -> start(program, about, commands, [name, "--help"])
    [word | _] when word == "help" or word == "--help" or word == "-h" -> Err(Asked(help(program, about, commands)))
    [name | rest] -> match lists.filter(commands, one -> one.name == name) do
      [found | _] -> do
        begin = found.start
        begin(program, rest)
      end
      [] -> Err(Misused("there is no command #{name}\\nTry #{program} --help"))
    end
  end
end

## What \`--help\` shows.
pub fn help(program: String, about: String, commands: List[Command]) String do
  width = lists.reduce(commands, 0, (most, one) -> math.max(most, strings.length(one.name)))
  rows = lists.map(commands, one -> "  #{pad(one.name, width)}  #{one.about}")
  lists.join([about, "", "Usage: #{program} <command>", ""] + rows + ["", "Try #{program} <command> --help"], "\\n")
end

fn pad(text: String, width: Int) String do
  if strings.length(text) < width do pad(text + " ", width) else text end
end

fn leave(text: String, code: Int) Option[Void] do
  io.print(text)
  system.exit(code)
end
`,

  cluster: `# Several programs on several machines that work as one, like in Erlang: actors send messages to each
# other wherever they run, and share names. Nodes find each other on their own, so one more is only one
# more that starts.
#
# \`\`\`swarm
# registry rooms: Room across nodes
#
# fn main() do
#   cluster.join(cluster.Settings(
#     find: cluster.dns("chat:7000"),
#     secret: options.unwrap(system.env("CLUSTER_SECRET")),
#   ))
#   spawn Room("lobby") as rooms("lobby") unless taken
#   cast Say("hi") on rooms("lobby")
#   time.sleep(time.infinity)
# end
# #| server Room(name: String) do
# #|   on Say(text: String), do: io.print("#{name}: #{text}")
# #| end
# \`\`\`

import actors
import json
import lists
import log
import options
import results
import tasks
import time
import topics

## How nodes find each other. A node is a program that belongs to a cluster, and all of them run the
## same program, or versions of it.
pub struct Settings do
  ## Where other nodes are, as \`host:port\`. It is asked again every 5 seconds, so nodes can come and
  ## go. The own address may be among them. See \`dns\` and \`fixed\`.
  find: fn() List[String]
  ## Only nodes with the same secret meet. At least 16 letters, as \`openssl rand -hex 32\` makes them.
  secret: String
  ## Where this node waits for others.
  port: Int = 7000
  ## What people see in logs. Without one it is the name of the machine.
  name: String = ""
  ## Turns nodes away whose messages differ from those of this one. Without this only the messages
  ## that differ cannot be sent there.
  strict: Bool = false
  ## For a program that only looks at the others, like a dashboard. It can be another program than
  ## theirs, and may come and go: they do not count it in \`nodes\`, \`watch\` and \`wait_for\`.
  observer: Bool = false
end

## One of the programs of a cluster. Its \`id\` is a new one each time that it starts, so two nodes can
## have the same name.
pub struct Node do
  name: String
  id: String
end

## Who wants to hear when nodes come and go. \`cluster.watch(self)\` asks for it.
pub protocol Watcher do
  on NodeUp(node: Node)
  on NodeDown(node: Node)
end

extern fn begin(settings: Settings) Result[Void, String]
extern fn become_hub()
extern fn hub() Option[Address]
extern fn seek(addresses: List[String])
extern fn addresses(host: String) Result[List[String], String]
extern fn all_nodes() List[Node]
extern fn home(address: Address) Option[Node]
extern fn is_heard(topic: String) Bool
extern fn numbers() String

## What a node is at, as \`swarm top\` shows it. Whatever counts goes on from the start of the program,
## so the difference between two reports is what happened in between. Times are in nanoseconds, and
## memory in bytes.
pub struct Report do
  node: Node
  ## What the program is called.
  name: String
  pid: Int
  uptime: Int
  ## How long all cores together worked for it.
  cpu: Int
  memory: Int
  ## How many threads run actors, and how many actors wait for one.
  threads: Int
  ready: Int
  ## Connections that are open, and those for which there was no room.
  connections: Int
  refused: Int
  ## How many requests of HTTP took up to so many seconds as stand in \`bounds\` at the same place. The
  ## last ones took longer than all of them.
  requests: List[Int]
  bounds: List[Float]
  ## How many requests ended with a status of 500 or more.
  errors: Int
  ## Actors by what they are.
  kinds: List[Kind]
  ## The way to each other node.
  nodes: List[Way]
  ## Why actors crashed, for the last 100 places where that happened.
  crashes: List[Crash]
end

## All crashes of the same kind of actor at the same place in the program, in a \`Report\`.
pub struct Crash do
  name: String
  ## Where in the source it was, like \`src/shop.swr:45\`. Empty if nobody knows.
  place: String
  ## What the last one said. A reason can hold what somebody sent, and only its beginning is here.
  reason: String
  count: Int
  ## When the last one was, in milliseconds since 1970.
  last: Int
end

## All actors of a node that are the same server, or tasks, in a \`Report\`.
pub struct Kind do
  name: String
  alive: Int
  started: Int
  crashed: Int
  ## Messages that are done.
  handled: Int
  ## How long they ran.
  busy: Int
  ## Messages that wait, for all of them and for the one with the most.
  waiting: Int
  longest: Int
  ## Memory of their own values, for all of them and for the one with the most.
  memory: Int
  largest: Int
end

## How it goes between a node and another one, in a \`Report\`.
pub struct Way do
  name: String
  ## There and back. 0 if nobody knows yet.
  latency: Int
  ## Bytes that went there, came from there, and still wait to go.
  sent: Int
  received: Int
  unsent: Int
end

REPORTS: Topic[Report] = topics.across_nodes("swarm.reports")

## Makes this program a node of a cluster. It does not wait for others: alone it works like any
## program, and goes on looking for them. From here on registries \`across nodes\` are the same on all
## nodes, and addresses lead to actors wherever they are.
pub fn join(settings: Settings) do
  match begin(settings) do
    Err(why) -> panic("cannot join a cluster: #{why}")
    Ok(_) -> do
      hub = spawn Hub()
      call Begin on hub
      spawn Seeker(settings.find)
      if not settings.observer do
        spawn Reporter()
      end
    end
  end
end

## Finds nodes by a name that leads to all of them, as services have it in Docker Compose, and
## headless services in Kubernetes: \`cluster.dns("chat:7000")\`.
pub fn dns(address: String) fn() List[String], do: () -> look_up(address)

fn look_up(address: String) List[String] do
  match addresses(address) do
    Ok(all) -> all
    Err(why) -> panic("cannot look up #{address}: #{why}")
  end
end

## Nodes that are always at the same addresses: \`cluster.fixed(["10.0.0.1:7000", "10.0.0.2:7000"])\`.
pub fn fixed(addresses: List[String]) fn() List[String], do: () -> addresses

## This node.
pub fn node() Node do
  match lists.first(all_nodes()) do
    Some(node) -> node
    None -> panic("this program belongs to no cluster. \`cluster.join\` makes it a node")
  end
end

## All nodes that this one is connected with, and itself as the first.
pub fn nodes() List[Node], do: all_nodes()

## The node on which an actor runs. \`None\` if nobody is there, or without a cluster.
pub fn node_of(address: Address) Option[Node], do: home(address)

## Waits until there are so many nodes, with this one, and gives up after a time in milliseconds. For
## programs that should not begin alone.
pub fn wait_for(count: Int, limit: Int) Result[Void, String], do: wait_until(count, limit, time.ticks())

fn wait_until(count: Int, limit: Int, since: Int) Result[Void, String] do
  found = lists.length(all_nodes())
  if found >= count do
    return Ok()
  end
  if time.ticks() - since >= limit do
    return Err("there are #{found} of #{count} nodes after #{limit} ms")
  end
  time.sleep(20)
  wait_until(count, limit, since)
end

## Sends \`NodeUp\` and \`NodeDown\` to a server from now on. It gets \`NodeUp\` at once for each node that
## is there already, but not for its own.
pub fn watch(watcher: Address[Watcher]) do
  hub = options.then(hub(), hub -> actors.as(hub, Hub))
  match hub do
    Some(hub) -> cast Watch(watcher) on hub
    None -> panic("this program belongs to no cluster. \`cluster.join\` makes it a node")
  end
end

## Hears once a second what each node is at, also this one, until the actor that called this ends or
## somebody sends \`Close\` to what this gives. Nodes that nobody watches like this do nothing for it.
## An \`observer\` reports nothing about itself.
##
## \`cluster.watch_reports(report -> board |> cast Arrived(report))\`
pub fn watch_reports(tell: fn(Report)) Address[topics.Watch], do: topics.watch(REPORTS, tell)

# Tells everybody who wants to know about nodes. The runtime sends \`Changed\`.
server Hub do
  state watchers: List[Address[Watcher]] = []
  state known: List[Node] = []

  on Begin Bool do
    become_hub()
    true
  end

  on Changed() do
    now = lists.drop(all_nodes(), 1)
    for who in watchers do
      for node in gone(known, now) do
        cast NodeDown(node) on who
      end
      for node in gone(now, known) do
        cast NodeUp(node) on who
      end
    end
    next with (known: now)
  end

  on Watch(who: Address[Watcher]) do
    monitor who
    for node in known do
      cast NodeUp(node) on who
    end
    next with (watchers: lists.append(watchers, who))
  end

  on Down(who, _) do
    next with (watchers: lists.filter(watchers, w -> w != who))
  end
end

fn gone(before: List[Node], now: List[Node]) List[Node], do: lists.filter(before, node -> not lists.contains(now, node))

# Looks for nodes again and again. What the program gave for that runs in a task, so nothing ends if
# it crashes.
server Seeker(find: fn() List[String]) do
  state problem: String = ""

  on Start, do: cast Look on self

  on Look() do
    found = tasks.await(tasks.async(find), 30_000)
    now = match found do
      Ok(all) -> do
        seek(all)
        ""
      end
      Err(why) -> why
    end
    if now != "" and now != problem do
      log.warn("cannot find out where other nodes are", {"reason": now})
    end
    cast Look on self after 5_000
    next with (problem: now)
  end
end

# Says what this node is at, if anybody wants to know.
server Reporter do
  on Start, do: cast Look on self

  on Look() do
    if is_heard(REPORTS.name) do
      topics.publish(REPORTS, results.unwrap(report()))
    end
    cast Look on self after 1_000
  end
end

fn report() Result[Report, String], do: json.read(numbers())
`,

  crypto: `# Hashes, passwords, tokens and secrets. What goes in and comes out are \`Bytes\`, and
# \`bytes.to_hex\` or \`bytes.to_base64\` make a text of them.
#
# \`\`\`swarm
# stored = crypto.hash_password("correct horse")
# crypto.is_password("correct horse", stored)     # => true
# \`\`\`
#
# Passwords only ever go through \`hash_password\`: a plain hash of one is found out in no time.

## The SHA-256 of some data: 32 bytes that are always the same for the same data.
pub extern fn sha256(data: Bytes) Bytes

## The SHA-512 of some data, which has 64 bytes.
pub extern fn sha512(data: Bytes) Bytes

## A code that only those can make who have the key: HMAC with SHA-256. It proves that data
## comes from one of them, as with webhooks and signed cookies.
pub extern fn hmac(key: Bytes, data: Bytes) Bytes

## Whether a code is the right one for this key and data.
pub extern fn is_hmac(key: Bytes, data: Bytes, code: Bytes) Bool

## Whether two secrets are the same. It takes as long for a wrong one, wherever the first
## difference is, so nobody can guess it bit by bit.
pub extern fn is_same(one: Bytes, other: Bytes) Bool

## What to store instead of a password. It is another text every time, and takes time and memory on
## purpose: about 20 ms and 19 MB, with Argon2id. The other actors go on meanwhile.
pub extern fn hash_password(password: String) String

## Whether a password is the one that \`hash_password\` made this text of. Those that other programs
## made with Argon2id work too.
pub extern fn is_password(password: String, hash: String) Bool

## Whether \`hash_password\` makes something stronger today than this. Then make a new hash when its
## owner logs in, as only then the password is there.
pub extern fn is_outdated(hash: String) Bool

## A key made of a password, with PBKDF2 and SHA-256: 32 bytes, the same for the same salt and
## rounds. Other systems ask for it in their protocols. To store passwords there is
## \`hash_password\`.
pub extern fn derive_key(password: String, salt: Bytes, rounds: Int) Bytes

## A text that nobody can guess, for sessions, links and API keys. It can stand in an address.
pub extern fn token() String

## A key by chance for \`seal\` and \`hmac\`, with 32 bytes.
pub fn new_key() Bytes, do: random.bytes(32)

## Two keys that belong together. What \`secret\` signs, everybody who has \`public\` can check, and
## nobody who has only that can sign.
pub struct Keys do
  secret: Bytes
  public: Bytes
end

## Two keys by chance for \`sign\` and \`is_signed\`, with 32 bytes each.
pub fn new_keys() Keys do
  secret = random.bytes(32)
  match public_key(secret) do
    Ok(public) -> Keys(secret:, public:)
    Err(why) -> panic(why)
  end
end

## The public key that belongs to a secret one, so only the secret one has to be kept.
pub extern fn public_key(secret: Bytes) Result[Bytes, String]

## Signs data with Ed25519, in 64 bytes. Unlike a code of \`hmac\`, those who check it need no secret.
pub extern fn sign(secret: Bytes, data: Bytes) Result[Bytes, String]

## Whether the one with the secret key signed exactly this data.
pub extern fn is_signed(public: Bytes, data: Bytes, signature: Bytes) Bool

## Encrypts data, so only those can read it who have the key. The key has 32 bytes.
pub extern fn seal(key: Bytes, data: Bytes) Result[Bytes, String]

## Decrypts what \`seal\` made. An \`Err\` if the key is another one, or anybody changed the data.
pub extern fn open(key: Bytes, sealed: Bytes) Result[Bytes, String]
`,

  files: `# Files and folders. \`files.read\` and \`files.write\` take a path and are all it takes for a whole
# file. An open file is for going through it step by step, and for writing. It is an actor, so
# many can use it, one message after the other, and it is closed when whoever opened it ends:
#
# \`\`\`swarm
# log = files.open("app.log", Adding)?
# call WriteLine("ready") on log?
# \`\`\`

## Everything in a file. An \`Err\` says why it cannot be read.
pub extern fn read(path: String) Result[String, String]

## Everything in a file, also if it is no text. An \`Err\` says why it cannot be read.
pub extern fn read_bytes(path: String) Result[Bytes, String]

## The lines of a file, without what ends them. An \`Err\` says why it cannot be read.
pub extern fn lines(path: String) Result[List[String], String]

## Makes a file with this text, or puts it in the place of what was there. An \`Err\` says why it
## cannot be written.
pub extern fn write(path: String, text: String) Result[Void, String]

## The same with bytes.
pub extern fn write_bytes(path: String, data: Bytes) Result[Void, String]

## Adds a text at the end of a file, and makes the file if there is none.
pub extern fn append(path: String, text: String) Result[Void, String]

## Whether there is a file or a folder.
pub extern fn exists(path: String) Bool

## Deletes a file, or a folder with nothing in it.
pub extern fn delete(path: String) Result[Void, String]

## The names of what is in a folder, sorted.
pub extern fn list(folder: String) Result[List[String], String]

## Makes a folder, and those around it. It is fine if it is there already.
pub extern fn make_folder(path: String) Result[Void, String]

## What an actor with a file is there for.
pub type Access =
  ## Only reads, from the start. The file has to be there.
  | Reading
  ## Starts with an empty file, also if there was something in it.
  | Writing
  ## Keeps what is there and writes at the end, wherever it reads.
  | Adding
  ## Keeps what is there, and reads and writes at one position.
  | Changing

# Nobody else can make one, so every OpenFile has a file.
struct Handle do
  number: Int
end

extern fn attach(path: String, access: Int) Result[Int, String]
extern fn own(file: Int)
extern fn opener() Address
extern fn next_line(file: Int) Result[Option[String], String]
extern fn next_bytes(file: Int, most: Int) Result[Option[Bytes], String]
extern fn put(file: Int, data: Bytes) Result[Void, String]
extern fn put_line(file: Int, line: String) Result[Void, String]
extern fn move(file: Int, position: Int) Result[Void, String]
extern fn size(file: Int) Result[Int, String]

## An open file. It does one thing after the other, so lines of several actors never mix. It ends,
## and closes the file, along with the actor that started it.
pub server OpenFile(handle: Handle, owner: Address) do
  state file: Int = begin(handle.number, owner)

  ## The next line, without what ends it. \`None\` is the end of the file.
  on ReadLine() Result[Option[String], String], do: next_line(file)

  ## The next bytes, at most so many. \`None\` is the end of the file.
  on Read(most: Int) Result[Option[Bytes], String], do: next_bytes(file, most)

  ## Writes bytes. When the reply comes, the system has them.
  on Write(data: Bytes) Result[Void, String], do: put(file, data)

  ## Writes a text and ends the line.
  on WriteLine(line: String) Result[Void, String], do: put_line(file, line)

  ## Goes on at another position, in bytes from the start.
  on Seek(position: Int) Result[Void, String], do: move(file, position)

  ## How many bytes the file has.
  on Size() Result[Int, String], do: size(file)

  ## Closes the file, after everything that was sent before.
  on Close() do
    stop
  end

  on Down(_, _) do
    stop
  end
end

## Opens a file as an actor of its own. An \`Err\` says why it cannot be opened.
pub fn open(path: String, access: Access) Result[Address[OpenFile], String] do
  number = attach(path, code(access))?
  Ok(spawn OpenFile(Handle(number:), opener()))
end

fn code(access: Access) Int
fn code(Reading), do: 0
fn code(Writing), do: 1
fn code(Adding), do: 2
fn code(Changing), do: 3

fn begin(number: Int, owner: Address) Int do
  own(number)
  monitor owner
  number
end
`,

  html: `# Pages for a browser. What stands in \`html"..."\` is of the type \`Html\`, and every value in it is only
# text there, whatever somebody typed:
#
# \`\`\`swarm
# name = "<script>alert(1)</script>"
# html"<p>Hello #{name}</p>".value      # => "<p>Hello &lt;script&gt;alert(1)&lt;/script&gt;</p>"
# \`\`\`
#
# Another \`Html\` goes in as it is, and so does a list of them:
#
# \`\`\`swarm
# rows = ["tea", "cake"] |> lists.map(name -> html"<li>#{name}</li>")
# html"<ul>#{rows}</ul>".value          # => "<ul><li>tea</li><li>cake</li></ul>"
# \`\`\`
#
# In the quotes of an attribute, a Bool or an Option says whether there is one: \`checked="#{is_done}"\`. Where a
# text could become something else, like in a \`<script>\`, a value does not compile.

import json
import strings

## A piece of a page. \`html.Html(text)\` makes one of any text, as it is. Whoever writes that says that
## nothing in it comes from somebody else, for example for a file of the program:
## \`html.Html(assets.text("templates/page.html"))\`.
pub newtype Html = String

## A value for the scripts of a page, as JSON in an element with this \`id\`. A script reads it with
## \`JSON.parse(document.getElementById("cart").textContent)\`.
##
## \`\`\`swarm
## html.data("cart", ["</script>"]).value  # => "<script type=\\"application/json\\" id=\\"cart\\">[\\"\\\\u003c/script>\\"]</script>"
## \`\`\`
pub fn data[A](id: String, value: A) Html do
  # In JSON a \`<\` only stands in texts. Without one, nothing can end the element.
  text = Html(json.write(value) |> strings.replace("<", "\\\\u003c"))
  Html("<script type=\\"application/json\\" id=\\"#{html"#{id}".value}\\">#{text.value}</script>")
end
`,

  http: `# Web pages: a server that answers requests, and requests to other servers.
# \`http.serve(8080, route)\` is all that a small server needs.

## What somebody asks for. \`path\` has the parts of the address, so \`/users/7\` is
## \`["users", "7"]\` and \`/\` is \`[]\`. Somebody who only wants the headers, with \`HEAD\`, is asked for as a
## \`GET\`, and the body of the answer stays here. The names of the headers are in small letters. If a
## name is in the query twice, the last one counts. \`http.body\` gives the body as it was sent,
## and \`http.body_text\` as a text. \`target\` is the address as it was sent.
pub struct Request do
  method: String
  path: List[String]
  query: Map[String, String]
  headers: Map[String, String]
  body: Body = Here(b"")
  peer: String
  target: String = ""
  number: Int = 0
end

## The body of a request. One with more than 1 MB is still on its way when the route begins, so the
## route decides what happens to it: \`http.body\` waits for all of it, \`http.save_body\` writes it to a
## file, and \`http.fold_body\` does anything else with it, piece by piece. In a test it is
## \`http.Here(b"...")\`.
pub type Body =
  ## All of it.
  | Here(data: Bytes)
  ## It can be read once, and before the request has its answer.
  | Coming(from: Upload)

## Where the body of one request comes from.
pub struct Upload do
  connection: Address[Uploading]
  number: Int
end

protocol Uploading do
  on Pull(request: Int) Result[Option[Bytes], String]
end

## The answer. \`url\` is where a page was found in the end, and only an answer from elsewhere has it.
## \`socket\` is what \`http.websocket\` sets, and \`make\` and \`size\` are what \`http.stream\` and \`http.events\` set.
pub struct Response do
  status: Int = 200
  headers: List[(String, String)] = []
  body: Bytes = b""
  url: String = ""
  socket: Option[fn(Address[WebSocket]) Address[Receiver]] = None
  make: Option[fn(Address[Stream]) Void] = None
  size: Option[Int] = None
end

## A program has a server for each WebSocket, and it accepts what comes in. Every text
## arrives as a whole.
pub protocol Receiver do
  on Received(text: String)
end

## A request to another server. \`http.get\` is enough to look at a page, and this is for
## everything else. \`timeout\` is in milliseconds, for all of it together. With \`follow\` an
## answer that leads to another address is followed there, up to 10 times. \`make\` and \`size\` are what
## \`http.with_pieces\` sets.
pub struct Outgoing do
  method: String = "GET"
  url: String
  headers: List[(String, String)] = []
  body: Bytes = b""
  timeout: Int = 30_000
  follow: Bool = true
  make: Option[fn(Address[Stream]) Result[Void, String]] = None
  size: Option[Int] = None
end

extern fn exchange(request: Outgoing) Result[Response, String]
extern fn dial(request: Outgoing) Result[Int, String]

## Fetches a page. An \`Err\` says why there was no answer. A status like 404 is an answer.
pub fn get(url: String) Result[Response, String], do: send(Outgoing(url:))

## Sends any request: \`http.send(http.Outgoing(method: "DELETE", url:))\`.
pub fn send(request: Outgoing) Result[Response, String] do
  match request.make do
    Some(make) -> do
      _, response = send_pieces(request, make, true)?
      Ok(response)
    end
    None -> exchange(request)
  end
end

## Sends a value as JSON with a \`POST\`.
pub fn post_json[A](url: String, value: A) Result[Response, String] do
  headers = [("content-type", "application/json")]
  send(Outgoing(method: "POST", url:, headers:, body: strings.bytes(as_json(value))))
end

## Sends a request and goes through the answer piece by piece, as it comes, so it can be larger
## than the memory, or never end. \`f\` gets what it made of the pieces before and the next one. With
## an \`Err\` it ends at once. Any status but one from 200 to 299 is no answer to go through: then the
## response has its body, and \`f\` gets nothing. \`timeout\` counts for each piece.
##
## \`\`\`swarm
## #| import bytes
## #| import http
## fn size_of(url: String) Result[Int, String] do
##   response, size = http.fold_answer(http.Outgoing(url:), 0, (size, piece) -> Ok(size + bytes.length(piece)))?
##   if response.status == 200 do Ok(size) else Err("status #{response.status}") end
## end
## \`\`\`
pub fn fold_answer[A](request: Outgoing, first: A, f: fn(A, Bytes) Result[A, String]) Result[(Response, A), String] do
  number, response = match request.make do
    Some(make) -> send_pieces(request, make, false)?
    None -> open_answer(request)?
  end
  made = fold_rest(number, first, f)
  close_answer(number)
  Ok((response, made?))
end

fn fold_rest[A](number: Int, so_far: A, f: fn(A, Bytes) Result[A, String]) Result[A, String] do
  match next_of_answer(number)? do
    Some(piece) -> fold_rest(number, f(so_far, piece)?, f)
    None -> Ok(so_far)
  end
end

## Writes a page of any size into a file, and gives its size. What was in there before is gone. If
## something goes wrong, the file is deleted.
pub fn download(url: String, path: String) Result[Int, String] do
  file = files.open(path, Writing)?
  found = fold_answer(Outgoing(url:), 0, (size, piece) -> do
    call Write(piece) on file?
    Ok(size + length_of(piece))
  end)
  cast Close on file
  size = match found do
    Ok((response, size)) -> if response.status >= 200 and response.status < 300 do
      Ok(size)
    else
      Err("cannot fetch #{url}: the server answers #{response.status} #{phrase(response.status)}")
    end
    Err(why) -> Err(why)
  end
  if results.is_err(size) do
    _ = files.delete(path)
  end
  size
end

## The same request with a body that is made piece by piece, so it can be larger than the memory.
## \`make\` looks like that of \`http.stream\`: it runs in an actor of its own, and waits whenever the
## other side does not read as fast. With an \`Err\` or a crash the request breaks off, so nobody takes
## half of a body for all of it, and that is the \`Err\` of \`http.send\`.
##
## \`\`\`swarm
## #| import http
## #| import strings
## fn count(out: Address[Stream], n: Int) Result[Void, String] do
##   if n <= 1_000_000 do
##     cast Send(strings.bytes("#{n}\\n")) on out
##     count(out, n + 1)
##   else
##     Ok()
##   end
## end
##
## fn send_numbers(url: String) Result[Response, String] do
##   http.Outgoing(method: "PUT", url:) |> http.with_pieces(out -> count(out, 1)) |> http.send()
## end
## \`\`\`
##
## \`timeout\` counts for each piece, and then for the answer. If the server refuses the body, or
## answers before it has all of it, \`make\` is stopped, and its \`defer\` still runs. If the server
## sends the request on to another address that wants the body too, \`make\` runs once more.
pub fn with_pieces(request: Outgoing, make: fn(Address[Stream]) Result[Void, String]) Outgoing do
  request with (body: b"", make: Some(make), size: None)
end

## The same for a body whose size is known, in bytes. Some servers want to know it. If \`make\` sends
## more or less than that, the request breaks off.
pub fn with_pieces(request: Outgoing, size: Int, make: fn(Address[Stream]) Result[Void, String]) Outgoing do
  request with (body: b"", make: Some(make), size: Some(size))
end

## Sends a file of any size as the body of a request:
## \`http.Outgoing(method: "PUT", url:) |> http.upload("film.mp4")\`. \`timeout\` is as with
## \`http.with_pieces\`.
pub fn upload(request: Outgoing, path: String) Result[Response, String] do
  file = files.open(path, Reading)?
  defer cast Close on file
  size = call Size on file?
  # So nobody takes nothing for all of it.
  if size == 0 and call Read(1) on file within time.infinity? != None do
    Err("#{path} does not say how large it is, so only \`http.with_pieces\` can send it")
  else
    request
      |> with_pieces(size, out -> do
        # The body can be wanted twice.
        call Seek(0) on file?
        copy(file, path, out, size)
      end)
      |> send()
  end
end

COPIED = 65_536

fn copy(file: Address[OpenFile], path: String, out: Address[Stream], left: Int) Result[Void, String] do
  if left == 0 do
    # A file that grows meanwhile ends where it did at first.
    Ok()
  else
    match call Read(math.min(left, COPIED)) on file within time.infinity? do
      Some(piece) -> do
        cast Send(piece) on out
        copy(file, path, out, left - length_of(piece))
      end
      None -> Err("#{path} got shorter on its way")
    end
  end
end

# The number of the answer and what is there of it, as with \`open_answer\`.
fn send_pieces(request: Outgoing, make: fn(Address[Stream]) Result[Void, String], is_whole: Bool) Result[(Int, Response), String] do
  size = options.unwrap_or(request.size, -1)
  if request.size != None and size < 0 do
    Err("a body cannot have #{size} bytes")
  else
    number = begin_request(request, size)?
    send_body(number, make, is_whole)
  end
end

fn send_body(number: Int, make: fn(Address[Stream]) Result[Void, String], is_whole: Bool) Result[(Int, Response), String] do
  why = match make_body(number, make) do
    Ok(_) -> ""
    Err("") -> "the body was not made"
    Err(why) -> why
  end
  match end_request(number, why, is_whole)? do
    Some(answer) -> Ok(answer)
    # It has to go somewhere else.
    None -> send_body(number, make, is_whole)
  end
end

fn make_body(number: Int, make: fn(Address[Stream]) Result[Void, String]) Result[Void, String] do
  out = spawn RequestStream(number, opener())
  work = tasks.async(() -> if makes_body(number) do make(out) else Ok() end)
  made = tasks.await(work, time.infinity)
  # What was sent before is on its way when this is done, and nothing comes after it.
  call End on out within time.infinity
  cast Finish on out
  match made do
    Ok(made) -> made
    Err(why) -> Err("the body was not made: #{why}")
  end
end

server RequestStream(number: Int, owner: Address) do
  state is_open: Bool = true

  on Start() do
    monitor owner
    self |> actors.cast(Look(), 500)
  end

  on Send(data: Bytes) do
    if is_open do
      send_piece(number, data)
    end
  end

  on Close() do
    if is_open do
      end_body(number)
    end
  end

  on End() do
    next with (is_open: false)
  end

  # The server can hang up or answer while nothing is sent.
  on Look() do
    if is_open do
      send_piece(number, b"")
      self |> actors.cast(Look(), 500)
    end
  end

  on Finish(), do: stop
  on Down(_, _), do: stop
end

## A response with text in it.
pub fn text(body: String) Response, do: Response(body: strings.bytes(body))

## The whole body of a request. An \`Err\` says why it did not come, or that it has more than 10 MB.
pub fn body(request: Request) Result[Bytes, String], do: body(request, 10_000_000)

## The same with another limit, in bytes. All of it is in the memory at once.
pub fn body(request: Request, most: Int) Result[Bytes, String] do
  match request.body do
    Here(data) -> if length_of(data) > most do Err(too_long(most)) else Ok(data) end
    Coming(_) -> do
      _, pieces = fold_body(request, (0, []), (all, piece) -> collect(all, piece, most))?
      Ok(joined(lists.reverse(pieces)))
    end
  end
end

fn collect(all: (Int, List[Bytes]), piece: Bytes, most: Int) Result[(Int, List[Bytes]), String] do
  size, pieces = all
  now = size + length_of(piece)
  if now > most do Err(too_long(most)) else Ok((now, [piece] + pieces)) end
end

fn too_long(most: Int) String, do: "the body has more than #{most} bytes"

## The body of a request as a text, with at most 10 MB. An \`Err\` says where it is none in UTF-8.
pub fn body_text(request: Request) Result[String, String], do: strings.from_bytes(body(request)?)

## Goes through a body piece by piece, so it can be larger than the memory. \`f\` gets what it made
## of the pieces before and the next one. With an \`Err\` it ends at once. The pieces are as they
## come, so a line can be in two of them. There is no limit for the size of all of them. Waiting
## for them does not count for \`actors.limit_time\`, but if nothing comes for a minute, it is over.
##
## \`\`\`swarm
## #| import bytes
## #| import http
## fn size_of(request: Request) Result[Int, String] do
##   http.fold_body(request, 0, (size, piece) -> Ok(size + bytes.length(piece)))
## end
## \`\`\`
pub fn fold_body[A](request: Request, first: A, f: fn(A, Bytes) Result[A, String]) Result[A, String] do
  match request.body do
    Here(data) -> f(first, data)
    Coming(from) -> fold_pieces(from, first, f)
  end
end

fn fold_pieces[A](from: Upload, so_far: A, f: fn(A, Bytes) Result[A, String]) Result[A, String] do
  match pull(from)? do
    Some(piece) -> fold_pieces(from, f(so_far, piece)?, f)
    None -> Ok(so_far)
  end
end

fn pull(from: Upload) Result[Option[Bytes], String] do
  if not actors.alive(from.connection) do
    Err("this request has its answer, so nobody reads its body any more")
  else
    held = hold_limit()
    piece = call Pull(from.number) on from.connection within time.infinity
    go_on_with_limit(held)
    piece
  end
end

## Writes the body of a request into a file, and gives its size. What was in there before is gone.
## If something goes wrong, or there are more than \`most\` bytes, the file is deleted.
pub fn save_body(request: Request, path: String, most: Int) Result[Int, String] do
  file = files.open(path, Writing)?
  size = fold_body(request, 0, (size, piece) -> do
    now = size + length_of(piece)
    if now > most do
      Err(too_long(most))
    else
      call Write(piece) on file?
      Ok(now)
    end
  end)
  cast Close on file
  if results.is_err(size) do
    _ = files.delete(path)
  end
  size
end

## A response with any bytes, like a picture. \`kind\` says what they are: \`image/png\`.
pub fn bytes(body: Bytes, kind: String) Response, do: Response(headers: [("content-type", kind)], body:)

## A file from a folder in \`assets\`, or a 404 if there is none. \`path\` is what stands behind the address
## of the folder, and a folder in there stands for its \`index.html\`. Its ending says what kind of file it
## is. Nothing outside of \`files\` can be reached. Whoever has the file already only hears that it is still
## the same.
##
## \`\`\`swarm
## PUBLIC = assets.folder("public")
##
## fn route(request: Request) Response
## fn route(Request(method: "GET", path: ["static" | rest], ..) as request), do: http.asset(request, PUBLIC, rest)
## fn route(_), do: http.status(404)
## #| fn main(), do: io.print(http.asset(REQUEST, PUBLIC, ["app.css"]).status, http.asset(REQUEST, PUBLIC, ["x"]).status)
## #| REQUEST = http.Request(method: "GET", path: [], query: {}, headers: {}, peer: "")
## \`\`\`
##
## \`\`\`output
## 200 404
## \`\`\`
pub fn asset(request: Request, files: Map[String, Bytes], path: List[String]) Response do
  name = lists.join(path, "/")
  index = lists.join(path + ["index.html"], "/")
  match (maps.get(files, name), maps.get(files, index)) do
    (Some(data), _) -> asset_of(request, data, kind_of(name))
    (None, Some(data)) -> asset_of(request, data, kind_of(index))
    _ -> status(404)
  end
end

fn asset_of(request: Request, data: Bytes, kind: String) Response do
  size = length_of(data)
  match wanted(request, tag_of(data), size) do
    Part(from, to) -> bytes(cut_out(data, from, to), kind)
    _ -> bytes(data, kind)
  end
    |> with_part(request, tag_of(data), size)
end

## A file from the disk, of any size, or a 404 if there is none. Its ending says what kind of file it is.
## It goes out in pieces, so it does not have to fit into the memory, and the other side can ask for a part
## of it: players jump to any place in a film that way, and downloads go on where they broke off. Whoever
## has the file already only hears that it is still the same.
##
## The path is used as it is, so what comes from outside has to be checked first. Parts of \`request.path\`
## never lead out of a folder:
##
## \`\`\`swarm
## #| import http
## fn route(request: Request) Response
## fn route(Request(method: "GET", path: ["films", name], ..) as request), do: http.file(request, "films/#{name}")
## fn route(_), do: http.status(404)
## \`\`\`
##
## If the file changes on its way, the connection breaks, so nobody takes a mixture for one of them.
pub fn file(request: Request, path: String) Response do
  match look_at(path) do
    Ok(Some((size, tag))) -> do
      kind = kind_of(path)
      match wanted(request, tag, size) do
        Part(from, to) -> stream(kind, to - from, out -> send_part(out, path, tag, from, to - from))
        Whole -> match small(path, size) do
          Some(data) -> bytes(data, kind)
          None -> stream(kind, size, out -> send_part(out, path, tag, 0, size))
        end
        _ -> bytes(b"", kind)
      end
        |> with_part(request, tag, size)
    end
    Ok(None) -> status(404)
    Err(why) -> panic(why)
  end
end

# Most files are no work for actors of their own.
fn small(path: String, size: Int) Option[Bytes] do
  match if size <= COPIED do files.read_bytes(path) else Err("") end do
    Ok(data) when length_of(data) == size -> Some(data)
    _ -> None
  end
end

fn send_part(out: Address[Stream], path: String, tag: String, from: Int, size: Int) Void do
  opened = open_same(path, tag) |> results.unwrap
  results.unwrap(call Seek(from) on opened)
  results.unwrap(copy(opened, path, out, size))
end

fn open_same(path: String, tag: String) Result[Address[OpenFile], String] do
  opened = files.open(path, Reading)?
  match look_at(path)? do
    Some((_, now)) when now == tag -> Ok(opened)
    _ -> Err("#{path} changed on its way")
  end
end

## The same response with an \`ETag\`, which stands for exactly this body. Whoever has it already says so the
## next time, and then the answer is only a 304, which means that nothing changed. The page is still made,
## but it does not go over the line:
## \`http.json(users) |> http.with_etag(request)\`. If the response has the header \`etag\` already, it is that one.
pub fn with_etag(response: Response, request: Request) Response do
  if response.status != 200 or options.is_some(response.make) or options.is_some(response.socket) do
    return response
  end
  tag = match lists.find(response.headers, (name, _) -> strings.lower(name) == "etag") do
    Some((_, tag)) -> tag
    None -> tag_of(response.body)
  end
  if is_known(request, tag) do
    unchanged(response, tag)
  else
    response with (headers: with_header(response.headers, "etag", tag))
  end
end

# What is wanted of something with a tag and a size. The end of a part does not belong to it.
type Wanted =
  | Whole
  | Part(from: Int, to: Int)
  | Nothing
  | Outside

fn wanted(request: Request, tag: String, size: Int) Wanted do
  if is_known(request, tag) do
    return Nothing
  end
  match (maps.get(request.headers, "range"), maps.get(request.headers, "if-range")) do
    # It has a part of something else.
    (Some(_), Some(other)) when other != tag -> Whole
    (Some("bytes=" + range), _) when request.method == "GET" -> part_in(strings.split(range, "-"), size)
    _ -> Whole
  end
end

# What makes no sense, or names several parts, counts as if nobody had said it.
fn part_in(range: List[String], size: Int) Wanted
fn part_in(["", last], size) do
  match strings.parse_int(last) do
    Some(0) -> Outside
    Some(n) -> if size == 0 do Outside else Part(math.max(size - n, 0), size) end
    None -> Whole
  end
end

fn part_in([first, last], size) do
  match (strings.parse_int(first), if last == "" do Some(size) else strings.parse_int(last) end) do
    (Some(from), Some(to)) when last != "" and from > to -> Whole
    (Some(from), Some(_)) when from >= size -> Outside
    (Some(from), Some(to)) -> Part(from, if last == "" do size else math.min(to, size - 1) + 1 end)
    _ -> Whole
  end
end

fn part_in(_, _), do: Whole

fn with_part(response: Response, request: Request, tag: String, size: Int) Response do
  headers = response.headers + [("etag", tag), ("accept-ranges", "bytes")]
  match wanted(request, tag, size) do
    Whole -> response with (headers:)
    Part(from, to) -> response with (status: 206, headers: lists.append(headers, ("content-range", "bytes #{from}-#{to - 1}/#{size}")))
    Nothing -> unchanged(response with (headers:), tag)
    Outside -> status(416) with (headers: [("content-range", "bytes */#{size}")])
  end
end

# Whether the other side has this already.
fn is_known(request: Request, tag: String) Bool do
  match maps.get(request.headers, "if-none-match") do
    Some("*") -> true
    Some(known) -> strings.split(known, ",") |> lists.map(one -> strip(strings.trim(one))) |> lists.contains(strip(tag))
    None -> false
  end
end

# A \`W/\` says that it is the same page in other bytes, like one that is packed.
fn strip(tag: String) String
fn strip("W/" + tag), do: tag
fn strip(tag), do: tag

fn unchanged(response: Response, tag: String) Response do
  about_body = ["content-type", "content-language", "content-disposition"]
  headers = lists.filter(response.headers, (name, _) -> not lists.contains(about_body, strings.lower(name)))
  # The answer with a body says so too, if it can be packed.
  Response(status: 304, headers: with_header(headers, "etag", tag) |> lists.append(("vary", "accept-encoding")))
end

fn with_header(headers: List[(String, String)], name: String, value: String) List[(String, String)] do
  lists.filter(headers, (other, _) -> strings.lower(other) != name) |> lists.append((name, value))
end

## What kind of file a name stands for, by its ending: \`text/css; charset=utf-8\` for \`style.css\`.
pub fn kind_of(name: String) String do
  ending = strings.split(name, ".") |> lists.last |> options.unwrap_or("") |> strings.lower
  match ending do
    "avif" -> "image/avif"
    "css" -> "text/css; charset=utf-8"
    "csv" -> "text/csv; charset=utf-8"
    "gif" -> "image/gif"
    "htm" -> "text/html; charset=utf-8"
    "html" -> "text/html; charset=utf-8"
    "ico" -> "image/x-icon"
    "jpeg" -> "image/jpeg"
    "jpg" -> "image/jpeg"
    "js" -> "text/javascript; charset=utf-8"
    "json" -> "application/json"
    "map" -> "application/json"
    "md" -> "text/markdown; charset=utf-8"
    "mjs" -> "text/javascript; charset=utf-8"
    "mp3" -> "audio/mpeg"
    "mp4" -> "video/mp4"
    "pdf" -> "application/pdf"
    "png" -> "image/png"
    "svg" -> "image/svg+xml"
    "ttf" -> "font/ttf"
    "txt" -> "text/plain; charset=utf-8"
    "wasm" -> "application/wasm"
    "webm" -> "video/webm"
    "webmanifest" -> "application/manifest+json"
    "webp" -> "image/webp"
    "woff" -> "font/woff"
    "woff2" -> "font/woff2"
    "xml" -> "application/xml"
    "zip" -> "application/zip"
    _ -> "application/octet-stream"
  end
end

## A response with a page for a browser: \`http.html(html"<h1>Hello #{name}</h1>")\`.
pub fn html(page: Html) Response do
  Response(headers: [("content-type", "text/html; charset=utf-8")], body: strings.bytes(page.value))
end

## A response with any value, written as JSON.
pub fn json[A](value: A) Response do
  Response(headers: [("content-type", "application/json")], body: strings.bytes(as_json(value)))
end

## A response with only a status and what it means, like \`Not Found\`.
pub fn status(code: Int) Response, do: Response(status: code, body: strings.bytes(phrase(code)))

## Sends the browser to another address.
pub fn redirect(to: String) Response, do: Response(status: 303, headers: [("location", to)])

## What a browser keeps, and sends along with every request. Without a \`lifetime\`, in milliseconds,
## it is gone when the browser closes. It is only sent over TLS, or to the same computer, and no
## script can read it, unless this says otherwise. Other sites cannot send it with a form.
pub struct Cookie do
  name: String
  value: String
  lifetime: Option[Int] = None
  path: String = "/"
  is_secure: Bool = true
  is_readable: Bool = false
end

## Text from an address as it was before \`http.encode\`.
pub extern fn decode(text: String) String

## Text as it can stand in any part of an address: \`"/search?q=" + http.encode(words)\`.
pub extern fn encode(text: String) String

## The cookies that came with a request.
pub fn cookies(request: Request) Map[String, String] do
  sent = options.unwrap_or(maps.get(request.headers, "cookie"), "")
  strings.split(sent, ";") |> lists.reduce({}, (found, one) -> match strings.split(strings.trim(one), "=") do
    [name | [first | more]] -> maps.put(found, name, decode(lists.join([first] + more, "=")))
    _ -> found
  end)
end

## The same response with a cookie to keep: \`http.redirect("/") |> http.with_cookie(cookie)\`.
pub fn with_cookie(response: Response, cookie: Cookie) Response do
  age = match cookie.lifetime do
    Some(ms) -> "; Max-Age=#{ms / 1000}"
    None -> ""
  end
  secure = if cookie.is_secure do "; Secure" else "" end
  hidden = if cookie.is_readable do "" else "; HttpOnly" end
  line = "#{encode(cookie.name)}=#{encode(cookie.value)}; Path=#{cookie.path}#{age}#{secure}#{hidden}; SameSite=Lax"
  response with (headers: lists.append(response.headers, ("set-cookie", line)))
end

## The same response, and the browser forgets a cookie.
pub fn without_cookie(response: Response, name: String) Response do
  with_cookie(response, Cookie(name:, value: "", lifetime: Some(0)))
end

## A response whose body is made piece by piece, so it can be larger than the memory, and its
## first part is there before the last one is known. \`make\` runs in an actor of its own, without
## a limit of time, and the body ends when it is done. What it opens, like a file, is closed then.
## If the other side goes away, it is stopped, and what it said with \`defer\` still runs. If it
## crashes, the connection breaks, so nobody takes half of a body for all of it.
##
## \`\`\`swarm
## #| import http
## #| import strings
## fn count(out: Address[Stream], n: Int) Void do
##   if n <= 1_000_000 do
##     cast Send(strings.bytes("#{n}\\n")) on out
##     count(out, n + 1)
##   end
## end
##
## fn numbers() Response, do: http.stream("text/plain", out -> count(out, 1))
## \`\`\`
pub fn stream(kind: String, make: fn(Address[Stream]) Void) Response do
  Response(headers: [("content-type", kind)], make: Some(make))
end

## The same for a body whose size is known, in bytes, so the other side can tell how much is still to come.
## If \`make\` sends more or less than that, the connection breaks.
pub fn stream(kind: String, size: Int, make: fn(Address[Stream]) Void) Response do
  Response(headers: [("content-type", kind)], make: Some(make), size: Some(size))
end

## Sends events to a browser, whenever something happens (server-sent events). There they come
## from \`new EventSource("/news")\`, which connects again if the connection breaks. Every event is
## made with \`http.event\`. If others send them, \`make\` tells them where to, and waits:
##
## \`\`\`swarm
## #| import http
## #| import time
## #| server News do
## #|   on Subscribe(_: Address[Stream]), do: None
## #| end
## fn news(from: Address[News]) Response do
##   http.events(out -> do
##     cast Subscribe(out) on from
##     time.sleep(time.infinity)
##   end)
## end
## \`\`\`
##
## Whoever has a list of them can \`monitor\` them, and hears when a browser goes away.
pub fn events(make: fn(Address[Stream]) Void) Response do
  headers = [("content-type", "text/event-stream"), ("cache-control", "no-cache"), ("x-accel-buffering", "no")]
  Response(headers:, make: Some(make))
end

## An event with a text, for a \`Stream\` of \`http.events\`: \`cast Send(http.event("hello")) on out\`.
pub fn event(data: String) Bytes, do: event(data, "", "")

## The same with a name, for \`addEventListener(name, ...)\` in the browser.
pub fn event(data: String, name: String) Bytes, do: event(data, name, "")

## The same with an \`id\`. A browser that connects again sends the last one it got in the header
## \`last-event-id\`. Without a name, that is \`""\`.
pub fn event(data: String, name: String, id: String) Bytes do
  lines = strings.split(one_way(data), "\\n") |> lists.map(line -> "data: #{line}\\n")
  strings.bytes(field("event", name) + field("id", id) + lists.join(lines, "") + "\\n")
end

fn one_way(text: String) String, do: text |> strings.replace("\\r\\n", "\\n") |> strings.replace("\\r", "\\n")

# It ends with its line, so nobody can put another field behind it.
fn field(name: String, value: String) String
fn field(_, ""), do: ""
fn field(name, value) do
  match strings.split(one_way(value), "\\n") do
    [first | _] -> "#{name}: #{first}\\n"
    _ -> ""
  end
end

## The same response, and it goes out as it is. Usually texts, JSON and the like are packed with gzip from
## 1 KB on, if the other side says that it can read that. Whoever sees how long such answers are, and can
## have the server repeat a text of theirs in them, finds out letter by letter what else stands there. So
## this is for answers that have both in them, a secret and something that others choose:
## \`http.json(found) |> http.uncompressed\`. It says \`cache-control: no-transform\`, which proxies respect too.
pub fn uncompressed(response: Response) Response do
  response with (headers: lists.append(response.headers, ("cache-control", "no-transform")))
end

## Which pages of other sites may use a route, see \`http.cors\`. An origin is the start of an address, like
## \`https://app.example.com\`, and \`*\` means all of them. Without \`headers\` a page can only send those that
## every form could, and \`content-type\`. Of an answer it reads the usual headers, and those in \`readable\`.
## Cookies only come along \`with_cookies\`. A browser remembers for \`lifetime\` milliseconds what it may do.
pub struct Cors do
  origins: List[String]
  methods: List[String] = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]
  headers: List[String] = []
  readable: List[String] = []
  with_cookies: Bool = false
  lifetime: Int = 600_000
end

## The same route, which pages of other sites can use too. A browser asks first whether it may, with
## \`OPTIONS\`, and hears the answer from here:
##
## \`\`\`swarm
## #| import http
## #| fn route(_: Request) Response, do: http.status(404)
## fn main(), do: http.serve(8080, route |> http.cors(http.Cors(origins: ["https://app.example.com"])))
## \`\`\`
##
## This is only about what browsers let a page do. Everybody else can send any request, as always.
pub fn cors(route: fn(Request) Response, rules: Cors) fn(Request) Response do
  if rules.with_cookies and lists.contains(rules.origins, "*") do
    panic("with cookies, \`http.Cors\` has to name its origins: a \`*\` would let every page act as whoever looks at it")
  end
  request -> match (maps.get(request.headers, "origin"), maps.get(request.headers, "access-control-request-method")) do
    (None, _) -> with_vary(route(request))
    (Some(origin), Some(_)) when request.method == "OPTIONS" -> with_origin(status(204), origin, rules) |> with_rules(origin, rules)
    (Some(origin), _) -> with_origin(route(request), origin, rules)
  end
end

fn is_welcome(origin: String, rules: Cors) Bool do
  lists.contains(rules.origins, origin) or lists.contains(rules.origins, "*")
end

fn with_origin(response: Response, origin: String, rules: Cors) Response do
  if is_welcome(origin, rules) do
    cookies = if rules.with_cookies do [("access-control-allow-credentials", "true")] else [] end
    readable = if rules.readable == [] do [] else [("access-control-expose-headers", lists.join(rules.readable, ", "))] end
    with_vary(response with (headers: response.headers + [("access-control-allow-origin", origin)] + cookies + readable))
  else
    with_vary(response)
  end
end

fn with_rules(response: Response, origin: String, rules: Cors) Response do
  if is_welcome(origin, rules) do
    more = [
      ("access-control-allow-methods", lists.join(rules.methods, ", ")),
      ("access-control-allow-headers", lists.join(["content-type"] + rules.headers, ", ")),
      ("access-control-max-age", "#{rules.lifetime / 1000}"),
    ]
    response with (headers: response.headers + more)
  else
    response
  end
end

# A cache must not give the answer for one origin to another.
fn with_vary(response: Response) Response, do: response with (headers: lists.append(response.headers, ("vary", "origin")))

## The same route, and only our own pages can change something. A browser sends the cookies of a user along,
## whatever page made it ask, so another site could act in their name (CSRF). What such a page sends is
## answered with a 403. \`GET\` and \`OPTIONS\` always go through, so they must not change anything, but a
## WebSocket does not. Nothing has to stand in forms for this, as browsers say themselves where a request
## comes from. Programs that are no browsers do not, and go through.
##
## \`\`\`swarm
## #| import http
## #| fn route(_: Request) Response, do: http.status(404)
## fn main(), do: http.serve(8080, http.same_origin(route))
## \`\`\`
pub fn same_origin(route: fn(Request) Response) fn(Request) Response, do: same_origin(route, [])

## The same, and pages of these origins can do it too: \`["https://admin.example.com"]\`.
pub fn same_origin(route: fn(Request) Response, trusted: List[String]) fn(Request) Response do
  request -> if is_ours(request, trusted) do route(request) else status(403) end
end

fn is_ours(request: Request, trusted: List[String]) Bool do
  header = name -> maps.get(request.headers, name)
  is_socket = options.unwrap_or(header("upgrade"), "") |> strings.lower |> strings.contains("websocket")
  is_harmless = lists.contains(["GET", "HEAD", "OPTIONS"], request.method) and not is_socket
  match (header("sec-fetch-site"), header("origin")) do
    _ when is_harmless -> true
    (_, Some(origin)) when lists.contains(trusted, origin) -> true
    (Some(site), _) -> site == "same-origin" or site == "none"
    # An older browser. The name of the host has to do.
    (None, Some(origin)) -> options.map(strings.split_once(origin, "://"), (_, host) -> host) == header("host")
    (None, None) -> true
  end
end

## Who asks, for counting: the address without its port. With IPv6 it is the first half, as every home has
## all addresses that begin so. Behind a proxy that is the proxy, so \`http.behind_proxy\` comes first.
pub fn visitor(request: Request) String, do: visitor_of(request.peer)

## The same route behind a proxy, like Caddy or nginx: \`peer\` is whoever asked that, as it says in the last
## part of \`x-forwarded-for\`. Only for programs that nobody can reach without the proxy, as everybody else can
## write anything there.
pub fn behind_proxy(route: fn(Request) Response) fn(Request) Response do
  request -> match maps.get(request.headers, "x-forwarded-for") do
    Some(all) -> route(request with (peer: strings.split(all, ",") |> lists.last |> options.unwrap_or("") |> strings.trim))
    None -> route(request)
  end
end

## Counts who does something too often. \`most\` times are fine at once, and after that one more whenever its
## share of \`each\` milliseconds is over: with \`Limiter(10, 60_000)\` every six seconds. So nobody gets more than
## twice \`most\` in any such time.
##
## \`\`\`swarm
## registry limiters: Limiter
##
## supervisor App do
##   restart one
##   child Limiter(10, 60_000) as limiters("log in")
## end
##
## fn log_in(request: Request) Response do
##   match call Take(http.visitor(request)) on limiters("log in") do
##     Ok(_) -> http.text("welcome")
##     Err(wait) -> http.too_many(wait)
##   end
## end
## \`\`\`
##
## A key is any text: an address, a user, a token. It remembers 100,000 of them, about 20 MB. If more come within
## that time, those that were here first are forgotten.
pub server Limiter(most: Int, each: Int) do
  # When each key is even again, for those of this while and those of the one before. Whoever is in neither was
  # not here for so long that nothing of it counts any more. They are no struct, as a map in one is copied.
  state now: Map[String, Int] = {}
  state before: Map[String, Int] = {}
  state since: Int = time.ticks()

  on Start() do
    if most < 1 or each < 1 do
      panic("a \`Limiter\` allows something at least once, in at least a millisecond, and not #{most} times in #{each}")
    end
  end

  ## Whether one more is fine for this key, which counts then. The \`Err\` says in how many milliseconds it is.
  on Take(key: String) Result[Void, Int] do
    ticks = time.ticks()
    key = short(key)
    is_over = ticks - since >= each or maps.length(now) >= MOST_SEEN
    # In parts of a millisecond, \`most\` of them, so nothing is rounded.
    moment = ticks * most
    found = match maps.get(now, key) do
      None -> maps.get(before, key)
      found -> found
    end
    debt = math.max(options.unwrap_or(found, moment), moment) + each
    too_much = debt - moment - each * most
    if too_much > 0 and is_over do
      reply Err(waits(too_much, most)) with (before: now, now: {}, since: ticks)
    elsif too_much > 0 do
      return Err(waits(too_much, most))
    elsif is_over do
      reply Ok() with (before: now, now: {key: debt}, since: ticks)
    else
      reply Ok() with (now: maps.put(now, key, debt))
    end
  end
end

MOST_SEEN = 50_000

fn waits(parts: Int, most: Int) Int, do: (parts + most - 1) / most

# Nobody fills the memory with keys that never end.
fn short(key: String) String do
  if strings.length(key) > 64 do crypto_sum(strings.bytes(key)) else key end
end

## The same route, for so many requests as the limiter allows for each key. Whoever asks more often gets a 429,
## which says when to come back:
##
## \`\`\`swarm
## #| import http
## #| fn route(_: Request) Response, do: http.status(404)
## #| registry limiters: Limiter
## supervisor App do
##   restart one
##   child Limiter(300, 60_000) as limiters("all")
##   child HttpServer(8080, route |> http.limit(limiters("all"), http.visitor))
## end
## \`\`\`
pub fn limit(route: fn(Request) Response, limiter: Address[Limiter], key: fn(Request) String) fn(Request) Response do
  request -> match call Take(key(request)) on limiter do
    Ok(_) -> route(request)
    Err(wait) -> too_many(wait)
  end
end

## The answer for whoever asks too often, and can come back in so many milliseconds.
pub fn too_many(milliseconds: Int) Response do
  status(429) with (headers: [("retry-after", "#{(milliseconds + 999) / 1000}")])
end

## Goes on as a WebSocket, so both sides can send texts at any time. \`start\` gives the
## server that gets them. A browser lets every page in the world connect, cookies
## included: where that matters, look at \`origin\` in the headers of the request first.
pub fn websocket(start: fn(Address[WebSocket]) Address[Receiver]) Response do
  Response(socket: Some(start))
end

## Connects to a WebSocket of another server, at an address like \`wss://example.com/chat\`.
## \`start\` gives the server of the program that hears what comes, and it is there when this
## is done:
##
## \`\`\`swarm
## #| import http
## #| import io
## server Listener(socket: Address[WebSocket]) do
##   on Received(text: String), do: io.print(text)
## end
##
## fn main() do
##   match http.connect("ws://localhost:1/chat", socket -> spawn Listener(socket)) do
##     Ok(socket) -> cast Send("hello") on socket
##     Err(why) -> io.print(why)  # => cannot connect to ws://localhost:1/chat: connection refused
##   end
## end
## \`\`\`
pub fn connect(url: String, start: fn(Address[WebSocket]) Address[Receiver]) Result[Address[WebSocket], String] do
  connect_with(Outgoing(url:), start)
end

## The same with headers or another \`timeout\`, which is for the time until it is connected.
## Nothing else in the request counts: \`http.Outgoing(url:, headers: [("authorization", token)])\`.
pub fn connect_with(request: Outgoing, start: fn(Address[WebSocket]) Address[Receiver]) Result[Address[WebSocket], String] do
  number = dial(request)?
  socket = spawn WebSocket(Line(number:), start)
  # It answers as soon as the server of the program is there.
  _ = call Peer on socket
  Ok(socket)
end

## Answers requests at a port, for as long as the program runs.
pub fn serve(port: Int, route: fn(Request) Response) do
  running = spawn HttpServer(port, route)
  link running
  time.sleep(time.infinity)
end

## The same over TLS, for addresses with \`https://\` and \`wss://\`:
##
## \`\`\`swarm
## #| import http
## #| fn route(_: Request) Response, do: http.status(404)
## #| fn start() do
## folder = "/etc/letsencrypt/live/example.com"
## http.serve(443, route, http.Certificate(chain: folder + "/fullchain.pem", key: folder + "/privkey.pem"))
## #| end
## \`\`\`
pub fn serve(port: Int, route: fn(Request) Response, certificate: Certificate) do
  running = spawn HttpsServer(port, route, certificate)
  link running
  time.sleep(time.infinity)
end

## What proves to browsers that this is the right server: two files in the format PEM. \`chain\` is the
## certificate, and behind it those that lead from there to an authority that everybody knows. \`key\` is
## the secret that belongs to it. When new files take their place, new connections get those, so
## nothing has to start again.
pub struct Certificate do
  chain: String
  key: String
end

extern fn as_json[A](value: A) String
extern fn phrase(status: Int) String
extern fn bind(port: Int) Int
extern fn accept(handle: Int) Option[Int]
extern fn own(handle: Int)
extern fn await(handle: Int)
extern fn port_of(handle: Int) Int
extern fn begin(handle: Int)
extern fn read(handle: Int) Option[Request]
extern fn check(response: Response)
extern fn write(handle: Int, response: Response)
extern fn pack(accepts: String, response: Response) (Response, Bool)
extern fn pack_more(known: Bytes, pieces: List[Bytes], is_last: Bool) (Bytes, Bytes)
extern fn tag_of(data: Bytes) String
extern fn visitor_of(peer: String) String
extern fn crypto_sum(data: Bytes) String
extern fn cut_out(data: Bytes, from: Int, to: Int) Bytes
extern fn look_at(path: String) Result[Option[(Int, String)], String]
extern fn cut(who: Address)
extern fn is_stale(handle: Int) Bool
extern fn look_again(handle: Int)
extern fn let_go(handle: Int)

## Sets how many connections may be open that came to the ports of this program: all together, and from one
## address. Whoever comes when it is full hears 503, or nothing over TLS. Without this it is what the system
## allows for files and memory, and a quarter of that for one address that is not in a private network.
##
## Behind a proxy all connections come from its address, so there the second limit has to be as large as the first.
pub extern fn limit_connections(all: Int, from_one: Int)

extern fn drain() Int
extern fn show(handle: Int, chain: String, key: String)
extern fn first_look(handle: Int) Int
extern fn is_last(handle: Int) Bool
extern fn is_idle(handle: Int) Bool
extern fn upgrade(handle: Int, response: Response) Bool
extern fn take_over(handle: Int)
extern fn begin_pieces(handle: Int, response: Response) Bool
# Here \`bytes\` is a function.
extern fn length_of(data: Bytes) Int
extern fn joined(parts: List[Bytes]) Bytes
extern fn open_answer(request: Outgoing) Result[(Int, Response), String]
extern fn begin_request(request: Outgoing, size: Int) Result[Int, String]
extern fn makes_body(number: Int) Bool
extern fn send_piece(number: Int, data: Bytes)
extern fn end_body(number: Int)
extern fn end_request(number: Int, why: String, is_whole: Bool) Result[Option[(Int, Response)], String]
extern fn opener() Address
extern fn next_of_answer(number: Int) Result[Option[Bytes], String]
extern fn close_answer(number: Int)
extern fn next_piece(handle: Int, request: Int) Result[Option[Bytes], String]
extern fn hold_limit() Int
extern fn go_on_with_limit(held: Int)
extern fn write_piece(handle: Int, data: Bytes, maker: Address)
extern fn end_pieces(handle: Int, maker: Address)
extern fn listen_for_end(handle: Int, maker: Address) Bool
extern fn hear(handle: Int, owner: Address) Option[String]
extern fn send_text(handle: Int, text: String, owner: Address)
extern fn ping(handle: Int, owner: Address)
extern fn close(handle: Int, code: Int, owner: Address)
extern fn is_over(handle: Int) Bool
extern fn peer(handle: Int) String
extern fn with_receipt()
extern fn tell_end(owner: Address)
extern fn leave(owner: Address)

extern fn is_many(handle: Int) Bool
extern fn begin_many(handle: Int)
extern fn hear_many(handle: Int)
extern fn await_many(handle: Int)
extern fn next_of_many(handle: Int) Option[(Int, Request)]
extern fn works_on(handle: Int, request: Int, who: Address)
extern fn hands_on(handle: Int, request: Int, who: Address)
extern fn ended_one(handle: Int, who: Address)
extern fn write_one(handle: Int, request: Int, response: Response)
extern fn begin_one(handle: Int, request: Int, response: Response) Bool
extern fn has_maker(handle: Int, request: Int, maker: Address)
extern fn write_part(handle: Int, request: Int, data: Bytes)
extern fn end_one(handle: Int, request: Int)
extern fn has_room(handle: Int, request: Int) Option[Bool]
extern fn part_of(handle: Int, request: Int) Option[Result[Option[Bytes], String]]
extern fn flush_many(handle: Int)
extern fn rest_of_many(handle: Int)
extern fn drain_many(handle: Int)
extern fn look_at_many(handle: Int)

# Nobody else can make one, so only this module starts a connection.
struct Line do
  number: Int
end

## Answers requests at a port. Every request runs in an actor of its own, so one that is
## slow or crashes does not hurt the others. Port 0 is any free one, and \`Port()\` says
## which. A request that takes longer than 60 seconds crashes, unless its
## route sets another limit with \`actors.limit_time\`.
##
## When the program is asked to end, it takes no more connections, answers what it has begun, and
## closes WebSockets.
pub server HttpServer(port: Int, route: fn(Request) Response) do
  state line: Line = listen(port)
  state is_open: Bool = true

  ## The port it listens at.
  on Port() Int, do: port_of(line.number)

  ## Takes no more connections. Those that are there go on.
  on Close() do
    stop
  end

  on Ready() do
    if is_open do
      take(line.number, route, 64)
    end
  end

  on Shutdown() do
    if is_open do
      finish(line.number, route)
    end
    next with (is_open: false)
  end
end

## The same over TLS 1.2 and 1.3. If a file of the certificate is missing or wrong, it crashes and says
## why. Later the old one stays until the new files are right, and a warning in the log says what is wrong
## with them. A connection has to be secure within 10 seconds.
pub server HttpsServer(port: Int, route: fn(Request) Response, certificate: Certificate) do
  state line: Line = listen(port, certificate)
  state is_open: Bool = true

  ## The port it listens at.
  on Port() Int, do: port_of(line.number)

  ## Takes no more connections. Those that are there go on.
  on Close() do
    stop
  end

  on Ready() do
    if is_open do
      take(line.number, route, 64)
    end
  end

  on Shutdown() do
    if is_open do
      finish(line.number, route)
    end
    next with (is_open: false)
  end
end

server HttpConnection(line: Line, route: fn(Request) Response, is_new: Bool) do
  state worker: Option[Address] = greet(line.number, self, is_new)

  on Ready() do
    # Whoever works on a request is not forgotten for the next one, which is read after the answer.
    if worker == None do
      now = go_on(line.number, route, self)
      if now == None and is_many(line.number) do
        spawn Http2Connection(line, route)
        stop
      end
      next with (worker: now)
    end
  end

  on Answer(response: Response, is_packed: Bool) do
    match (response.socket, response.make) do
      (Some(start), _) -> do
        if upgrade(line.number, response) do
          spawn WebSocket(line, start)
          stop
        end
      end
      (_, Some(make)) -> do
        if begin_pieces(line.number, as_sent(response, is_packed)) do
          spawn HttpStream(line, route, make, how_to(response, is_packed))
          stop
        end
      end
      _ -> write(line.number, response)
    end
    # The next request may be here already.
    next with (worker: go_on(line.number, route, self))
  end

  on Down(who, _) do
    if worker == Some(who) do
      write(line.number, status(500))
      next with (worker: go_on(line.number, route, self))
    end
  end

  # Only the actor of the request asks for this, and waits meanwhile.
  on Pull(request: Int) Result[Option[Bytes], String], do: next_piece(line.number, request)

  # The server closes. What has begun gets its answer, and what is on its way too.
  on Drain() do
    # A client that is about to send something hears with that answer that it was the last.
    was_last = is_last(line.number)
    now = if worker == None do again(line.number, route, self) else worker end
    if now == None and is_many(line.number) do
      spawn Http2Connection(line, route)
      stop
    end
    if was_last and now == None and is_idle(line.number) do
      stop
    end
    cast Drain on self after 100
    next with (worker: now)
  end

  on Look() do
    if worker == None and is_stale(line.number) do
      stop
    end
    self |> actors.cast(Look(), 30_000)
  end
end

## A body while it is made, see \`http.stream\`, \`http.events\` and \`http.with_pieces\`.
pub protocol Stream do
  ## Sends the next piece. Whoever sends faster than the other side reads has to wait.
  on Send(data: Bytes)

  ## Ends the body, after everything that was sent before.
  on Close()
end

server HttpStream(line: Line, route: fn(Request) Response, make: fn(Address[Stream]) Void, how: How) do
  state maker: Address = start_maker(line.number, make, self)
  state packing: Packing = Packing()
  state sent: Int = 0

  on Send(data: Bytes) do
    now = sent + length_of(data)
    if is_too_much(how, now) do
      cut(maker)
      panic(not_the_size(how, now))
    end
    if how.is_packed do
      next with (packing: gather(packing, data, self), sent: now)
    end
    write_piece(line.number, data, maker)
    next with (sent: now)
  end

  on Flush() do
    if packing.pieces != [] do
      known, data = pack_more(packing.known, packing.pieces, false)
      write_piece(line.number, data, maker)
      next with (packing: Packing(known:))
    end
  end

  on Close() do
    if how.is_packed do
      write_piece(line.number, pack_more(packing.known, packing.pieces, true)[1], maker)
    end
    if is_too_little(how, sent) do
      cut(maker)
      panic(not_the_size(how, sent))
    end
    end_pieces(line.number, maker)
    spawn HttpConnection(line, route, false)
    stop
  end

  on Down(_, reason) do
    # Without the end of the body, the other side knows that something is missing.
    if reason != "normal" do
      stop
    end
    cast Close on self
  end

  on Ready() do
    if listen_for_end(line.number, maker) do
      await(line.number)
    end
  end

  # Proxies cut off who is silent.
  on Look() do
    if how.is_events do
      cast Send(b":\\n\\n") on self
      self |> actors.cast(Look(), 30_000)
    end
  end

  # A browser connects again, and finds the next program. Any other body goes on to its end.
  on Drain() do
    _ = is_last(line.number)
    if how.is_events do
      cast Close on self
    end
  end
end

# How a stream goes out.
struct How do
  is_events: Bool
  is_packed: Bool
  size: Option[Int]
end

fn how_to(response: Response, is_packed: Bool) How do
  How(is_events: has_events(response), is_packed:, size: response.size)
end

# A body that is packed on its way has another size, which nobody knows.
fn as_sent(response: Response, is_packed: Bool) Response do
  if is_packed do response with (size: None) else response end
end

fn is_too_much(how: How, sent: Int) Bool, do: sent > options.unwrap_or(how.size, sent)
fn is_too_little(how: How, sent: Int) Bool, do: sent < options.unwrap_or(how.size, sent)

fn not_the_size(how: How, sent: Int) String do
  "the body has #{sent} bytes and not #{options.unwrap_or(how.size, 0)}, as was said"
end

# What a stream keeps to pack its pieces: what is known of those before, and those that wait, the last one
# first. All that are here already go out together, as many small ones would not get any smaller.
struct Packing do
  known: Bytes = b""
  pieces: List[Bytes] = []
end

protocol Packs do
  on Flush()
end

fn gather(packing: Packing, data: Bytes, me: Address[Packs]) Packing do
  if packing.pieces == [] do
    cast Flush on me
  end
  packing with (pieces: [data] + packing.pieces)
end

server StreamMaker(make: fn(Address[Stream]) Void, out: Address[Stream]) do
  on Work() do
    make(out)
    stop
  end
end

fn start_maker(number: Int, make: fn(Address[Stream]) Void, me: Address[HttpStream]) Address do
  take_over(number)
  maker = begin_maker(make, me)
  me |> actors.cast(Ready())
  me |> actors.cast(Look(), 30_000)
  maker
end

fn begin_maker(make: fn(Address[Stream]) Void, out: Address[Stream]) Address do
  maker = spawn StreamMaker(make, out)
  # First this, as it can be done before anybody looks.
  monitor maker
  cast Work on maker
  maker
end

fn has_events(response: Response) Bool, do: lists.contains(response.headers, ("content-type", "text/event-stream"))

# A connection with HTTP/2, where many requests share it, each with a number. It reads and writes for all
# of them, and stays until nobody works on one any more, also when the other side is gone. So whoever
# asks it always gets a reply.
server Http2Connection(line: Line, route: fn(Request) Response) do
  state waiting: Waiting = greet_many(line.number, self)

  on Ready() do
    hear_many(line.number)
    begin_requests(line.number, route, self)
    next with (waiting: settle(line.number, waiting))
  end

  on Answer(number: Int, response: Response, is_packed: Bool) do
    match (response.socket, response.make) do
      (Some(_), _) -> write_one(line.number, number, text("a WebSocket needs HTTP/1.1") with (status: 426))
      (_, Some(make)) -> do
        if begin_one(line.number, number, as_sent(response, is_packed)) do
          out = spawn Http2Stream(self, number, make, how_to(response, is_packed))
          hands_on(line.number, number, out)
          monitor out
          cast Work on out
        end
      end
      _ -> write_one(line.number, number, response)
    end
    next with (waiting: settle(line.number, waiting))
  end

  on Made(number: Int, maker: Address) do
    has_maker(line.number, number, maker)
    next with (waiting: settle(line.number, waiting))
  end

  # The next piece of an answer, and whether another one is welcome.
  on Part(number: Int, data: Bytes) Bool from caller do
    write_part(line.number, number, data)
    next with (waiting: settle(line.number, waiting with (room: waiting.room + [(number, caller)])))
  end

  on End(number: Int) do
    end_one(line.number, number)
    next with (waiting: settle(line.number, waiting))
  end

  on Pull(request: Int) Result[Option[Bytes], String] from caller do
    next with (waiting: settle(line.number, waiting with (pieces: waiting.pieces + [(request, caller)])))
  end

  on Down(who, _) do
    ended_one(line.number, who)
    next with (waiting: settle(line.number, waiting))
  end

  # What has begun gets its answer, and what is on its way too.
  on Drain() do
    look_again(line.number)
    hear_many(line.number)
    begin_requests(line.number, route, self)
    drain_many(line.number)
    cast Drain on self after 100
    next with (waiting: settle(line.number, waiting))
  end

  on Look() do
    look_at_many(line.number)
    self |> actors.cast(Look(), 30_000)
    next with (waiting: settle(line.number, waiting))
  end
end

# Those who wait for the next piece of a request, and for room for the next one of an answer.
struct Waiting do
  pieces: List[(Int, Caller[Result[Option[Bytes], String]])] = []
  room: List[(Int, Caller[Bool])] = []
end

fn greet_many(number: Int, me: Address[Http2Connection]) Waiting do
  begin_many(number)
  me |> actors.cast(Ready())
  me |> actors.cast(Look(), 30_000)
  Waiting()
end

fn begin_requests(number: Int, route: fn(Request) Response, me: Address[Http2Connection]) Void do
  match next_of_many(number) do
    Some((stream, request)) -> do
      worker = spawn Http2Request(route, me, stream)
      works_on(number, stream, worker)
      monitor worker
      cast Work(with_upload(request, me)) on worker
      begin_requests(number, route, me)
    end
    None -> await_many(number)
  end
end

# After everything that happens: sends what can go out, and gives those who are still waiting.
fn settle(number: Int, waiting: Waiting) Waiting do
  pieces = lists.filter(waiting.pieces, one -> do
    stream, caller = one
    match part_of(number, stream) do
      Some(piece) -> do
        actors.reply(caller, piece)
        false
      end
      None -> true
    end
  end)
  flush_many(number)
  room = lists.filter(waiting.room, one -> do
    stream, caller = one
    match has_room(number, stream) do
      Some(is_welcome) -> do
        actors.reply(caller, is_welcome)
        false
      end
      None -> true
    end
  end)
  rest_of_many(number)
  Waiting(pieces:, room:)
end

server Http2Request(route: fn(Request) Response, to: Address[Http2Connection], number: Int) do
  on Work(request: Request) do
    actors.limit_time(60_000)
    response, is_packed = answer_to(request, route)
    cast Answer(number, response, is_packed) on to
    stop
  end
end

server Http2Stream(to: Address[Http2Connection], number: Int, make: fn(Address[Stream]) Void, how: How) do
  state packing: Packing = Packing()
  state sent: Int = 0

  on Work() do
    maker = begin_maker(make, self)
    cast Made(number, maker) on to
    if how.is_events do
      self |> actors.cast(Look(), 30_000)
    end
  end

  on Send(data: Bytes) do
    now = sent + length_of(data)
    if is_too_much(how, now) do
      panic(not_the_size(how, now))
    end
    if how.is_packed do
      next with (packing: gather(packing, data, self), sent: now)
    end
    if not (call Part(number, data) on to within time.infinity) do
      stop
    end
    next with (sent: now)
  end

  on Flush() do
    if packing.pieces != [] do
      known, data = pack_more(packing.known, packing.pieces, false)
      if not (call Part(number, data) on to within time.infinity) do
        stop
      end
      next with (packing: Packing(known:))
    end
  end

  on Close() do
    if how.is_packed do
      _ = call Part(number, pack_more(packing.known, packing.pieces, true)[1]) on to within time.infinity
    end
    if is_too_little(how, sent) do
      panic(not_the_size(how, sent))
    end
    cast End(number) on to
    stop
  end

  on Down(_, reason) do
    # Without the end of the body, the other side hears that something is missing.
    if reason != "normal" do
      stop
    end
    cast Close on self
  end

  on Look() do
    cast Send(b":\\n\\n") on self
    self |> actors.cast(Look(), 30_000)
  end

  on Drain() do
    if how.is_events do
      cast Close on self
    end
  end
end

## A connection where both sides send texts whenever they like. It ends when the other
## side closes it, and when the server of the program ends. That server ends along with
## it, unless it has \`on Down(who, reason)\`: then it hears about it, and has to \`stop\`
## by itself. The reason is "normal" if nothing went wrong.
pub server WebSocket(line: Line, start: fn(Address[WebSocket]) Address[Receiver]) do
  state owner: Address[Receiver] = take_socket(line.number, start, self)
  state is_waiting: Bool = false

  ## Sends a text. Whoever sends faster than the other side reads has to wait.
  on Send(text: String), do: send_text(line.number, text, owner)

  ## Closes the connection, after everything that was sent before.
  on Close(), do: close(line.number, 1000, owner)

  ## The other side, like \`127.0.0.1:50312\`.
  on Peer() String, do: peer(line.number)

  # There may be something to read, or the owner is done with what it got.
  on Ready() do
    match hear(line.number, owner) do
      Some(text) -> do
        with_receipt()
        cast Received(text) on owner
      end
      None -> await(line.number)
    end
  end

  # Whoever does not answer the farewell is not waited for.
  on Drain() do
    if is_over(line.number) do
      leave(owner)
    end
    close(line.number, 1001, owner)
    cast Drain on self after 2000
  end

  on Down(_, reason) do
    close(line.number, if reason == "normal" do 1000 else 1011 end, owner)
  end

  # Proxies cut off who is silent, and only what is sent shows that nobody is there.
  on Look() do
    if is_waiting do
      leave(owner)
    end
    waits = is_over(line.number)
    ping(line.number, owner)
    self |> actors.cast(Look(), 30_000)
    next with (is_waiting: waits)
  end
end

fn take_socket(number: Int, start: fn(Address[WebSocket]) Address[Receiver], me: Address[WebSocket]) Address[Receiver] do
  take_over(number)
  owner = start(me)
  monitor owner
  tell_end(owner)
  # Something may have come along with the request.
  me |> actors.cast(Ready())
  me |> actors.cast(Look(), 30_000)
  owner
end

fn listen(port: Int) Line do
  number = bind(port)
  own(number)
  await(number)
  Line(number:)
end

fn listen(port: Int, certificate: Certificate) Line do
  line = listen(port)
  show(line.number, certificate.chain, certificate.key)
  line
end

# Nobody else gets in.
fn finish(port: Int, route: fn(Request) Response) do
  # Those that knocked already come in.
  look_again(port)
  take(port, route, 10_000)
  let_go(port)
  wait_for_connections()
end

fn wait_for_connections() do
  if drain() > 0 do
    time.sleep(10)
    wait_for_connections()
  end
end

# Now and then the server looks at its messages too.
fn take(port: Int, route: fn(Request) Response, times: Int)
fn take(port, _, 0), do: await(port)
fn take(port, route, times) do
  match accept(port) do
    Some(number) -> do
      spawn HttpConnection(Line(number:), route, true)
      take(port, route, times - 1)
    end
    None -> await(port)
  end
end

fn greet(number: Int, me: Address[HttpConnection], is_new: Bool) Option[Address] do
  if is_new do
    own(number)
    begin(number)
    await(number)
  else
    # It comes from a HttpStream, and the next request may be here already.
    take_over(number)
    me |> actors.cast(Ready())
  end
  me |> actors.cast(Look(), first_look(number))
  None
end

# Nothing more is read while a request is being answered.
fn go_on(number: Int, route: fn(Request) Response, me: Address[HttpConnection]) Option[Address] do
  match read(number) do
    Some(request) -> do
      worker = spawn HttpRequest(route, me)
      monitor worker
      cast Work(with_upload(request, me)) on worker
      Some(worker)
    end
    None -> do
      await(number)
      None
    end
  end
end

# The answer of a route, and whether the pieces of its body have to be packed on their way.
fn answer_to(request: Request, route: fn(Request) Response) (Response, Bool) do
  response = route(request)
  check(response)
  match maps.get(request.headers, "accept-encoding") do
    Some(accepts) -> pack(accepts, response)
    None -> pack("", response)
  end
end

fn with_upload(request: Request, from: Address[Uploading]) Request do
  if request.number == 0 do
    request
  else
    request with (body: Coming(Upload(connection: from, number: request.number)))
  end
end

fn again(number: Int, route: fn(Request) Response, me: Address[HttpConnection]) Option[Address] do
  look_again(number)
  go_on(number, route, me)
end

# A server and no function, as a crash in there would end the whole program.
server HttpRequest(route: fn(Request) Response, to: Address[HttpConnection]) do
  on Work(request: Request) do
    actors.limit_time(60_000)
    response, is_packed = answer_to(request, route)
    cast Answer(response, is_packed) on to
    stop
  end
end
`,

  io: `# Writing to the terminal, and reading from it.

## Writes its arguments on one line, with spaces between them.
pub extern fn print[A](values: A)

## Writes a text as it is, without ending the line: for a question.
pub extern fn write(text: String)

## The next line somebody types, or that another program sends. \`None\` if nothing more comes.
pub extern fn read_line() Option[String]

## Everything until nothing more comes: \`swarm run count.swr < words.txt\`.
pub extern fn read_all() String

## Writes a value as it is made in a program, with the names of its fields, and gives it
## back. So it can stand in the middle of a chain. The label goes in front.
pub extern fn inspect[A](value: A) A
pub extern fn inspect[A](value: A, label: String) A
`,

  jobs: `# Work for later that does not get lost: jobs stand in a database until they are done, also if the
# program ends in between.
#
# \`\`\`swarm
# #| struct Email do
# #|   to: String
# #|   text: String
# #| end
# #| db = sqlite.open(":memory:")?
# emails: Queue[Email] = jobs.queue(db, "emails")?
# jobs.add(emails, Email(to: "ada@example.com", text: "Welcome"))?
# \`\`\`
#
# A \`Worker\` does them, and stands in a supervisor:
#
# \`\`\`swarm
# supervisor App(work: Work) do
#   restart one
#   child jobs.Worker(work, 4)
# end
# \`\`\`
#
# A job that gives an \`Err\` or crashes is tried again: after a second, two, four and so on, at
# most an hour. After 10 times it is left alone, and \`jobs.failed\` shows it. If the whole
# program ends in the middle of a job, it is done again half a minute later. So a job can
# happen twice, and has to be made for that.
#
# With the pool of the package \`pg\` in the place of \`db\`, the same jobs stand in a Postgres, and
# workers on several machines share them.

import json
import lists
import log
import maps
import math
import options
import results
import strings
import tasks
import time

## What jobs can stand in: a database of \`sqlite\`, a pool of the package \`pg\`, and the transactions of
## both.
pub protocol Statements do
  on Run(sql: String) Result[Int, String]
  on Run[A](sql: String, values: A) Result[Int, String]
  on First[A](sql: String) Result[Option[A], String]
  on First[A, B](sql: String, values: B) Result[Option[A], String]
  on Query[A, B](sql: String, values: B) Result[List[A], String]
end

## Jobs of one kind, each an \`A\`.
pub struct Queue[A] do
  db: Address[Statements]
  name: String
  is_postgres: Bool
end

## A job that was tried too often, and why it did not work the last time.
pub struct Failed[A] do
  id: Int
  job: A
  error: String
end

## Which jobs a \`Worker\` does, and how. \`jobs.work\` makes it.
pub struct Work do
  db: Address[Statements]
  name: String
  is_postgres: Bool
  run: fn(String) Result[Void, String]
end

struct Taken do
  id: Int
  job: String
  tries: Int
  planned: Int
  every: Option[Int]
end

MOST_TRIES = 10
# So often a worker looks for jobs, and says that it is still at the ones it has.
LOOK = 250
# The same after the database did not answer.
LOOK_LATER = 2_000
# So long nobody else takes a job that a worker has.
HOLD = 30_000

IN_SQLITE = """
  create table if not exists _jobs (
    id integer primary key, queue text not null, job text not null, planned integer not null, starts integer not null,
    tries integer not null default 0, error text, has_failed integer not null default 0, name text, every integer, unique (queue, name)
  );
  create index if not exists _jobs_next on _jobs (queue, starts) where has_failed = 0
  """

# Of two programs that start at once, one waits until the other has made the table.
IN_POSTGRES = """
  select pg_advisory_xact_lock(7_381_274);
  create table if not exists _jobs (
    id bigint generated always as identity primary key, queue text not null, job text not null, planned bigint not null, starts bigint not null,
    tries bigint not null default 0, error text, has_failed bigint not null default 0, name text, every bigint, unique (queue, name)
  );
  create index if not exists _jobs_next on _jobs (queue, starts) where has_failed = 0
  """

## The queue with this name in a database, which is made if there is none.
pub fn queue[A](db: Address[Statements], name: String) Result[Queue[A], String] do
  is_postgres = is_in_postgres(db)?
  call Run(if is_postgres do IN_POSTGRES else IN_SQLITE end) on db?
  Ok(Queue(db:, name:, is_postgres:))
end

# Only one of them knows this function. The other one says so, and nothing has happened.
fn is_in_postgres(db: Address[Statements]) Result[Bool, String] do
  version: Result[Option[String], String] = call First("select version()") on db
  match version do
    Ok(_) -> Ok(true)
    Err(why) -> if strings.contains(why, "no such function") do Ok(false) else Err(why) end
  end
end

# This moment in a statement. Where several machines share a database, its clock counts and not theirs.
fn now(is_postgres: Bool) String do
  if is_postgres do "(extract(epoch from statement_timestamp()) * 1000)::bigint" else ":now" end
end

# The values of a statement, with the one for \`now\`.
fn given(values: Map[String, Json]) Map[String, Json], do: maps.put(values, "now", Whole(time.now()))

## The same queue as a part of a transaction: \`jobs.within(emails, tx)\`. A job that is added to
## it only exists if everything else in the transaction does.
pub fn within[A](queue: Queue[A], tx: Address[Statements]) Queue[A], do: queue with (db: tx)

## Adds a job to do as soon as possible.
pub fn add[A](queue: Queue[A], job: A) Result[Void, String], do: add_in(queue, job, 0)

## Adds a job to do after so many milliseconds.
pub fn add_in[A](queue: Queue[A], job: A, milliseconds: Int) Result[Void, String] do
  add_when(queue, job, "#{now(queue.is_postgres)} + :moment", milliseconds)
end

## Adds a job to do at a moment, as \`time.now()\` and \`time.moment\` give it.
pub fn add_at[A](queue: Queue[A], job: A, moment: Int) Result[Void, String], do: add_when(queue, job, ":moment", moment)

fn add_when[A](queue: Queue[A], job: A, starts: String, moment: Int) Result[Void, String] do
  call Run("insert into _jobs (queue, job, planned, starts) values (:queue, :job, #{starts}, #{starts})", given({"queue": Text(queue.name), "job": Text(json.write(job)), "moment": Whole(moment)})) on queue.db?
  Ok()
end

## Does a job again and again, with so many milliseconds between. It has a name, so it is there
## only once however often the program starts, and on however many machines. What was missed in the
## meantime is done once.
pub fn repeat[A](queue: Queue[A], name: String, every: Int, job: A) Result[Void, String] do
  if every < 1 do
    return Err("a job cannot repeat every #{every} ms")
  end
  now = now(queue.is_postgres)
  call Run("""
    insert into _jobs (queue, name, every, job, planned, starts) values (:queue, :name, :every, :job, #{now}, #{now})
    on conflict (queue, name) do update set
      planned = case when _jobs.every = excluded.every then _jobs.planned else excluded.planned end,
      starts = case when _jobs.every = excluded.every then _jobs.starts else excluded.starts end,
      every = excluded.every, job = excluded.job
    """, given({"queue": Text(queue.name), "name": Text(name), "every": Whole(every), "job": Text(json.write(job))})) on queue.db?
  Ok()
end

## Takes away a job that \`repeat\` added.
pub fn stop_repeating[A](queue: Queue[A], name: String) Result[Void, String] do
  call Run("delete from _jobs where queue = :queue and name = :name", {"queue": queue.name, "name": name}) on queue.db?
  Ok()
end

## How many jobs wait or are being done.
pub fn length[A](queue: Queue[A]) Result[Int, String] do
  found: Option[Int] = call First("select count(*) from _jobs where queue = :queue and has_failed = 0", {"queue": queue.name}) on queue.db?
  Ok(options.unwrap_or(found, 0))
end

## The jobs that were tried too often, the latest first, and at most 1,000.
pub fn failed[A](queue: Queue[A]) Result[List[Failed[A]], String] do
  found: List[(Int, String, String)] = call Query("select id, job, error from _jobs where queue = :queue and has_failed = 1 order by id desc limit 1000", {"queue": queue.name}) on queue.db?
  results.all(lists.map(found, row -> do
    job: A = json.read(row[1]) |> results.map_err(why -> "job #{row[0]} does not fit its type: #{why}")?
    Ok(Failed(id: row[0], job:, error: row[2]))
  end))
end

## Tries a job again that failed, as if it were new.
pub fn retry[A](queue: Queue[A], id: Int) Result[Void, String] do
  call Run("update _jobs set has_failed = 0, tries = 0, starts = #{now(queue.is_postgres)} where queue = :queue and id = :id and has_failed = 1", given({"queue": Text(queue.name), "id": Whole(id)})) on queue.db?
  Ok()
end

## Forgets a job that failed.
pub fn drop[A](queue: Queue[A], id: Int) Result[Void, String] do
  call Run("delete from _jobs where queue = :queue and id = :id and has_failed = 1", given({"queue": Text(queue.name), "id": Whole(id)})) on queue.db?
  Ok()
end

## What a \`Worker\` needs: the queue, and a function that does a job.
pub fn work[A](queue: Queue[A], run: fn(A) Result[Void, String]) Work do
  Work(db: queue.db, name: queue.name, is_postgres: queue.is_postgres, run: text -> do
    job: A = json.read(text) |> results.map_err(why -> "the job does not fit its type: #{why}")?
    run(job)
  end)
end

## Does the jobs of a queue, at most so many at once and each in an actor of its own. Several
## workers, also in other programs, can share a queue, and each job goes to one of them. A worker
## looks for jobs four times a second. When the program is asked to end, it begins
## no more jobs and finishes those it is at.
pub server Worker(work: Work, at_once: Int) do
  state running: List[Taken] = []
  state is_closing: Bool = false

  on Start, do: cast Look on self

  on Look() do
    hold(work, running)
    more = if is_closing do Some([]) else fill(self, work, at_once - lists.length(running)) end
    pause = if more == None do LOOK_LATER else LOOK end
    cast Look on self after pause
    next with (running: running + options.unwrap_or(more, []))
  end

  on Done(taken: Taken, found: Result[Void, String]) do
    report(work, taken, finish(work, taken, found))
    left = lists.filter(running, other -> other != taken)
    more = if is_closing do None else fill(self, work, at_once - lists.length(left)) end
    next with (running: left + options.unwrap_or(more, []))
  end

  ## How many jobs it is at.
  on Running Int, do: lists.length(running)

  on Shutdown Bool, do: delegate finished(self) with (is_closing: true)
end

fn finished(worker: Address[Worker]) Bool do
  if call Running on worker within time.infinity == 0 do
    return true
  end
  time.sleep(20)
  finished(worker)
end

# The jobs stay ours for as long as we work on them. One that somebody else took in the meantime has
# another number of tries.
fn hold(work: Work, running: List[Taken]) do
  now = now(work.is_postgres)
  for taken in running do
    sql = "update _jobs set starts = #{now} + #{HOLD} where id = :id and tries = :tries and starts < #{now} + #{HOLD / 2}"
    held = call Run(sql, given(named(taken))) on work.db within time.infinity
    report_problem(work, held)
  end
end

fn named(taken: Taken) Map[String, Json], do: {"id": Whole(taken.id), "tries": Whole(taken.tries)}

# \`None\` if the database does not answer.
fn fill(worker: Address[Worker], work: Work, count: Int) Option[List[Taken]] do
  if count < 1 do
    return Some([])
  end
  now = now(work.is_postgres)
  waiting = "select id from _jobs where queue = :queue and has_failed = 0 and starts <= #{now} order by starts, id limit :count"
  changed = "update _jobs set starts = #{now} + #{HOLD}, tries = tries + 1"
  gives = "returning _jobs.id, job, tries, planned, every"
  # Workers that look at the same time each get other jobs, and nobody waits.
  sql = if work.is_postgres do
    "with waiting as materialized (#{waiting} for update skip locked) #{changed} from waiting where _jobs.id = waiting.id #{gives}"
  else
    "#{changed} where id in (#{waiting}) #{gives}"
  end
  found: Result[List[Taken], String] = call Query(sql, given({"queue": Text(work.name), "count": Whole(count)})) on work.db within time.infinity
  match found do
    Ok(all) -> do
      for taken in all do
        spawn attempt(worker, work, taken)
      end
      Some(all)
    end
    Err(reason) -> do
      log.error("cannot look for jobs", {"queue": work.name, "reason": reason})
      None
    end
  end
end

# In a task, so a crash is only an \`Err\`.
fn attempt(worker: Address[Worker], work: Work, taken: Taken) do
  link worker
  # Only a job during which the program itself ended every time gets here so often.
  done = if taken.tries > MOST_TRIES do Err("the program always ended in the middle of it") else outcome(work.run, taken.job) end
  cast Done(taken, done) on worker
end

fn outcome(run: fn(String) Result[Void, String], job: String) Result[Void, String] do
  match tasks.await(tasks.async(() -> run(job)), time.infinity) do
    Ok(found) -> found
    Err(reason) -> Err(reason)
  end
end

fn finish(work: Work, taken: Taken, found: Result[Void, String]) Result[Int, String] do
  match (found, taken.every) do
    # Done is done, also if somebody else has it by now.
    (Ok(), None) -> call Run("delete from _jobs where id = :id and tries >= :tries", named(taken)) on work.db within time.infinity
    (Ok(), Some(every)) -> plan(work, taken, every, None)
    (Err(reason), Some(every)) when taken.tries >= MOST_TRIES -> plan(work, taken, every, Some(reason))
    (Err(reason), None) when taken.tries >= MOST_TRIES -> do
      log.error("job failed", {"queue": work.name, "job": strings.from(taken.id), "reason": reason})
      change(work, taken, "has_failed = 1", 0, Some(reason))
    end
    (Err(reason), _) -> do
      log.warn("job has to be tried again", {"queue": work.name, "job": strings.from(taken.id), "reason": reason})
      change(work, taken, "starts = #{now(work.is_postgres)} + :wait", pause(taken.tries), Some(reason))
    end
  end
end

# The next time after now, counted from the first, so the hour of a daily job stays the same.
fn plan(work: Work, taken: Taken, every: Int, error: Option[String]) Result[Int, String] do
  at = "planned + ((#{now(work.is_postgres)} - planned) / :wait + 1) * :wait"
  change(work, taken, "planned = #{at}, starts = #{at}, tries = 0", every, error)
end

# Only as long as the job is ours.
fn change(work: Work, taken: Taken, sets: String, wait: Int, error: Option[String]) Result[Int, String] do
  error = match error do
    # Postgres has no place for this character in a text.
    Some(why) -> Text(strings.replace(why, "\\0", ""))
    None -> Null
  end
  values = named(taken) |> maps.put("wait", Whole(wait)) |> maps.put("error", error)
  call Run("update _jobs set #{sets}, error = :error where id = :id and tries = :tries", given(values)) on work.db within time.infinity
end

fn pause(tries: Int) Int, do: if tries > 12 do 3_600_000 else math.min(3_600_000, 1000 * power(tries - 1)) end

fn power(n: Int) Int, do: if n < 1 do 1 else 2 * power(n - 1) end

fn report(work: Work, taken: Taken, done: Result[Int, String]) do
  match done do
    Ok(_) -> None
    Err(reason) -> do
      log.error("cannot write down how a job went", {"queue": work.name, "job": strings.from(taken.id), "reason": reason})
      None
    end
  end
end

fn report_problem(work: Work, done: Result[Int, String]) do
  match done do
    Ok(_) -> None
    Err(reason) -> do
      log.error("cannot hold a job", {"queue": work.name, "reason": reason})
      None
    end
  end
end
`,

  json: `# Data as text in JSON. Reading gives a \`Json\`, and any value can be written. \`Bytes\` are a text in
# base64 there.

## What a text in JSON or YAML can hold.
pub type Json =
  | Null
  | Flag(value: Bool)
  | Whole(value: Int)
  | Number(value: Float)
  | Text(value: String)
  | Array(items: List[Json])
  | Object(fields: Map[String, Json])

## What a field or a shape is called in JSON, if it has another name there.
pub annotation Name(value: String)

## Reads a text in JSON right into a type, which has to be known:
## \`user: Result[User, String] = json.read(text)\`. Fields of the text that the type does not
## have are left out. A missing one is its default value, or None if it is an Option. The
## error says where something does not fit.
pub extern fn read[A](text: String) Result[A, String]

## Reads a text in JSON. The error says where the mistake is.
pub extern fn parse(text: String) Result[Json, String]

## Any value as Json: a struct becomes an Object, a list an Array, and None is Null.
pub extern fn from[A](value: A) Json

## Any value as a text in JSON, on one line.
pub extern fn write[A](value: A) String

## Any value as a text in JSON, on many lines for people to read.
pub extern fn pretty[A](value: A) String

## What an Object has at a key, if there is something.
pub fn get(value: Json, key: String) Option[Json]
pub fn get(Object(fields:), key), do: maps.get(fields, key)
pub fn get(_, _), do: None

## What an Array has at a position, if there is something.
pub fn at(value: Json, position: Int) Option[Json]
pub fn at(Array(items:), position), do: lists.get(items, position)
pub fn at(_, _), do: None

## Whether this is Null.
pub fn is_null(value: Json) Bool
pub fn is_null(Null), do: true
pub fn is_null(_), do: false

## The text, if this is one.
pub fn as_string(value: Json) Option[String]
pub fn as_string(Text(value:)), do: Some(value)
pub fn as_string(_), do: None

## The whole number, if this is one.
pub fn as_int(value: Json) Option[Int]
pub fn as_int(Whole(value:)), do: Some(value)
pub fn as_int(_), do: None

## The number, if this is one. Whole numbers count too.
pub fn as_float(value: Json) Option[Float]
pub fn as_float(Number(value:)), do: Some(value)
pub fn as_float(Whole(value:)), do: Some(math.to_float(value))
pub fn as_float(_), do: None

## The truth value, if this is one.
pub fn as_bool(value: Json) Option[Bool]
pub fn as_bool(Flag(value:)), do: Some(value)
pub fn as_bool(_), do: None

## The items, if this is an Array.
pub fn as_list(value: Json) Option[List[Json]]
pub fn as_list(Array(items:)), do: Some(items)
pub fn as_list(_), do: None

## The fields, if this is an Object.
pub fn as_map(value: Json) Option[Map[String, Json]]
pub fn as_map(Object(fields:)), do: Some(fields)
pub fn as_map(_), do: None
`,

  kv: `# Values that stay on the disk under a key, for what needs no tables of its own: settings,
# sessions, carts, counters. They stand in a database of \`sqlite\`, next to its other tables.
#
# \`\`\`swarm
# #| struct Cart do
# #|   items: List[String]
# #| end
# #| cart = Cart(items: [])
# db = sqlite.open("app.db")?
# carts: Store[(String, Int), Cart] = kv.store(db, "carts")?
# kv.put(carts, ("ada", 1), cart)?
# kv.get(carts, ("ada", 1))?          # Some(...)
# kv.list(carts, "ada")?              # all carts of ada, in the order of their keys
# \`\`\`
#
# A key is a text, a whole number, a Bool, Bytes, or a tuple of them, and has an order: part by
# part, as with \`<\`. A value is anything that can be written as JSON. If its type gets another
# field later, the old values can still be read, as long as that field has a default value or is
# an Option.

import actors
import json
import lists
import log
import math
import options
import results
import sqlite
import tasks
import time

## All values of one kind, each as a \`V\` under a \`K\`.
pub struct Store[K, V] do
  db: Address[Database]
  name: String
end

## Something that \`watch\` tells: the value that a key has now, or \`None\` if there is none any more.
pub struct Change[K, V] do
  key: K
  value: Option[V]
end

extern fn opener() Address
extern fn write_key[K](key: K) Bytes
extern fn read_key[K](key: Bytes) Result[K, String]

NOW = "(expires is null or expires > ?)"

## The store with this name in a database. Programs that use the same name see the same values.
pub fn store[K, V](db: Address[Database], name: String) Result[Store[K, V], String] do
  call Run("""
    create table if not exists _kv (store text, key blob, value text not null, expires integer, primary key (store, key)) without rowid;
    create index if not exists _kv_expires on _kv (expires) where expires is not null
    """) on db?
  Ok(Store(db:, name:))
end

## The same store as a part of a transaction: \`kv.within(carts, tx)\`. What is done with it only
## counts if everything in the transaction does.
pub fn within[K, V](store: Store[K, V], tx: Address[Database]) Store[K, V], do: Store(db: tx, name: store.name)

## The value under a key, if there is one.
pub fn get[K, V](store: Store[K, V], key: K) Result[Option[V], String] do
  found: Option[String] = call First("select value from _kv where store = ? and key = ? and #{NOW}", (store.name, write_key(key), time.now())) on store.db?
  match found do
    Some(text) -> Ok(Some(value_of(store, text)?))
    None -> Ok(None)
  end
end

## Whether there is a value under a key.
pub fn has_key[K, V](store: Store[K, V], key: K) Result[Bool, String] do
  found: Option[Int] = call First("select 1 from _kv where store = ? and key = ? and #{NOW}", (store.name, write_key(key), time.now())) on store.db?
  Ok(options.is_some(found))
end

## Puts a value under a key, in the place of what was there. It stays until it is removed.
pub fn put[K, V](store: Store[K, V], key: K, value: V) Result[Void, String] do
  write(store, key, value, None)
end

## The same for a value that is gone after so many milliseconds, like a session.
pub fn put_for[K, V](store: Store[K, V], key: K, value: V, milliseconds: Int) Result[Void, String] do
  # What is over is of no use to anybody, and this is when more of it comes.
  call Run("delete from _kv where expires <= ?", time.now()) on store.db?
  write(store, key, value, Some(time.now() + milliseconds))
end

## Removes what is under a key, if there is something.
pub fn remove[K, V](store: Store[K, V], key: K) Result[Void, String] do
  call Run("delete from _kv where store = ? and key = ?", (store.name, write_key(key))) on store.db?
  Ok()
end

## Changes the value under a key in one step, and gives the new one. Nobody else can change it
## between reading and writing: \`kv.update(visits, page, n -> options.unwrap_or(n, 0) + 1)\`. How
## long it stays there does not change.
pub fn update[K, V](store: Store[K, V], key: K, change: fn(Option[V]) V) Result[V, String] do
  changed(store, key, change, (here, new) -> put(here, key, new))
end

## The same, and a value that was not there yet is gone after so many milliseconds. So this counts
## how often something happened in a while: \`kv.update_for(tries, name, 60_000, n -> options.unwrap_or(n, 0) + 1)\`.
pub fn update_for[K, V](store: Store[K, V], key: K, milliseconds: Int, change: fn(Option[V]) V) Result[V, String] do
  changed(store, key, change, (here, new) -> put_for(here, key, new, milliseconds))
end

fn changed[K, V](store: Store[K, V], key: K, change: fn(Option[V]) V, add: fn(Store[K, V], V) Result[Void, String]) Result[V, String] do
  sqlite.transaction(store.db, tx -> do
    here = within(store, tx)
    old = get(here, key)?
    new = change(old)
    match old do
      Some(_) -> do
        call Run("update _kv set value = ? where store = ? and key = ?", (json.write(new), store.name, write_key(key))) on tx?
        Ok(new)
      end
      None -> do
        add(here, new)?
        Ok(new)
      end
    end
  end)
end

## All keys with their values, in the order of the keys.
pub fn list[K, V](store: Store[K, V]) Result[List[(K, V)], String] do
  rows(store, b"", b"\\xff", -1)
end

## Those whose keys begin with these parts: \`kv.list(carts, "ada")\` for keys like \`("ada", 1)\`.
pub fn list[K, V, P](store: Store[K, V], prefix: P) Result[List[(K, V)], String] do
  start = write_key(prefix)
  rows(store, start, start + b"\\xff", -1)
end

## The next entries after a key, or the first ones after \`None\`, and at most so many. For what
## is too much for one list.
pub fn page[K, V](store: Store[K, V], after: Option[K], limit: Int) Result[List[(K, V)], String] do
  match after do
    # Nothing has a place between a key and the same with a 0 behind it.
    Some(key) -> rows(store, write_key(key) + b"\\0", b"\\xff", limit)
    None -> rows(store, b"", b"\\xff", limit)
  end
end

# ---- watching

# Those who watch, and which keys changed for whom. They belong to the open database and not to its file,
# so other programs do not have them. Whatever a transaction does here is taken back along with it.
WATCHING = """
  create temp table if not exists _kv_watches (id integer primary key autoincrement, store text not null, start blob not null, stop blob not null);
  create index if not exists temp._kv_watches_by on _kv_watches (store, start);
  create temp table if not exists _kv_news (number integer primary key autoincrement, watch integer not null, key blob not null, unique (watch, key));
  create temp trigger if not exists _kv_added after insert on main._kv begin
    insert or replace into _kv_news (watch, key) select id, new.key from _kv_watches where store = new.store and start <= new.key and stop > new.key;
  end;
  create temp trigger if not exists _kv_changed after update on main._kv begin
    insert or replace into _kv_news (watch, key) select id, new.key from _kv_watches where store = new.store and start <= new.key and stop > new.key;
  end;
  create temp trigger if not exists _kv_removed after delete on main._kv begin
    insert or replace into _kv_news (watch, key) select id, old.key from _kv_watches where store = old.store and start <= old.key and stop > old.key;
  end
  """

# So many changes are read at once, and so long it waits for one before it looks again.
AT_ONCE = 100
PATIENCE = 60_000

## Tells every change in a store from now on, until the actor that called this ends, or somebody sends
## \`Close\` to what this gives. \`tell\` mostly sends a message, which has the type that the actor likes:
##
## \`\`\`swarm
## #| import io
## #| import kv
## #| struct Cart do
## #|   items: List[String]
## #| end
## server Page(carts: Store[String, Cart]) do
##   state watch: Result[Address[Watch], String] = follow(carts, self)
##
##   on Changed(cart: Change[String, Cart]) do
##     io.print(cart.key, "is now", cart.value)
##   end
##
##   on IsWatching Bool, do: results.is_ok(watch)
## end
##
## fn follow(carts: Store[String, Cart], page: Address[Page]) Result[Address[Watch], String] do
##   kv.watch(carts, cart -> page |> cast Changed(cart))
## end
## \`\`\`
##
## - It hears what this program does with the same open database, also with SQL of its own. What
##   another program does with the file, nobody hears here.
## - What happens in a transaction is told when that counts, and never if it is taken back.
## - Each key is told with the value that it has by then. Whoever is slow gets a key that changed several times
##   only once, with the last value, so nothing piles up. The order is that of the last changes.
## - A value whose time is over is told as \`None\` right then.
pub fn watch[K, V](store: Store[K, V], tell: fn(Change[K, V])) Result[Address[Watch], String] do
  begin_watch(store, b"", tell)
end

## The same for one key, or for all that begin with these parts:
## \`kv.watch(carts, "ada", tell)\` for keys like \`("ada", 1)\`.
pub fn watch[K, V, P](store: Store[K, V], prefix: P, tell: fn(Change[K, V])) Result[Address[Watch], String] do
  begin_watch(store, write_key(prefix), tell)
end

## What \`watch\` gives.
pub server Watch(db: Address[Database], owner: Address, run: fn()) do
  on Start do
    monitor owner
    monitor db
    # It ends along with this server.
    _ = tasks.async(() -> work(self, db, run))
  end

  ## Tells nothing any more.
  on Close(), do: stop

  on Broke(why: String), do: panic("whoever watches a store crashed: #{why}")
  on Down(_, _), do: stop
end

struct Watched do
  id: Int
  name: String
  start: Bytes
  until: Bytes
end

fn begin_watch[K, V](store: Store[K, V], start: Bytes, tell: fn(Change[K, V])) Result[Address[Watch], String] do
  # From here on the database looks for news, unless it is a transaction.
  call NextNews(0, 0) on store.db?
  call Run(WATCHING) on store.db?
  end_of_it = start + b"\\xff"
  id: Option[Int] = call First("insert into _kv_watches (store, start, stop) values (?, ?, ?) returning id", (store.name, start, end_of_it)) on store.db?
  watched = Watched(id: options.unwrap(id), name: store.name, start:, until: end_of_it)
  watch = spawn Watch(store.db, opener(), () -> follow(store, watched, tell, next_end(store.db, watched)))
  spawn Cleaner(watch, store.db, watched.id)
  Ok(watch)
end

fn work(watch: Address[Watch], db: Address[Database], run: fn()) do
  match tasks.await(tasks.async(run), time.infinity) do
    Ok(_) -> cast Close on watch
    Err(why) -> if actors.alive(db) do cast Broke(why) on watch else cast Close on watch end
  end
end

# However a watch ends, nobody collects changes for it any more.
server Cleaner(watch: Address[Watch], db: Address[Database], id: Int) do
  on Start, do: monitor watch

  on Down(_, _) do
    db |> cast Run("delete from _kv_watches where id = ?", id) |> cast Run("delete from _kv_news where watch = ?", id)
    stop
  end
end

# Tells what is new, and then waits for more. \`ends\` is when the next value may be over.
fn follow[K, V](store: Store[K, V], watched: Watched, tell: fn(Change[K, V]), ends: Option[Int]) do
  if options.unwrap_or(ends, time.now() + 1) <= time.now() do
    # Taking it away is a change too, so there is one way for all of them.
    call Run("delete from _kv where store = ? and key >= ? and key < ? and expires <= ?", (watched.name, watched.start, watched.until, time.now())) on store.db within time.infinity |> look_at(watched)
    follow(store, watched, tell, next_end(store.db, watched))
  else
    news = next_changes(store.db, watched)
    for row in news do
      tell_one(store, row, tell)
    end
    ends = lists.reduce(news, ends, (ends, row) -> earlier(ends, row.expires))
    if not lists.is_empty(news) do
      follow(store, watched, tell, ends)
    else
      wait = math.min(math.max(options.unwrap_or(ends, time.now() + PATIENCE) - time.now(), 0), PATIENCE)
      match call NextNews(watched.id, wait) on store.db within time.infinity do
        Ok(_) -> follow(store, watched, tell, ends)
        # The database is closed.
        Err(_) -> None
      end
    end
  end
end

struct News do
  number: Int
  key: Bytes
  value: Option[String]
  expires: Option[Int]
end

fn next_changes(db: Address[Database], watched: Watched) List[News] do
  found: Result[List[News], String] = call Query("""
    delete from _kv_news where number in (select number from _kv_news where watch = ? order by number limit #{AT_ONCE})
    returning number, key,
      (select value from _kv where store = ? and _kv.key = _kv_news.key and #{NOW}) as value,
      (select expires from _kv where store = ? and _kv.key = _kv_news.key) as expires
    """, (watched.id, watched.name, time.now(), watched.name)) on db within time.infinity
  look_at(found, watched) |> options.unwrap_or([]) |> lists.sort_by(row -> row.number)
end

fn tell_one[K, V](store: Store[K, V], row: News, tell: fn(Change[K, V])) do
  key: Result[K, String] = read_key(row.key)
  value = value_in(store, row.value)
  match (key, value) do
    (Ok(key), Ok(value)) -> tell(Change(key:, value:))
    (Err(why), _) -> log.error("cannot tell a change", {"store": store.name, "reason": why})
    (_, Err(why)) -> log.error("cannot tell a change", {"store": store.name, "reason": why})
  end
end

fn value_in[K, V](store: Store[K, V], text: Option[String]) Result[Option[V], String] do
  match text do
    Some(text) -> Ok(Some(value_of(store, text)?))
    None -> Ok(None)
  end
end

fn next_end(db: Address[Database], watched: Watched) Option[Int] do
  found: Result[Option[Int], String] = call First("select expires from _kv where expires is not null and store = ? and key >= ? and key < ? order by expires limit 1", (watched.name, watched.start, watched.until)) on db within time.infinity
  look_at(found, watched) |> options.unwrap_or(None)
end

fn earlier(a: Option[Int], b: Option[Int]) Option[Int]
fn earlier(None, b), do: b
fn earlier(a, None), do: a
fn earlier(Some(a), Some(b)), do: Some(math.min(a, b))

fn look_at[A](done: Result[A, String], watched: Watched) Option[A] do
  match done do
    Ok(found) -> Some(found)
    Err(why) -> do
      log.error("cannot look for changes", {"store": watched.name, "reason": why})
      # Whatever is wrong, it is not over at once.
      time.sleep(1000)
      None
    end
  end
end

## How many values there are.
pub fn length[K, V](store: Store[K, V]) Result[Int, String] do
  found: Option[Int] = call First("select count(*) from _kv where store = ? and #{NOW}", (store.name, time.now())) on store.db?
  Ok(options.unwrap_or(found, 0))
end

fn write[K, V](store: Store[K, V], key: K, value: V, expires: Option[Int]) Result[Void, String] do
  call Run("insert or replace into _kv (store, key, value, expires) values (?, ?, ?, ?)", (store.name, write_key(key), json.write(value), expires)) on store.db?
  Ok()
end

fn rows[K, V](store: Store[K, V], from: Bytes, to: Bytes, limit: Int) Result[List[(K, V)], String] do
  found: List[(Bytes, String)] = call Query("select key, value from _kv where store = ? and key >= ? and key < ? and #{NOW} order by key limit ?", (store.name, from, to, time.now(), limit)) on store.db?
  results.all(lists.map(found, row -> entry(store, row)))
end

fn entry[K, V](store: Store[K, V], row: (Bytes, String)) Result[(K, V), String] do
  key: K = read_key(row[0]) |> results.map_err(why -> "store #{store.name}: #{why}")?
  Ok((key, value_of(store, row[1])?))
end

fn value_of[K, V](store: Store[K, V], text: String) Result[V, String] do
  json.read(text) |> results.map_err(why -> "store #{store.name}: a value does not fit its type: #{why}")
end
`,

  lists: `# Values in a row. A list never changes: every function gives a new one.

# What calls a function of the program is written in swarm, so it takes turns and can
# crash like the rest. Lists grow in place as long as nobody else holds them.

## How many items there are.
##
## \`\`\`swarm
## lists.length(["a", "b"])  # => 2
## \`\`\`
pub extern fn length[A](list: List[A]) Int

## Whether there are no items.
pub extern fn is_empty[A](list: List[A]) Bool

## The item at a position, if there is one.
##
## \`\`\`swarm
## lists.get(["a", "b"], 1)  # => Some("b")
## \`\`\`
pub extern fn get[A](list: List[A], position: Int) Option[A]

## The first item, if there is one.
##
## \`\`\`swarm
## lists.first([3, 1, 2])  # => Some(3)
## \`\`\`
pub fn first[A](list: List[A]) Option[A], do: get(list, 0)

## The last item, if there is one.
pub fn last[A](list: List[A]) Option[A], do: get(list, length(list) - 1)

## Whether an item is in the list.
##
## \`\`\`swarm
## lists.contains([1, 2], 2)  # => true
## \`\`\`
pub extern fn contains[A](list: List[A], item: A) Bool

## A new list with one more item.
##
## \`\`\`swarm
## [1, 2] |> lists.append(3)  # => [1, 2, 3]
## \`\`\`
pub extern fn append[A](list: List[A], item: A) List[A]

## The other way round.
##
## \`\`\`swarm
## lists.reverse([1, 2, 3])  # => [3, 2, 1]
## \`\`\`
pub extern fn reverse[A](list: List[A]) List[A]

## One text from a list, with a separator.
##
## \`\`\`swarm
## ["a", "b"] |> lists.join(", ")  # => "a, b"
## \`\`\`
pub extern fn join[A](list: List[A], separator: String) String

## All items added up.
##
## \`\`\`swarm
## lists.sum([1, 2, 3])  # => 6
## \`\`\`
pub extern fn sum[A: Num](list: List[A]) A

## From small to large. Equal items keep their order.
##
## \`\`\`swarm
## lists.sort([3, 1, 2])  # => [1, 2, 3]
## \`\`\`
pub extern fn sort[A: Ord](list: List[A]) List[A]

## Sorts by what the function returns for each item.
##
## \`\`\`swarm
## ["ccc", "a", "bb"] |> lists.sort_by(strings.length)  # => ["a", "bb", "ccc"]
## \`\`\`
pub fn sort_by[A, B: Ord](list: List[A], f: fn(A) B) List[A], do: sort_with(list, map(list, f))

extern fn sort_with[A, B](list: List[A], keys: List[B]) List[A]

## Applies a function to every item.
##
## \`\`\`swarm
## [1, 2] |> lists.map(n -> n * 10)  # => [10, 20]
## \`\`\`
pub fn map[A, B](list: List[A], f: fn(A) B) List[B], do: map_from(list, f, 0, [])

fn map_from[A, B](list: List[A], f: fn(A) B, i: Int, done: List[B]) List[B] do
  if i == length(list) do
    done
  else
    map_from(list, f, i + 1, append(done, f(list[i])))
  end
end

## Keeps the items for which the function is true.
##
## \`\`\`swarm
## [1, 2, 3] |> lists.filter(n -> n > 1)  # => [2, 3]
## \`\`\`
pub fn filter[A](list: List[A], f: fn(A) Bool) List[A], do: filter_from(list, f, 0, [])

fn filter_from[A](list: List[A], f: fn(A) Bool, i: Int, done: List[A]) List[A] do
  if i == length(list) do
    return done
  end
  item = list[i]
  if f(item) do
    filter_from(list, f, i + 1, append(done, item))
  else
    filter_from(list, f, i + 1, done)
  end
end

## Applies a function to every item, and keeps what it gives in \`Some\`.
##
## \`\`\`swarm
## ["1", "x", "3"] |> lists.filter_map(strings.parse_int)  # => [1, 3]
## \`\`\`
pub fn filter_map[A, B](list: List[A], f: fn(A) Option[B]) List[B], do: filter_map_from(list, f, 0, [])

fn filter_map_from[A, B](list: List[A], f: fn(A) Option[B], i: Int, done: List[B]) List[B] do
  if i == length(list) do
    return done
  end
  match f(list[i]) do
    Some(item) -> filter_map_from(list, f, i + 1, append(done, item))
    None -> filter_map_from(list, f, i + 1, done)
  end
end

## Applies a function that gives a list to every item, and puts all of them into one.
##
## \`\`\`swarm
## ["a b", "c"] |> lists.flat_map(line -> strings.split(line, " "))  # => ["a", "b", "c"]
## \`\`\`
pub fn flat_map[A, B](list: List[A], f: fn(A) List[B]) List[B], do: flat_map_from(list, f, 0, [])

fn flat_map_from[A, B](list: List[A], f: fn(A) List[B], i: Int, done: List[B]) List[B] do
  if i == length(list) do
    done
  else
    flat_map_from(list, f, i + 1, done + f(list[i]))
  end
end

## One list from several.
##
## \`\`\`swarm
## lists.flatten([[1, 2], [], [3]])  # => [1, 2, 3]
## \`\`\`
pub fn flatten[A](parts: List[List[A]]) List[A], do: flat_map(parts, part -> part)

## Those for which the function is true, and the others.
##
## \`\`\`swarm
## [1, 2, 3, 4] |> lists.partition(n -> n % 2 == 0)  # => ([2, 4], [1, 3])
## \`\`\`
pub fn partition[A](list: List[A], f: fn(A) Bool) (List[A], List[A]), do: partition_from(list, f, 0, [], [])

fn partition_from[A](list: List[A], f: fn(A) Bool, i: Int, yes: List[A], no: List[A]) (List[A], List[A]) do
  if i == length(list) do
    return (yes, no)
  end
  item = list[i]
  if f(item) do
    partition_from(list, f, i + 1, append(yes, item), no)
  else
    partition_from(list, f, i + 1, yes, append(no, item))
  end
end

## The items by what the function returns for each. Both the groups and what is in them keep
## the order of the list.
##
## \`\`\`swarm
## ["tea", "jam", "milk"] |> lists.group_by(strings.length)  # => {3: ["tea", "jam"], 4: ["milk"]}
## \`\`\`
pub fn group_by[A, B](list: List[A], f: fn(A) B) Map[B, List[A]], do: group_from(list, f, 0, {})

fn group_from[A, B](list: List[A], f: fn(A) B, i: Int, done: Map[B, List[A]]) Map[B, List[A]] do
  if i == length(list) do
    return done
  end
  item = list[i]
  group_from(list, f, i + 1, maps.update(done, f(item), [item], group -> append(group, item)))
end

## Every item once, in the order in which they come first.
##
## \`\`\`swarm
## lists.unique([2, 1, 2, 3, 1])  # => [2, 1, 3]
## \`\`\`
pub fn unique[A](list: List[A]) List[A], do: maps.keys(maps.from(map(list, item -> (item, true))))

## The first item for which the function is true, if there is one.
##
## \`\`\`swarm
## [1, 2, 3] |> lists.find(n -> n > 1)  # => Some(2)
## \`\`\`
pub fn find[A](list: List[A], f: fn(A) Bool) Option[A] do
  for item in list do
    if f(item) do
      return Some(item)
    end
  end
  None
end

## Whether the function is true for at least one item. It stops at the first one.
##
## \`\`\`swarm
## [1, 2] |> lists.any(n -> n > 1)  # => true
## \`\`\`
pub fn any[A](list: List[A], f: fn(A) Bool) Bool do
  for item in list do
    if f(item) do
      return true
    end
  end
  false
end

## Whether the function is true for every item, which it is if there are none.
##
## \`\`\`swarm
## [1, 2] |> lists.all(n -> n > 1)  # => false
## \`\`\`
pub fn all[A](list: List[A], f: fn(A) Bool) Bool do
  for item in list do
    if not f(item) do
      return false
    end
  end
  true
end

## How many items there are for which the function is true.
##
## \`\`\`swarm
## [1, 2, 3] |> lists.count(n -> n > 1)  # => 2
## \`\`\`
pub fn count[A](list: List[A], f: fn(A) Bool) Int, do: reduce(list, 0, (sum, item) -> if f(item) do sum + 1 else sum end)

## The largest item, if there is one. Of equal ones it is the first.
##
## \`\`\`swarm
## lists.max([3, 9, 4])  # => Some(9)
## \`\`\`
pub fn max[A: Ord](list: List[A]) Option[A], do: max_by(list, item -> item)

## The smallest item, if there is one. Of equal ones it is the first.
##
## \`\`\`swarm
## lists.min([3, 9, 4])  # => Some(3)
## \`\`\`
pub fn min[A: Ord](list: List[A]) Option[A], do: min_by(list, item -> item)

## The item for which the function returns the most, if there is one. Of equal ones it is the first.
##
## \`\`\`swarm
## ["jam", "sugar", "tea"] |> lists.max_by(strings.length)  # => Some("sugar")
## \`\`\`
pub fn max_by[A, B: Ord](list: List[A], f: fn(A) B) Option[A], do: best(list, f, (a, b) -> a > b)

## The item for which the function returns the least, if there is one. Of equal ones it is the first.
##
## \`\`\`swarm
## ["sugar", "jam", "tea"] |> lists.min_by(strings.length)  # => Some("jam")
## \`\`\`
pub fn min_by[A, B: Ord](list: List[A], f: fn(A) B) Option[A], do: best(list, f, (a, b) -> a < b)

fn best[A, B](list: List[A], f: fn(A) B, is_better: fn(B, B) Bool) Option[A] do
  if is_empty(list) do
    return None
  end
  Some(best_from(list, f, is_better, 1, list[0], f(list[0])))
end

fn best_from[A, B](list: List[A], f: fn(A) B, is_better: fn(B, B) Bool, i: Int, item: A, value: B) A do
  if i == length(list) do
    return item
  end
  other = f(list[i])
  if is_better(other, value) do
    best_from(list, f, is_better, i + 1, list[i], other)
  else
    best_from(list, f, is_better, i + 1, item, value)
  end
end

## The items from one position up to another, which is not part of it. Positions outside count as
## the ends. Nothing is copied.
##
## \`\`\`swarm
## lists.slice(["a", "b", "c", "d"], 1, 3)  # => ["b", "c"]
## \`\`\`
pub extern fn slice[A](list: List[A], from: Int, to: Int) List[A]

## The first items, at most so many.
##
## \`\`\`swarm
## lists.take([1, 2, 3], 2)  # => [1, 2]
## \`\`\`
pub fn take[A](list: List[A], count: Int) List[A], do: slice(list, 0, count)

## What is left without the first items.
##
## \`\`\`swarm
## lists.drop([1, 2, 3], 2)  # => [3]
## \`\`\`
pub fn drop[A](list: List[A], count: Int) List[A], do: slice(list, count, length(list))

## Lists of so many items each. The last one can have fewer.
##
## \`\`\`swarm
## lists.chunk([1, 2, 3, 4, 5], 2)  # => [[1, 2], [3, 4], [5]]
## \`\`\`
pub fn chunk[A](list: List[A], size: Int) List[List[A]] do
  if size < 1 do
    panic("lists.chunk makes lists of at least 1 item, and not of #{size}")
  end
  chunk_from(list, size, 0, [])
end

fn chunk_from[A](list: List[A], size: Int, from: Int, done: List[List[A]]) List[List[A]] do
  if from >= length(list) do
    done
  else
    to = math.min(size, length(list) - from) + from
    chunk_from(list, size, to, append(done, slice(list, from, to)))
  end
end

## Combines all items into one value, starting with the second argument.
##
## \`\`\`swarm
## [1, 2, 3] |> lists.reduce(10, (sum, n) -> sum + n)  # => 16
## \`\`\`
pub fn reduce[A, B](list: List[A], first: B, f: fn(B, A) B) B, do: reduce_from(list, first, f, 0)

fn reduce_from[A, B](list: List[A], value: B, f: fn(B, A) B, i: Int) B do
  if i == length(list) do
    value
  else
    reduce_from(list, f(value, list[i]), f, i + 1)
  end
end

## Calls a function for every item.
pub fn for_each[A](list: List[A], f: fn(A)) do
  for item in list do
    f(item)
  end
end

## Pairs of a position and an item.
##
## \`\`\`swarm
## lists.enumerate(["a", "b"])  # => [(0, "a"), (1, "b")]
## \`\`\`
pub fn enumerate[A](list: List[A]) List[(Int, A)], do: enumerate_from(list, 0, [])

fn enumerate_from[A](list: List[A], i: Int, done: List[(Int, A)]) List[(Int, A)] do
  if i == length(list) do
    done
  else
    enumerate_from(list, i + 1, append(done, (i, list[i])))
  end
end

## Pairs of what stands at the same position in two lists. The shorter one says how many.
##
## \`\`\`swarm
## lists.zip(["tea", "jam"], [3, 5])  # => [("tea", 3), ("jam", 5)]
## \`\`\`
pub fn zip[A, B](list: List[A], other: List[B]) List[(A, B)] do
  zip_from(list, other, 0, math.min(length(list), length(other)), [])
end

fn zip_from[A, B](list: List[A], other: List[B], i: Int, count: Int, done: List[(A, B)]) List[(A, B)] do
  if i == count do
    done
  else
    zip_from(list, other, i + 1, count, append(done, (list[i], other[i])))
  end
end
`,

  log: `# What a program says about its work while it runs, for people and for other programs.
#
# \`\`\`swarm
# #| struct SlowAnswer do
# #|   url: String
# #|   took: Int
# #| end
# #| code = "abc"
# #| url = "/"
# log.info("link added", {"code": code})
# log.warn("slow answer", SlowAnswer(url:, took: 1_200))
# \`\`\`
#
# It goes to the error output, as text or, with \`LOG_FORMAT=json\`, as one line of JSON for each
# message. \`LOG_LEVEL\` says from where on it counts: \`debug\`, \`info\` (the usual), \`warn\` or
# \`error\`. With \`OTEL_EXPORTER_OTLP_ENDPOINT\` everything also goes to a collector of
# OpenTelemetry at that address.
#
# The message is always the same text, and what differs from time to time goes into the values.
# So a program can count and search them. They are a map, or a struct where they have different
# types.

## What only helps to find a mistake. Nobody sees it without \`LOG_LEVEL=debug\`.
pub extern fn debug(message: String)
pub extern fn debug[A](message: String, values: A)

## What happened, as planned.
pub extern fn info(message: String)
pub extern fn info[A](message: String, values: A)

## What is odd, while the program can go on.
pub extern fn warn(message: String)
pub extern fn warn[A](message: String, values: A)

## What did not work, and somebody should look at.
pub extern fn error(message: String)
pub extern fn error[A](message: String, values: A)
`,

  mail: `# Sends mail through a mail server, as every provider has one.
#
# \`\`\`swarm
# #| import html
# #| import mail
# #| import results
# fn welcome(name: String, email: String) Mail do
#   mail.Mail(
#     from: "Tea shop <shop@example.com>",
#     to: ["#{name} <#{email}>"],
#     subject: "Welcome, #{name}",
#     text: "Hello #{name}, good to have you here.",
#     html: Some(html"<p>Hello <b>#{name}</b>, good to have you here.</p>"),
#   )
# end
#
# fn main() do
#   through = results.unwrap(mail.from_url("smtp://shop:secret@mail.example.com"))
# #|   if false do
#   match mail.send(welcome("Ada", "ada@example.com"), through) do
#     Ok(_) -> io.print("sent")
#     Err(problem) -> io.print(problem)
#   end
# #|   end
# end
# \`\`\`
#
# - Nothing goes out without TLS, and the server has to prove who it is. Only a server on the same computer may
#   go without.
# - A line break in a name or a subject becomes a space, so nobody can add lines of their own to a mail.
# - It takes a moment and can fail, so mails for people are a job for the module \`jobs\`.

import bytes
import crypto
import http
import lists
import options
import regex
import results
import strings
import tcp
import time

## A mail. An address is \`ada@example.com\`, or \`Ada Lovelace <ada@example.com>\` with any name. Nobody sees who is
## in \`bcc\`. With \`text\` and \`html\`, whoever reads it sees the one that their program can show.
pub struct Mail do
  from: String
  to: List[String]
  subject: String
  text: String = ""
  html: Option[Html] = None
  attachments: List[Attachment] = []
  cc: List[String] = []
  bcc: List[String] = []
  reply_to: List[String] = []
  headers: List[(String, String)] = []
end

## A file in a mail. Without a \`kind\`, like \`application/pdf\`, its name says what it is.
pub struct Attachment do
  name: String
  data: Bytes
  kind: Option[String] = None
end

## Where mails go. \`mail.from_url\` makes one. It has \`timeout\` milliseconds for each answer, and
## \`certificates\` is a file with those to trust instead of those that everybody trusts.
pub struct MailServer do
  host: String
  port: Int = 587
  user: String = ""
  password: String = ""
  security: Security = StartTls
  certificates: Option[String] = None
  timeout: Int = 60_000
end

## \`StartTls\` begins without TLS and goes on with it before anything is said, mostly at port 587. \`Tls\` has it from
## the start, at port 465. With \`Unprotected\` everybody on the way can read the mails and the password.
pub type Security = StartTls | Tls | Unprotected

## Why a mail was not sent. After \`Refused\` it will not be better the next time, for example because there is no such
## address. After \`NotNow\` it can work later.
pub type Unsent = Refused(reason: String) | NotNow(reason: String)

# What the server says: a number, and the lines behind it.
struct Reply do
  code: Int
  lines: List[String]
end

## A mail server from an address: \`smtp://user:password@mail.example.com:587\`, or with \`smtps://\` for TLS from the
## start. Special characters in the password are written like in every address, as \`http.encode\` does it. With
## \`smtp://localhost\` there is no TLS, as for a server that only shows mails while you work on a program.
pub fn from_url(url: String) Result[MailServer, String] do
  shape = r"^(smtps?)://(?:([^:@/]*)(?::([^@/]*))?@)?(\\[[0-9a-fA-F:.]+\\]|[^:@/\\[\\]\\s]+)(?::(\\d{1,5}))?/?$"
  # The reason has no password in it.
  found = regex.find(url, shape) |> options.ok_or("the address of a mail server looks like \`smtp://user:password@mail.example.com:587\`")?
  part = n -> lists.get(found.groups, n) |> options.unwrap_or(None) |> options.unwrap_or("")
  host = part(3) |> strings.replace("[", "") |> strings.replace("]", "")
  is_tls = part(0) == "smtps"
  security = match lists.contains(["localhost", "127.0.0.1", "::1"], host) do
    _ when is_tls -> Tls
    true -> Unprotected
    false -> StartTls
  end
  port = strings.parse_int(part(4)) |> options.unwrap_or(if is_tls do 465 else 587 end)
  Ok(MailServer(host:, port:, user: http.decode(part(1)), password: http.decode(part(2)), security:))
end

## Sends a mail. When it is \`Ok\`, the server has it and takes care of the rest. If it refuses one of the addresses,
## nobody gets the mail.
pub fn send(mail: Mail, through: MailServer) Result[Void, Unsent] do
  data = to_bytes(mail) |> refused?
  from = email_of(mail.from) |> refused?
  to = mail.to + mail.cc + mail.bcc |> lists.map(email_of) |> results.all |> refused?
  if to == [] do
    return Err(Refused("this mail is for nobody: \`to\`, \`cc\` and \`bcc\` are empty"))
  end
  connection = tcp.open(through.host, through.port) |> not_now?
  defer cast Close on connection
  offers = begin(connection, through)?
  if size_limit(offers) > 0 and bytes.length(data) > size_limit(offers) do
    return Err(Refused("this mail has #{bytes.length(data)} bytes, and #{through.host} takes #{size_limit(offers)}"))
  end
  log_in(connection, through, offers)?
  ask(connection, through, "MAIL FROM:<#{from}>", 250)?
  for one in to do
    ask(connection, through, "RCPT TO:<#{one}>", 250)?
  end
  ask(connection, through, "DATA", 354)?
  write(connection, through, data)?
  ask(connection, through, "\\r\\n.", 250)?
  # It has the mail, so whatever happens to the goodbye does not matter.
  _ = write(connection, through, b"QUIT\\r\\n")
  Ok()
end

fn refused[A](result: Result[A, String]) Result[A, Unsent], do: results.map_err(result, reason -> Refused(reason))
fn not_now[A](result: Result[A, String]) Result[A, Unsent], do: results.map_err(result, reason -> NotNow(reason))

# Up to where both sides know each other, with what the server can do.
fn begin(connection: Address[OpenConnection], through: MailServer) Result[List[String], Unsent] do
  if through.security == Tls do
    secure(connection, through)?
  end
  hear(connection, through, "", 220)?
  offers = greet(connection, through)?
  if through.security != StartTls do
    return Ok(offers)
  end
  if not lists.contains(offers, "STARTTLS") do
    # Somebody in between could have taken it out, so there is no way around it.
    return Err(NotNow("#{through.host} does not offer TLS, and without it nothing is sent"))
  end
  ask(connection, through, "STARTTLS", 220)?
  secure(connection, through)?
  # What it said before could be from anybody.
  greet(connection, through)
end

fn secure(connection: Address[OpenConnection], through: MailServer) Result[Void, Unsent] do
  match through.certificates do
    Some(file) -> call Secure(through.host, file) on connection within through.timeout
    None -> call Secure(through.host) on connection within through.timeout
  end |> not_now
end

fn greet(connection: Address[OpenConnection], through: MailServer) Result[List[String], Unsent] do
  answer = ask(connection, through, "EHLO localhost", 250)?
  Ok(lists.map(answer.lines, line -> strings.upper(strings.trim(line))))
end

fn size_limit(offers: List[String]) Int do
  lists.find(offers, line -> strings.starts_with(line, "SIZE ")) |> options.unwrap_or("") |> strings.replace("SIZE ", "") |> strings.parse_int |> options.unwrap_or(0)
end

fn log_in(connection: Address[OpenConnection], through: MailServer, offers: List[String]) Result[Void, Unsent] do
  if through.user == "" do
    return Ok()
  end
  ways = lists.find(offers, line -> strings.starts_with(line, "AUTH ")) |> options.unwrap_or("") |> strings.split(" ")
  base64 = text -> bytes.to_base64(strings.bytes(text))
  # Its answers say nothing about the password.
  if lists.contains(ways, "PLAIN") do
    ask(connection, through, "AUTH PLAIN #{base64("\\0#{through.user}\\0#{through.password}")}", 235)?
  elsif lists.contains(ways, "LOGIN") do
    ask(connection, through, "AUTH LOGIN", 334)?
    ask(connection, through, base64(through.user), 334)?
    ask(connection, through, base64(through.password), 235)?
  else
    return Err(NotNow("#{through.host} offers no way to log in that swarm knows: PLAIN or LOGIN"))
  end
  Ok()
end

fn ask(connection: Address[OpenConnection], through: MailServer, line: String, wanted: Int) Result[Reply, Unsent] do
  write(connection, through, strings.bytes(line + "\\r\\n"))?
  hear(connection, through, strings.trim(line), wanted)
end

fn write(connection: Address[OpenConnection], through: MailServer, data: Bytes) Result[Void, Unsent] do
  # In pieces, so the time is for each of them.
  if bytes.length(data) > PIECE do
    call Write(bytes.slice(data, 0, PIECE)) on connection within through.timeout |> not_now?
    write(connection, through, bytes.slice(data, PIECE, bytes.length(data)))
  else
    call Write(data) on connection within through.timeout |> not_now
  end
end

PIECE = 65_536

fn hear(connection: Address[OpenConnection], through: MailServer, line: String, wanted: Int) Result[Reply, Unsent] do
  answer = read(connection, through, b"")?
  if answer.code == wanted or wanted == 250 and answer.code == 251 do
    return Ok(answer)
  end
  # Not all of the line, as it can be a secret.
  about = strings.split(line, " ")[0]
  what = match about do
    "MAIL" -> "the sender"
    "RCPT" -> regex.replace(line, r"^RCPT TO:<|>\\s*$", "")
    "DATA" -> "the mail"
    "." -> "the mail"
    "" -> "the connection"
    "EHLO" -> "the greeting"
    "STARTTLS" -> "TLS"
    _ -> "the log in"
  end
  reason = "#{through.host} refused #{what}: #{answer.code} #{lists.join(answer.lines, " ")}"
  # Without a log in, or with a wrong one, the mail is not the reason.
  is_about_mail = lists.contains(["MAIL", "RCPT", "DATA", "."], about) and answer.code != 530
  Err(if is_about_mail and answer.code >= 500 do Refused(reason) else NotNow(reason) end)
end

# A reply is over with the first line that has no \`-\` behind its number.
fn read(connection: Address[OpenConnection], through: MailServer, before: Bytes) Result[Reply, Unsent] do
  if bytes.length(before) > PIECE do
    return Err(NotNow("#{through.host} says too much"))
  end
  data = match call Read(through.timeout) on connection within time.infinity |> not_now? do
    Some(more) -> before + more
    None -> return Err(NotNow("#{through.host} closed the connection"))
  end
  text = strings.from_bytes(data) |> results.unwrap_or("")
  lines = strings.split(text, "\\n") |> lists.map(strings.trim_end)
  whole = lists.take(lines, lists.length(lines) - 1)
  match lists.find(whole, line -> not regex.contains(line, r"^\\d{3}-")) do
    None -> read(connection, through, data)
    Some(last) when last == options.unwrap(lists.last(whole)) and lists.last(lines) == Some("") and regex.contains(last, r"^\\d{3}( |$)") -> do
      code = regex.find(last, r"^\\d{3}") |> options.unwrap
      said = lists.map(whole, line -> regex.replace(line, r"^\\d{3}[- ]?", ""))
      Ok(Reply(code: options.unwrap(strings.parse_int(code.text)), lines: said))
    end
    # Whoever says more than it was asked could be somebody in between, before TLS begins.
    Some(_) -> Err(NotNow("#{through.host} does not talk like a mail server"))
  end
end

## A mail as it goes to the server, or into a file that ends with \`.eml\`. Whoever is in \`bcc\` is not in there.
pub fn to_bytes(mail: Mail) Result[Bytes, String] do
  from = email_of(mail.from)?
  people = [("From", [mail.from]), ("To", mail.to), ("Cc", mail.cc), ("Reply-To", mail.reply_to)]
    |> lists.filter((_, all) -> all != [])
    |> lists.map((name, all) -> addressed(name, all))
    |> results.all?
  lists.map(mail.bcc, email_of) |> results.all?
  more = lists.map(mail.headers, (name, value) -> header(name, value)) |> results.all?
  files = lists.map(mail.attachments, attached) |> results.all?
  domain = strings.split(from, "@") |> lists.last |> options.unwrap
  head = people + [
    "Subject: #{encoded(mail.subject)}",
    "Date: #{written(time.now())}",
    "Message-ID: <#{crypto.token()}@#{domain}>",
    "MIME-Version: 1.0",
  ] + more
  body = match mail.html do
    None -> text_part("plain", mail.text)
    Some(page) when mail.text == "" -> text_part("html", page.value)
    Some(page) -> several("alternative", [text_part("plain", mail.text), text_part("html", page.value)])
  end
  all = if files == [] do body else several("mixed", [body] + files) end
  Ok(strings.bytes(lists.join(head + [all], "\\r\\n")))
end

fn text_part(kind: String, text: String) String do
  # Everything is base64, so no line is too long, and none can be mistaken for the end of the mail.
  "Content-Type: text/#{kind}; charset=utf-8\\r\\nContent-Transfer-Encoding: base64\\r\\n\\r\\n#{in_lines(strings.bytes(text))}"
end

fn several(kind: String, parts: List[String]) String do
  # The \`=\` is in no base64 but at its end.
  edge = "=_#{crypto.token()}"
  inside = lists.map(parts, part -> "--#{edge}\\r\\n#{part}\\r\\n") |> lists.join("")
  "Content-Type: multipart/#{kind}; boundary=\\"#{edge}\\"\\r\\n\\r\\n#{inside}--#{edge}--"
end

fn attached(file: Attachment) Result[String, String] do
  kind = options.unwrap_or(file.kind, strings.split(http.kind_of(file.name), ";")[0])
  if not regex.matches(kind, r"[\\w.+-]+/[\\w.+-]+") do
    return Err("\`#{clean(kind)}\` is no kind of a file, like \`application/pdf\`")
  end
  name = clean(file.name)
  # Old programs only know the first one.
  plain = regex.replace(name, r"[^ !\\x23-\\x5b\\x5d-\\x7e]", "_")
  names = "filename=\\"#{plain}\\"" + if plain == name do "" else ";\\r\\n filename*=UTF-8''#{http.encode(name)}" end
  Ok("Content-Type: #{kind}\\r\\nContent-Transfer-Encoding: base64\\r\\nContent-Disposition: attachment;\\r\\n #{names}\\r\\n\\r\\n#{in_lines(file.data)}")
end

fn in_lines(data: Bytes) String do
  lists.map(1..(bytes.length(data) + 56) / 57, i -> bytes.to_base64(bytes.slice(data, (i - 1) * 57, i * 57))) |> lists.join("\\r\\n")
end

OWN = ["from", "to", "cc", "bcc", "reply-to", "subject", "date", "message-id", "mime-version"]

fn header(name: String, value: String) Result[String, String] do
  if not regex.matches(name, "[A-Za-z][A-Za-z0-9-]{0,70}") do
    return Err("\`#{clean(name)}\` is no name of a header")
  end
  if lists.contains(OWN, strings.lower(name)) or strings.starts_with(strings.lower(name), "content-") do
    return Err("the header \`#{name}\` is made from the fields of a \`Mail\`")
  end
  value = clean(value)
  if strings.length(value) > 900 do
    return Err("the header \`#{name}\` is too long for a mail")
  end
  # Some of them have addresses in them, which nothing may cut.
  Ok("#{name}: #{if is_plain(value) do value else encoded(value) end}")
end

fn addressed(name: String, all: List[String]) Result[String, String] do
  Ok("#{name}: #{lists.map(all, address) |> results.all? |> lists.join(",\\r\\n ")}")
end

fn address(text: String) Result[String, String] do
  email = email_of(text)?
  name = regex.replace(text, r"<[^<>]*>\\s*$", "") |> clean |> strings.trim
  if name == "" or name == email do
    Ok("<#{email}>")
  elsif is_plain(name) and strings.length(name) < 60 do
    Ok("\\"#{name |> strings.replace("\\\\", "\\\\\\\\") |> strings.replace("\\"", "\\\\\\"")}\\" <#{email}>")
  else
    Ok("#{encoded(name)}\\r\\n <#{email}>")
  end
end

# What stands in the last \`<...>\`, or all of it.
fn email_of(text: String) Result[String, String] do
  email = match regex.find(text, r"<([^<>]*)>\\s*$") do
    Some(found) -> found.groups[0] |> options.unwrap_or("")
    None -> strings.trim(text)
  end
  if regex.matches(email, r"[A-Za-z0-9!#$%&'*+/=?^_\`{|}~.-]{1,64}@[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)*") and strings.length(email) <= 254 do
    Ok(email)
  else
    Err("\`#{clean(text)}\` is no address for a mail, like \`ada@example.com\` or \`Ada <ada@example.com>\`")
  end
end

fn clean(text: String) String, do: regex.replace(text, r"[\\x00-\\x1f\\x7f]+", " ")
fn is_plain(text: String) Bool, do: regex.matches(text, r"[ -~]*") and not strings.contains(text, "=?")

# Text for a header, where only letters of English can stand. The others go in pieces that are short enough.
fn encoded(text: String) String do
  text = clean(text)
  if is_plain(text) and strings.length(text) < 70 do
    return text
  end
  # Eleven characters have at most 44 bytes, and a word may have 45.
  strings.chars(text)
    |> lists.chunk(11)
    |> lists.map(some -> "=?UTF-8?B?#{bytes.to_base64(strings.bytes(lists.join(some, "")))}?=")
    |> lists.join("\\r\\n ")
end

DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

fn two(n: Int) String, do: strings.pad_start("#{n}", 2, "0")

fn written(moment: Int) String do
  date = time.date(moment)
  clock = lists.map([date.hour, date.minute, date.second], two) |> lists.join(":")
  "#{DAYS[time.weekday(moment) - 1]}, #{two(date.day)} #{MONTHS[date.month - 1]} #{date.year} #{clock} +0000"
end
`,

  maps: `# Values that are found by a key. A map never changes: \`put\` gives a new one.

## A map made from a list of pairs.
##
## \`\`\`swarm
## maps.from([("a", 1), ("b", 2)])  # => {"a": 1, "b": 2}
## \`\`\`
pub fn from[K, V](pairs: List[(K, V)]) Map[K, V], do: add_from(pairs, 0, {})

fn add_from[K, V](pairs: List[(K, V)], i: Int, done: Map[K, V]) Map[K, V] do
  if i == lists.length(pairs) do
    done
  else
    key, value = pairs[i]
    add_from(pairs, i + 1, put(done, key, value))
  end
end

## How many entries there are.
pub extern fn length[K, V](map: Map[K, V]) Int

## Whether there are no entries.
pub extern fn is_empty[K, V](map: Map[K, V]) Bool

## The value at a key, if there is one.
##
## \`\`\`swarm
## maps.get({"a": 1}, "b")  # => None
## \`\`\`
pub extern fn get[K, V](map: Map[K, V], key: K) Option[V]

## A new map with one entry added or replaced.
##
## \`\`\`swarm
## maps.put({"a": 1}, "b", 2)  # => {"a": 1, "b": 2}
## \`\`\`
pub extern fn put[K, V](map: Map[K, V], key: K, value: V) Map[K, V]

## A new map in which one entry is worked out from what it was. If the key is not there, it gets the
## first value.
##
## \`\`\`swarm
## {"tea": 1} |> maps.update("tea", 1, n -> n + 1)  # => {"tea": 2}
## {"tea": 1} |> maps.update("jam", 1, n -> n + 1)  # => {"tea": 1, "jam": 1}
## \`\`\`
pub fn update[K, V](map: Map[K, V], key: K, first: V, f: fn(V) V) Map[K, V] do
  match get(map, key) do
    # The first value stands there meanwhile. So nobody else holds the old one, and a list or map in there can change
    # in place.
    Some(value) -> put(put(map, key, first), key, f(value))
    None -> put(map, key, first)
  end
end

## A new map without this key.
##
## \`\`\`swarm
## maps.remove({"a": 1, "b": 2}, "a")  # => {"b": 2}
## \`\`\`
pub extern fn remove[K, V](map: Map[K, V], key: K) Map[K, V]

## Whether the key is there.
##
## \`\`\`swarm
## maps.has_key({"a": 1}, "a")  # => true
## \`\`\`
pub extern fn has_key[K, V](map: Map[K, V], key: K) Bool

## All keys, in the order they were added.
##
## \`\`\`swarm
## maps.keys({"a": 1, "b": 2})  # => ["a", "b"]
## \`\`\`
pub extern fn keys[K, V](map: Map[K, V]) List[K]

## All values, in the same order.
##
## \`\`\`swarm
## maps.values({"a": 1, "b": 2})  # => [1, 2]
## \`\`\`
pub extern fn values[K, V](map: Map[K, V]) List[V]

## All entries as pairs, in the same order. \`maps.from\` makes a map of them again.
##
## \`\`\`swarm
## maps.entries({"a": 1, "b": 2})  # => [("a", 1), ("b", 2)]
## \`\`\`
pub fn entries[K, V](map: Map[K, V]) List[(K, V)], do: lists.zip(keys(map), values(map))

## A new map with all entries of both. If both have a key, the value of the second one counts.
##
## \`\`\`swarm
## maps.merge({"port": 80, "size": 1}, {"port": 8080})  # => {"port": 8080, "size": 1}
## \`\`\`
pub fn merge[K, V](map: Map[K, V], other: Map[K, V]) Map[K, V], do: add_from(entries(other), 0, map)

## Applies a function to every value. The keys stay.
##
## \`\`\`swarm
## maps.map_values({"tea": 3, "jam": 5}, n -> n * 2)  # => {"tea": 6, "jam": 10}
## \`\`\`
pub fn map_values[K, V, W](map: Map[K, V], f: fn(V) W) Map[K, W], do: from(lists.zip(keys(map), lists.map(values(map), f)))

## Keeps the entries for which the function is true. It gets the key and the value.
##
## \`\`\`swarm
## maps.filter({"tea": 3, "jam": 0}, (_, n) -> n > 0)  # => {"tea": 3}
## \`\`\`
pub fn filter[K, V](map: Map[K, V], f: fn(K, V) Bool) Map[K, V] do
  from(lists.filter(entries(map), (key, value) -> f(key, value)))
end
`,

  math: `# Numbers: converting, rounding and comparing them.

## The same number with a decimal point.
##
## \`\`\`swarm
## math.to_float(3)  # => 3.0
## \`\`\`
pub extern fn to_float[A: Num](number: A) Float

## Drops everything after the decimal point.
##
## \`\`\`swarm
## math.to_int(2.7)  # => 2
## \`\`\`
pub extern fn to_int[A: Num](number: A) Int

## The nearest whole number.
##
## \`\`\`swarm
## math.round(2.7)  # => 3
## \`\`\`
pub extern fn round[A: Num](number: A) Int

## The square root.
##
## \`\`\`swarm
## math.sqrt(9.0)  # => 3.0
## \`\`\`
pub extern fn sqrt(number: Float) Float

## A number without its sign.
##
## \`\`\`swarm
## math.abs(-3)  # => 3
## \`\`\`
pub extern fn abs[A: Num](number: A) A

## The smaller of two values.
##
## \`\`\`swarm
## math.min(3, 5)  # => 3
## \`\`\`
pub extern fn min[A: Ord](a: A, b: A) A

## The larger of two values.
##
## \`\`\`swarm
## math.max(3, 5)  # => 5
## \`\`\`
pub extern fn max[A: Ord](a: A, b: A) A
`,

  metrics: `# Numbers about a program while it runs: how often something happened, how much there is, and how
# long it takes.
#
# \`\`\`swarm
# metrics.count("orders")
# metrics.count("orders.items", 3, {"shop": "berlin"})
# metrics.gauge("temperature", 21.5)
# metrics.record("order.price", 12.5)
# \`\`\`
#
# swarm itself counts actors, messages, crashes, memory, and requests to and from other servers.
# With \`OTEL_EXPORTER_OTLP_ENDPOINT\` all of it goes to a collector of OpenTelemetry once a
# minute, and \`metrics.text\` gives it to Prometheus.
#
# The last argument, a map or a struct, sorts a number into groups. Each group takes memory, so
# there should be few: the kind of an order, and never its number. After 2,000 of them, the others
# are counted together.

## Counts that something happened.
pub fn count(name: String), do: add(no_labels(), name, 1)

## Counts several at once. The sum only ever goes up.
pub fn count(name: String, amount: Int), do: add(no_labels(), name, amount)

## Counts in a group, like \`{"kind": "new"}\`.
pub fn count[A](name: String, amount: Int, labels: A), do: add(labels, name, amount)

## Says how much there is now, which can go up and down.
pub fn gauge(name: String, value: Float), do: set(no_labels(), name, value)

## Says how much there is now in a group.
pub fn gauge[A](name: String, value: Float, labels: A), do: set(labels, name, value)

## Keeps how large something was, so it shows what is usual and what is rare: how many of them were
## below 0.1, 0.2, 0.5, 1 and so on, from 0.001 to 10,000.
pub fn record(name: String, value: Float), do: keep(no_labels(), name, value)

## Keeps how large something was in a group.
pub fn record[A](name: String, value: Float, labels: A), do: keep(labels, name, value)

## Runs a function, and records how many seconds it took.
pub fn time[A](name: String, work: fn() A) A, do: time(name, no_labels(), work)

## Runs a function, and records in a group how many seconds it took.
pub fn time[A, B](name: String, labels: B, work: fn() A) A do
  start = clock()
  defer keep(labels, name, clock() - start)
  work()
end

## All numbers as Prometheus reads them. A program decides itself where they are, and who may
## see them: \`fn route(Request(path: ["metrics"], ..)), do: http.text(metrics.text())\`.
pub extern fn text() String

extern fn add[A](labels: A, name: String, amount: Int)
extern fn set[A](labels: A, name: String, value: Float)
extern fn keep[A](labels: A, name: String, value: Float)
extern fn clock() Float

fn no_labels() Map[String, String], do: {}
`,

  openapi: `# Describes what a program answers, for people and for tools that make clients, as OpenAPI 3.1. Every operation has
# examples, and these say the rest: which fields there are, their types, their rules from \`validations\`, and
# the \`##\` texts above them.
#
# \`\`\`swarm
# #| import http
# #| import openapi
# #| import strings
# struct Tea do
#   ## As it stands on the box.
#   name: String
#   @validations.Min(Fixed(1))
#   grams: Int = 100
# end
#
# ASSAM = Tea(name: "Assam")
#
# API = openapi.Api(name: "Tea shop", version: "1", operations: [
#   openapi.Operation(method: "GET", path: "/teas", does: "All teas", answers: [openapi.gives_json(200, "the teas", [ASSAM])]),
#   openapi.Operation(
#     method: "GET",
#     path: "/teas/{id}",
#     does: "One tea",
#     parameters: [openapi.in_path("id", 7, "its number")],
#     answers: [openapi.gives_json(200, "the tea", ASSAM), openapi.gives_nothing(404, "there is no such tea")],
#   ),
# ])
#
# fn route(request: Request) Response
# fn route(Request(method: "GET", path: ["teas"], ..)), do: http.json([ASSAM])
# fn route(Request(method: "GET", path: ["teas", "7"], ..)), do: http.json(ASSAM)
# fn route(Request(method: "GET", path: ["openapi.json"], ..)), do: http.json(openapi.document(API))
# fn route(_), do: http.status(404)
#
# #| fn main() do
# io.print(openapi.check(API, route))      # => []
# #| end
# \`\`\`
#
# \`openapi.check\` asks the route for every operation, with the examples, and says where it does something else. So
# a test keeps the description true.

import bytes
import http
import json
import lists
import maps
import options
import regex
import results
import strings

## All that a program answers. \`servers\` are the addresses where it runs, and \`about\` is for people, in Markdown.
pub struct Api do
  name: String
  version: String
  operations: List[Operation]
  about: String = ""
  servers: List[String] = []
  login: Option[Login] = None
end

## How whoever asks says who they are: with \`authorization: Bearer ...\`, or with a secret in a cookie or a header of
## this name.
pub type Login = Bearer | InCookie(name: String) | InHeader(name: String)

## One thing that somebody can ask for. \`does\` says it in a few words, and \`about\` in many. In the path
## \`{id}\` stands for a parameter. The first of the answers is what the examples get. Operations with the same
## \`group\` stand together. Whoever \`is_open\` needs no login.
pub struct Operation do
  method: String
  path: String
  does: String
  answers: List[Answer]
  parameters: List[Parameter] = []
  takes: Option[Body] = None
  about: String = ""
  group: String = ""
  is_open: Bool = false
end

## A part of the path, of what stands behind the \`?\`, or a header. \`openapi.in_path\`, \`openapi.in_query\` and
## \`openapi.in_header\` make one.
pub struct Parameter do
  place: String
  name: String
  means: String
  example: Json
  schema: Json
end

## What a request brings along, from \`openapi.takes_json\` or \`openapi.takes_form\`.
pub struct Body do
  kind: String
  text: String
  example: Json
  schema: Json
end

## A status, what it means, and what comes with it.
pub struct Answer do
  status: Int
  means: String
  kind: String
  example: Json = Null
  schema: Json = Object({})
  fits: fn(String) Bool = _ -> true
end

# What a type is in JSON, with the types that it needs.
extern fn schema[A](example: A) String

fn schema_of[A](example: A) Json, do: json.parse(schema(example)) |> results.unwrap

## A part of the path: \`openapi.in_path("id", 7, "the number of the tea")\` for \`/teas/{id}\`.
pub fn in_path[A](name: String, example: A, means: String) Parameter do
  Parameter(place: "path", name:, means:, example: json.from(example), schema: schema_of(example))
end

## Something behind the \`?\` of an address, which can be left out.
pub fn in_query[A](name: String, example: A, means: String) Parameter do
  Parameter(place: "query", name:, means:, example: json.from(example), schema: schema_of(example))
end

## A header of a request, which can be left out.
pub fn in_header[A](name: String, example: A, means: String) Parameter do
  Parameter(place: "header", name:, means:, example: json.from(example), schema: schema_of(example))
end

## A body in JSON, like this one.
pub fn takes_json[A](example: A) Option[Body] do
  Some(Body(kind: "application/json", text: json.write(example), example: json.from(example), schema: schema_of(example)))
end

## The form of a page, with fields like these.
pub fn takes_form[A](example: A) Option[Body] do
  fields = match json.from(example) do
    Object(fields) -> maps.entries(fields) |> lists.flat_map((name, value) -> match value do
      Null -> []
      Flag(false) -> []
      Flag(true) -> [(name, "on")]
      Array(items) -> lists.map(items, item -> (name, plain(item)))
      other -> [(name, plain(other))]
    end)
    _ -> []
  end
  text = lists.map(fields, (name, value) -> "#{http.encode(name)}=#{http.encode(value)}") |> lists.join("&")
  Some(Body(kind: "application/x-www-form-urlencoded", text:, example: json.from(example), schema: schema_of(example)))
end

## An answer in JSON, like this one: \`openapi.gives_json(200, "the user", ADA)\`.
pub fn gives_json[A](status: Int, means: String, example: A) Answer do
  Answer(
    status:,
    means:,
    kind: "application/json",
    example: json.from(example),
    schema: schema_of(example),
    fits: text -> is_like(example, text),
  )
end

## An answer that is a text.
pub fn gives_text(status: Int, means: String) Answer, do: gives_other(status, means, "text/plain")

## An answer that is a page.
pub fn gives_html(status: Int, means: String) Answer, do: gives_other(status, means, "text/html")

## An answer of any other kind, like \`image/png\`.
pub fn gives_other(status: Int, means: String, kind: String) Answer do
  Answer(status:, means:, kind:, schema: Object({"type": Text("string")}))
end

## An answer whose body says nothing that is worth reading, like a 204, or a 404 from \`http.status\`.
pub fn gives_nothing(status: Int, means: String) Answer, do: Answer(status:, means:, kind: "")

# Whether a text can be read into the type of the example, and has nothing more or less than that.
fn is_like[A](_: A, text: String) Bool do
  value: Result[A, String] = json.read(text)
  match value do
    Ok(value) -> Ok(json.from(value)) == json.parse(text)
    Err(_) -> false
  end
end

fn plain(value: Json) String do
  match value do
    Text(text) -> text
    other -> json.write(other)
  end
end

## The description as JSON, for \`http.json\`.
pub fn document(api: Api) Json do
  paths = lists.reduce(api.operations, {}, (all, one) -> do
    new = (strings.lower(one.method), described(one, api.login))
    maps.update(all, one.path, [new], found -> lists.append(found, new))
  end)
  info = {"title": Text(api.name), "version": Text(api.version)} |> with_text("description", api.about)
  schemas = lists.reduce(api.operations, {}, (all, one) -> maps.merge(all, parts_of(one)))
  components = {"schemas": Object(schemas)}
    |> maps.merge(options.map(api.login, login -> {"securitySchemes": Object({"login": scheme(login)})}) |> options.unwrap_or({}))
  servers = lists.map(api.servers, url -> Object({"url": Text(url)}))
  Object(
    maps.from([("openapi", Text("3.1.0")), ("info", Object(info))]
      + if servers == [] do [] else [("servers", Array(servers))] end
      + [("paths", Object(maps.map_values(paths, of_path -> Object(maps.from(of_path))))), ("components", Object(components))]),
  )
end

fn described(one: Operation, login: Option[Login]) Json do
  name = regex.replace("#{strings.lower(one.method)}#{one.path}", "[^A-Za-z0-9]+", "_") |> regex.replace("_$", "")
  first = {"operationId": Text(name), "summary": Text(one.does)} |> with_text("description", one.about)
  parameters = lists.map(one.parameters, parameter)
  answers = maps.from(lists.map(one.answers, answer -> ("#{answer.status}", answered(answer))))
  Object(
    maps.from(maps.entries(first)
      + if one.group == "" do [] else [("tags", Array([Text(one.group)]))] end
      + if parameters == [] do [] else [("parameters", Array(parameters))] end
      + match one.takes do
      Some(body) -> [("requestBody", Object({"required": Flag(true), "content": content(body.kind, body.schema, body.example)}))]
      None -> []
    end
      + [("responses", Object(answers))]
      + match login do
      None -> []
      Some(_) -> [("security", Array(if one.is_open do [] else [Object({"login": Array([])})] end))]
    end),
  )
end

fn parameter(one: Parameter) Json do
  Object({
    "name": Text(one.name),
    "in": Text(one.place),
    "description": Text(one.means),
    "required": Flag(one.place == "path"),
    "schema": only_schema(one.schema),
    "example": one.example,
  })
end

fn answered(one: Answer) Json do
  body = if one.kind == "" do {} else {"content": content(one.kind, one.schema, one.example)} end
  Object(maps.merge({"description": Text(one.means)}, body))
end

fn content(kind: String, schema: Json, example: Json) Json do
  inside = {"schema": only_schema(schema)}
  Object({kind: Object(if example == Null do inside else maps.put(inside, "example", example) end)})
end

fn scheme(login: Login) Json
fn scheme(Bearer), do: Object({"type": Text("http"), "scheme": Text("bearer")})
fn scheme(InCookie(name)), do: Object({"type": Text("apiKey"), "in": Text("cookie"), "name": Text(name)})
fn scheme(InHeader(name)), do: Object({"type": Text("apiKey"), "in": Text("header"), "name": Text(name)})

fn with_text(fields: Map[String, Json], name: String, text: String) Map[String, Json] do
  if text == "" do fields else maps.put(fields, name, Text(text)) end
end

fn only_schema(all: Json) Json, do: json.get(all, "schema") |> options.unwrap_or(all)

fn parts_of(one: Operation) Map[String, Json] do
  all = lists.map(one.parameters, p -> p.schema) + lists.map(one.answers, a -> a.schema) + match one.takes do
    Some(body) -> [body.schema]
    None -> []
  end
  lists.reduce(all, {}, (found, schema) -> match json.get(schema, "parts") do
    Some(Object(parts)) -> maps.merge(found, parts)
    _ -> found
  end)
end

## Asks a route for every operation, one after the other, with the examples of its parameters and its body. Each one
## has to give the first of its answers: the status, the kind, and in JSON exactly the fields of the example. What is
## not so comes as a text for people, so a test is \`assert.equal(openapi.check(API, route), [])\`. What the examples need
## has to be there before, like a user with that number, or a function around the route that logs in.
##
## Whatever the route answers and the description leaves out is not found, because nobody but the route knows of it.
pub fn check(api: Api, route: fn(Request) Response) List[String] do
  lists.enumerate(api.operations) |> lists.flat_map((at, one) -> do
    before = lists.take(api.operations, at)
    is_twice = lists.any(before, other -> other.method == one.method and other.path == one.path)
    wrong = if is_twice do ["it is there twice"] else problems(one, route) end
    lists.map(wrong, problem -> "#{one.method} #{one.path}: #{problem}")
  end)
end

fn problems(one: Operation, route: fn(Request) Response) List[String] do
  given = lists.filter(one.parameters, p -> p.place == "path") |> lists.map(p -> "{#{p.name}}")
  wanted = regex.find_all(one.path, r"\\{[^{}]*\\}") |> lists.map(found -> found.text)
  if lists.sort(given) != lists.sort(wanted) do
    return ["the parameters in the path are #{wanted}, and \`in_path\` has #{given}"]
  end
  match lists.first(one.answers) do
    None -> ["it has no answer"]
    Some(answer) -> differences(route(request_of(one)), answer)
  end
end

fn request_of(one: Operation) Request do
  pairs = place -> one.parameters |> lists.filter(p -> p.place == place) |> lists.map(p -> (p.name, plain(p.example)))
  path = lists.reduce(pairs("path"), one.path, (path, (name, value)) -> strings.replace(path, "{#{name}}", http.encode(value)))
  headers = maps.from([("host", "localhost")] + lists.map(pairs("header"), (name, value) -> (strings.lower(name), value)))
  kind = one.takes |> options.map(body -> body.kind) |> options.unwrap_or("")
  text = one.takes |> options.map(body -> body.text) |> options.unwrap_or("")
  http.Request(
    method: one.method,
    path: strings.split(path, "/") |> lists.filter(part -> part != "") |> lists.map(http.decode),
    query: maps.from(pairs("query")),
    headers: if kind == "" do headers else maps.put(headers, "content-type", kind) end,
    body: http.Here(strings.bytes(text)),
    peer: "127.0.0.1:1",
    target: path,
  )
end

fn differences(got: Response, answer: Answer) List[String] do
  if got.status != answer.status do
    said = strings.from_bytes(bytes.slice(got.body, 0, 200)) |> results.unwrap_or("")
    return ["the status is #{got.status} and not #{answer.status}, with \`#{said}\`"]
  end
  if answer.kind == "" do
    return []
  end
  kind = lists.find(got.headers, (name, _) -> strings.lower(name) == "content-type")
    |> options.map((_, value) -> strings.split(value, ";")[0])
    # A server says this if nobody else says anything.
    |> options.unwrap_or("text/plain")
  if kind != answer.kind do
    ["it is \`#{kind}\` and not \`#{answer.kind}\`"]
  elsif not (answer.fits)(strings.from_bytes(got.body) |> results.unwrap_or("")) do
    said = strings.from_bytes(got.body) |> results.unwrap_or("")
    ["it does not have the fields of the example \`#{json.write(answer.example)}\`: \`#{said}\`"]
  else
    []
  end
end
`,

  options: `# Values that may be missing: \`Some(value)\` or \`None\`. \`?\` leaves a function with \`None\`.

## Whether there is a value.
##
## \`\`\`swarm
## options.is_some(Some(1))  # => true
## \`\`\`
pub fn is_some[A](option: Option[A]) Bool
pub fn is_some(Some(_)), do: true
pub fn is_some(None), do: false

## Whether there is no value.
pub fn is_none[A](option: Option[A]) Bool
pub fn is_none(Some(_)), do: false
pub fn is_none(None), do: true

## The value inside. Crashes if there is none.
pub fn unwrap[A](option: Option[A]) A
pub fn unwrap(Some(value)), do: value
pub fn unwrap(None), do: panic("called unwrap on None")

## The value inside, or another one.
##
## \`\`\`swarm
## options.unwrap_or(None, 3)  # => 3
## \`\`\`
pub fn unwrap_or[A](option: Option[A], other: A) A
pub fn unwrap_or(Some(value), _), do: value
pub fn unwrap_or(None, other), do: other

## The value as Ok, or this error if it is None.
##
## \`\`\`swarm
## strings.parse_int("x") |> options.ok_or("no number")  # => Err("no number")
## \`\`\`
pub fn ok_or[A, B](option: Option[A], error: B) Result[A, B]
pub fn ok_or(Some(value), _), do: Ok(value)
pub fn ok_or(None, error), do: Err(error)

## Applies a function to the value, if there is one.
##
## \`\`\`swarm
## Some(3) |> options.map(n -> n * 2)  # => Some(6)
## \`\`\`
pub fn map[A, B](option: Option[A], f: fn(A) B) Option[B]
pub fn map(Some(value), f), do: Some(f(value))
pub fn map(None, _), do: None

## The same with a function that may find nothing itself.
##
## \`\`\`swarm
## Some("3") |> options.then(strings.parse_int)  # => Some(3)
## \`\`\`
pub fn then[A, B](option: Option[A], f: fn(A) Option[B]) Option[B]
pub fn then(Some(value), f), do: f(value)
pub fn then(None, _), do: None

## All values if none is missing, or else \`None\`.
##
## \`\`\`swarm
## ["1", "2"] |> lists.map(strings.parse_int) |> options.all  # => Some([1, 2])
## \`\`\`
pub fn all[A](list: List[Option[A]]) Option[List[A]], do: gather(list, 0, [])

fn gather[A](list: List[Option[A]], at: Int, found: List[A]) Option[List[A]] do
  match lists.get(list, at) do
    Some(one) -> gather(list, at + 1, lists.append(found, one?))
    None -> Some(found)
  end
end
`,

  random: `# Chance. It all comes from the system and nobody can guess it, so it is good for passwords
# and tokens too.

import lists

## Any whole number between these two, which can come up themselves: \`random.int(1, 6)\`.
pub extern fn int(from: Int, to: Int) Int

## A number from 0.0 up to 1.0, but never 1.0 itself.
pub extern fn float() Float

## So many bytes: \`random.bytes(16) |> bytes.to_hex\` makes a token.
pub extern fn bytes(length: Int) Bytes

## One of a list, if there is any.
pub fn pick[A](list: List[A]) Option[A] do
  if lists.is_empty(list) do
    None
  else
    lists.get(list, int(0, lists.length(list) - 1))
  end
end

## The same list in any order.
pub fn shuffle[A](list: List[A]) List[A] do
  list
    |> lists.map(item -> (float(), item))
    |> lists.sort_by(placed -> placed[0])
    |> lists.map(placed -> placed[1])
end
`,

  reflection: `# Looks at the types of a program while it runs: their fields, what is noted about them, and
# the comments above them. For libraries that work with any type.
#
# \`\`\`swarm
# #| annotation Column(name: String)
# #| struct User do
# #|   @Column("n")
# #|   name: String
# #| end
# for field in reflection.fields(User) do
#   io.print(field.name, field.kind, reflection.note(field, Column))
# end
# \`\`\`
#
# A type goes in by its name. A function that passes one on takes a \`Type[A]\`. One field on its own is
# written \`User.name\`, and is a \`FieldOf[User, String]\`.

import json

# Nobody else can make one, so it always leads to a part of the program.
newtype Place = Int

## A field of a type. \`kind\` is its type as it would be written, like \`Option[Int]\`. \`default\`
## is the value it has if nobody gives one, as a text, unless that is worked out each time.
pub struct Field do
  place: Place
  name: String
  kind: String
  default: Option[String]
  docs: String
end

## One field of the struct \`A\`, whose values are a \`B\`: \`User.age\`, or \`users.User.age\` with a module. A
## field that is an \`Option[Int]\` is a \`FieldOf[User, Int]\` too, and \`kind\` says that it can be missing. So a
## library can take a field and a value for it, and a mix-up is a mistake when the program is
## compiled.
##
## \`\`\`swarm
## #| struct User do
## #|   name: String
## #|   age: Option[Int]
## #| end
## fn pair[A, B](field: FieldOf[A, B], value: B) String, do: "#{field.name} = #{value}"
##
## fn main() do
##   io.print(pair(User.age, 36), User.age.kind)      # => age = 36 Option[Int]
##   io.print(pair(User.name, 36))      # error: \`value\` in \`pair\` expects String, got Int
## end
## \`\`\`
##
## \`reflection.note\` takes it like a \`Field\`.
pub struct FieldOf[A, B] do
  place: Place
  name: String
  kind: String
  default: Option[String]
  docs: String
end

## One of the shapes of a type. A struct has one.
pub struct Shape do
  place: Place
  name: String
  docs: String
  fields: List[Field]
end

## The name of a type, as it would be written.
pub extern fn name[A](of: Type[A]) String

## The comment with \`##\` above a type.
pub extern fn docs[A](of: Type[A]) String

## The fields of a struct, in their order. A type with several shapes has them in \`shapes\`.
pub extern fn fields[A](of: Type[A]) List[Field]

## The shapes of a type, in their order.
pub extern fn shapes[A](of: Type[A]) List[Shape]

## What an annotation says about a field, a shape or a type: \`reflection.note(field, Column)\`.
## With one parameter it is that value, and with several a tuple of them, so this one is an
## \`Option[(String, Int)]\` for \`annotation Column(name: String, width: Int)\`. It is \`None\` if
## the annotation does not stand there.
pub extern fn note[A, B](of: A, annotation: B) Option[Void]

## Makes a value from its fields by name, and checks each of them, as \`json.read\` does. The
## names are those in the program, and not those of \`@json.Name\`.
pub extern fn build[A](of: Type[A], fields: Map[String, Json]) Result[A, String]
`,

  regex: `# Patterns for texts, also known as regular expressions. A pattern stands in \`r"..."\`, where a
# backslash needs no other one. One that is written out is checked before the program runs.
#
# \`\`\`swarm
# regex.contains("order 66", r"\\d+")                  # => true
# regex.replace("2026-12-24", r"(\\d+)-(\\d+)-(\\d+)", "$3.$2.$1")  # => "24.12.2026"
# \`\`\`
#
# | Pattern | fits |
# | --- | --- |
# | \`abc\` | these letters |
# | \`.\` | any character but the end of a line |
# | \`[a-z_]\`, \`[^a-z]\` | one of these, and one that is none of them |
# | \`\\d\` \`\\w\` \`\\s\` | a digit, a letter of English with digits and \`_\`, a space. \`\\D\` \`\\W\` \`\\S\` are all others |
# | \`\\p{L}\` \`\\p{Lu}\` \`\\p{Ll}\` \`\\p{N}\` | letters, capitals, small letters and numbers of any language |
# | \`a*\` \`a+\` \`a?\` \`a{2,5}\` | any number of them, at least one, one or none, from 2 to 5 |
# | \`a*?\` | as few as possible, and so for the others |
# | \`a\\|b\` | one or the other |
# | \`(a)\`, \`(?<name>a)\`, \`(?:a)\` | a group, one with a name, and one that nobody asks for |
# | \`^\` \`$\` \`\\b\` | the start and the end of the text, and the edge of a word |
# | \`(?i)\` \`(?m)\` \`(?s)\` | from here on capitals do not matter, \`^\` and \`$\` are those of a line, \`.\` fits everything |
#
# The time is in proportion to the text, whatever the pattern and whoever wrote it. So there is
# nothing that would need more, like \`\\1\` or \`(?=...)\`. A function crashes with a pattern that
# makes no sense, so one from outside goes through \`regex.check\` first.

import lists
import strings

## Where a pattern fits. \`groups\` are its parts in \`(...)\`, in the order of their \`(\`, and \`None\` if
## a part was not needed. Those with a name that were needed are in \`names\` too.
pub struct Match do
  text: String
  groups: List[Option[String]] = []
  names: Map[String, String] = {}
end

## Whether a pattern fits all of a text.
##
## \`\`\`swarm
## regex.matches("ada_1", r"\\w+")  # => true
## regex.matches("ada 1", r"\\w+")  # => false
## \`\`\`
pub extern fn matches(text: String, pattern: String) Bool

## Whether a pattern fits somewhere in a text.
pub extern fn contains(text: String, pattern: String) Bool

## The first place where a pattern fits.
##
## \`\`\`swarm
## month = match regex.find("on 2026-12-24", r"(\\d+)-(\\d+)") do
##   Some(regex.Match(groups: [Some(year), Some(month)], ..)) -> "#{month}/#{year}"
##   _ -> "no date"
## end
## month  # => "12/2026"
## \`\`\`
pub extern fn find(text: String, pattern: String) Option[Match]

## All places where a pattern fits, one after the other.
##
## \`\`\`swarm
## regex.find_all("1 and 22", r"\\d+") |> lists.map(m -> m.text)  # => ["1", "22"]
## \`\`\`
pub extern fn find_all(text: String, pattern: String) List[Match]

## Puts something else wherever a pattern fits. In there \`$1\` is what its first group found,
## \`\${name}\` a group with a name, \`$0\` all of it, and \`$$\` the sign itself.
pub extern fn replace(text: String, pattern: String, by: String) String

extern fn parts(text: String, pattern: String) (List[(String, Match)], String)

## The same, with a function that says what comes there.
##
## \`\`\`swarm
## regex.replace_with("ada and bob", r"\\b[a-z]", m -> strings.upper(m.text))  # => "Ada And Bob"
## \`\`\`
pub fn replace_with(text: String, pattern: String, f: fn(Match) String) String do
  before, rest = parts(text, pattern)
  lists.join(lists.map(before, one -> together(one, f)), "") + rest
end

fn together(one: (String, Match), f: fn(Match) String) String do
  before, found = one
  before + f(found)
end

## The parts of a text between the places where a pattern fits.
##
## \`\`\`swarm
## regex.split("a, b;c", r"[,;]\\s*")  # => ["a", "b", "c"]
## \`\`\`
pub extern fn split(text: String, pattern: String) List[String]

## A pattern that fits only this text, to put it into another one: \`"^" + regex.escape(name)\`.
pub extern fn escape(text: String) String

## Whether a text is a pattern. An \`Err\` says what is wrong with it, and where.
##
## \`\`\`swarm
## regex.check("a(b")  # => Err("\`a(b\` is no pattern, at character 2: this group has no \`)\`")
## \`\`\`
pub extern fn check(text: String) Result[Void, String]
`,

  results: `# What can fail: \`Ok(value)\` or \`Err(error)\`. \`?\` leaves a function with the error.

## Whether it worked.
##
## \`\`\`swarm
## json.parse("[1]") |> results.is_ok  # => true
## \`\`\`
pub fn is_ok[A, B](result: Result[A, B]) Bool
pub fn is_ok(Ok(_)), do: true
pub fn is_ok(Err(_)), do: false

## Whether it failed.
pub fn is_err[A, B](result: Result[A, B]) Bool
pub fn is_err(Ok(_)), do: false
pub fn is_err(Err(_)), do: true

## The value inside. Crashes if there is an error.
pub fn unwrap[A, B](result: Result[A, B]) A
pub fn unwrap(Ok(value)), do: value
pub fn unwrap(other), do: panic("called unwrap on #{other}")

## The value inside, or another one.
##
## \`\`\`swarm
## files.read("not there") |> results.unwrap_or("")  # => ""
## \`\`\`
pub fn unwrap_or[A, B](result: Result[A, B], other: A) A
pub fn unwrap_or(Ok(value), _), do: value
pub fn unwrap_or(Err(_), other), do: other

## The error inside. Crashes if there is none.
pub fn unwrap_err[A, B](result: Result[A, B]) B
pub fn unwrap_err(Err(error)), do: error
pub fn unwrap_err(other), do: panic("called unwrap_err on #{other}")

## Applies a function to the value, if it worked.
##
## \`\`\`swarm
## strings.from_bytes(b"tea") |> results.map(strings.upper)  # => Ok("TEA")
## \`\`\`
pub fn map[A, B, V](result: Result[A, B], f: fn(A) V) Result[V, B]
pub fn map(Ok(value), f), do: Ok(f(value))
pub fn map(Err(error), _), do: Err(error)

## The same with a function that can fail itself. The first error counts.
##
## \`\`\`swarm
## strings.from_bytes(b"/home") |> results.then(files.read) |> results.is_ok  # => false
## \`\`\`
pub fn then[A, B, V](result: Result[A, B], f: fn(A) Result[V, B]) Result[V, B]
pub fn then(Ok(value), f), do: f(value)
pub fn then(Err(error), _), do: Err(error)

## The value inside, if it worked. What went wrong is lost.
##
## \`\`\`swarm
## files.read("not there") |> results.ok  # => None
## \`\`\`
pub fn ok[A, B](result: Result[A, B]) Option[A]
pub fn ok(Ok(value)), do: Some(value)
pub fn ok(Err(_)), do: None

## Turns the error into another kind of error.
##
## \`\`\`swarm
## files.read("not there") |> results.map_err(why -> strings.length(why) > 0)  # => Err(true)
## \`\`\`
pub fn map_err[A, B, V](result: Result[A, B], f: fn(B) V) Result[A, V]
pub fn map_err(Ok(value), _), do: Ok(value)
pub fn map_err(Err(error), f), do: Err(f(error))

## All values if every one is an \`Ok\`, or else the first \`Err\`.
pub fn all[A, B](list: List[Result[A, B]]) Result[List[A], B], do: gather(list, 0, [])

fn gather[A, B](list: List[Result[A, B]], at: Int, found: List[A]) Result[List[A], B] do
  match lists.get(list, at) do
    Some(one) -> gather(list, at + 1, lists.append(found, one?))
    None -> Ok(found)
  end
end
`,

  sessions: `# Who is logged in. The browser keeps a token in a cookie, and a database what belongs to it: who it is, a
# cart, anything that can be written as JSON.
#
# \`\`\`swarm
# #| import http
# #| import results
# #| import sessions
# #| import sqlite
# fn log_in(request: Request, all: Sessions[Int], user: Int) Result[Response, String] do
#   Ok(http.redirect("/") |> http.with_cookie(sessions.start(all, request, user)?))
# end
#
# fn home(request: Request, all: Sessions[Int]) Result[Response, String] do
#   match sessions.find(all, request)? do
#     Some(user) -> Ok(http.text("Hello #{user}"))
#     None -> Ok(http.redirect("/login"))
#   end
# end
#
# fn log_out(request: Request, all: Sessions[Int]) Result[Response, String] do
#   Ok(http.redirect("/login") |> http.with_cookie(sessions.finish(all, request)?))
# end
# #| fn main() do
# #|   all: Sessions[Int] = results.unwrap(sessions.open(results.unwrap(sqlite.open(":memory:")), "sessions"))
# #|   request = http.Request(method: "GET", path: [], query: {}, headers: {}, peer: "")
# #|   io.print(home(request, all) |> results.unwrap |> show, log_in(request, all, 7) |> results.unwrap |> show)
# #| end
# #| fn show(response: Response) Int, do: response.status
# \`\`\`
#
# - Nobody can guess a token, and every log in gets a new one, so nobody can hand somebody a session that they
#   know already.
# - The database has only a hash of it: whoever reads the database cannot log in with what stands there.
# - The cookie only goes over TLS, no script can read it, and other sites cannot send forms with it. For the rest
#   there is \`http.same_origin\`.
# - A session that is over is over, also if somebody kept the cookie.

import bytes
import crypto
import http
import kv
import lists
import maps
import options
import strings

## All sessions of one kind, each with an \`A\`. \`lifetime\` is in milliseconds and counts from the log in, and
## \`cookie\` is the name of the cookie. With \`__Host-\` in front of it, no other host of the same domain can set
## it, but then some browsers do not take it from \`http://localhost\`.
pub struct Sessions[A] do
  store: Store[String, A]
  lifetime: Int = 2_592_000_000
  cookie: String = "session"
end

## The sessions with this name in a database. They last 30 days, and \`with\` changes that:
## \`sessions.open(db, "sessions")? with (lifetime: 3_600_000)\`.
pub fn open[A](db: Address[Database], name: String) Result[Sessions[A], String] do
  Ok(Sessions(store: kv.store(db, name)?))
end

## What belongs to whoever asks, if they have a session.
pub fn find[A](all: Sessions[A], request: Request) Result[Option[A], String] do
  match maps.get(http.cookies(request), all.cookie) do
    Some(token) -> kv.get(all.store, hashed(token))
    None -> Ok(None)
  end
end

## Begins a session, and gives the cookie for \`http.with_cookie\`. One that the browser had before is over.
pub fn start[A](all: Sessions[A], request: Request, value: A) Result[Cookie, String] do
  end_of(all, request)?
  token = crypto.token()
  kv.put_for(all.store, hashed(token), value, all.lifetime)?
  Ok(http.Cookie(name: all.cookie, value: token, lifetime: Some(all.lifetime)))
end

## Changes what belongs to a session, if there is one, and gives the new value. How long it lasts stays the same.
pub fn update[A](all: Sessions[A], request: Request, change: fn(A) A) Result[Option[A], String] do
  match find(all, request)? do
    Some(value) -> do
      token = maps.get(http.cookies(request), all.cookie) |> options.unwrap_or("")
      new = kv.update_for(all.store, hashed(token), 0, now -> change(options.unwrap_or(now, value)))?
      Ok(Some(new))
    end
    None -> Ok(None)
  end
end

## Ends the session of whoever asks, and gives the cookie that makes the browser forget it.
pub fn finish[A](all: Sessions[A], request: Request) Result[Cookie, String] do
  end_of(all, request)?
  Ok(http.Cookie(name: all.cookie, value: "", lifetime: Some(0)))
end

## Ends all sessions that are meant, like those of somebody with a new password: \`sessions.finish_all(all, user -> user == 7)\`.
## It looks at each one.
pub fn finish_all[A](all: Sessions[A], is_meant: fn(A) Bool) Result[Void, String] do
  for (key, value) in kv.list(all.store)? do
    if is_meant(value) do
      kv.remove(all.store, key)?
    end
  end
  Ok()
end

fn end_of[A](all: Sessions[A], request: Request) Result[Void, String] do
  match maps.get(http.cookies(request), all.cookie) do
    Some(token) -> kv.remove(all.store, hashed(token))
    None -> Ok()
  end
end

fn hashed(token: String) String, do: strings.bytes(token) |> crypto.sha256 |> bytes.to_hex
`,

  sqlite: `# Databases of SQLite: a whole database in one file, and nothing to install.
#
# \`\`\`swarm
# #| struct User do
# #|   id: Int
# #|   name: String
# #| end
# db = sqlite.open("app.db")?
# call Run("create table if not exists users (id integer primary key, name text)") on db?
# call Run("insert into users (name) values (?)", "ada") on db?
# users: List[User] = call Query("select id, name from users") on db?
# \`\`\`
#
# Values never stand in the text of a statement: they go in its places, so nobody can break out
# of them. A tuple or a list fills every \`?\` in its order, one value fills the only one, and a
# struct or a map fills places with names, like \`:name\`.
#
# A row becomes a struct by the names of its columns, a tuple by their order, and where there is
# one column, that value. NULL is \`None\`, a Bool is 0 or 1, and a Decimal is kept as a text.
# Columns called \`0.id\`, \`0.name\` and \`1.id\` are the fields of the structs in a tuple, and with
# \`1?.id\` the second one is \`None\` if all of its columns are NULL.
#
# A database is an actor that does nothing itself. A process of its own does every statement,
# with one of its connections: one writes, and a few read at the same time. What one actor sends
# is done in its order, so it always sees what it has written.

## What a field is called in tables, or a shape, if it has another name there:
## \`@sqlite.Name("created_at")\` stands before it.
pub annotation Name(value: String)

# Nobody else can make one, so every Database has been opened.
struct Door do
  number: Int
end

extern fn connect(path: String) Result[Int, String]
extern fn own(door: Int)
extern fn opener() Address
extern fn line_up(door: Int) Int
extern fn shut(door: Int)
extern fn run(turn: Int, sql: String) Result[Int, String]
extern fn run[A](turn: Int, sql: String, values: A) Result[Int, String]
extern fn query[A](turn: Int, sql: String) Result[List[A], String]
extern fn query[A, B](turn: Int, sql: String, values: B) Result[List[A], String]
extern fn first[A](turn: Int, sql: String) Result[Option[A], String]
extern fn first[A, B](turn: Int, sql: String, values: B) Result[Option[A], String]
extern fn begin(turn: Int) Result[Int, String]
extern fn finish(turn: Int, keeps: Bool) Result[Void, String]
extern fn next_news(door: Int, watch: Int, limit: Int) Result[Bool, String]

## A database that is open, for every actor that has its address. It closes along with the actor
## that opened it.
pub server Database(door: Door, owner: Address) do
  state number: Int = enter(door.number, owner)

  ## Runs statements that give no rows, one or several with \`;\` between them, and says how many
  ## rows they changed.
  on Run(sql: String) Result[Int, String] do
    turn = line_up(number)
    delegate run(turn, sql)
  end

  ## Runs a statement with values for its places, and says how many rows it changed.
  on Run[A](sql: String, values: A) Result[Int, String] do
    turn = line_up(number)
    delegate run(turn, sql, values)
  end

  ## All rows of a query, each as an \`A\`. Statements with \`returning\` give rows too.
  on Query[A](sql: String) Result[List[A], String] do
    turn = line_up(number)
    delegate query(turn, sql)
  end

  ## All rows of a query with values for its places, each as an \`A\`.
  on Query[A, B](sql: String, values: B) Result[List[A], String] do
    turn = line_up(number)
    delegate query(turn, sql, values)
  end

  ## The first row of a query, if there is any.
  on First[A](sql: String) Result[Option[A], String] do
    turn = line_up(number)
    delegate first(turn, sql)
  end

  ## The first row of a query with values for its places, if there is any.
  on First[A, B](sql: String, values: B) Result[Option[A], String] do
    turn = line_up(number)
    delegate first(turn, sql, values)
  end

  ## Closes the database, after everything that was sent before. Afterwards every statement is
  ## an \`Err\`.
  on Close(), do: shut(number)

  on Begin(by: Address) Result[Address[Database], String] do
    turn = line_up(number)
    delegate Ok(spawn Database(Door(number: begin(turn)?), by))
  end

  on Finish(keeps: Bool) Result[Void, String] do
    turn = line_up(number)
    delegate finish(turn, keeps)
  end

  # What \`kv.watch\` waits for: whether something that it watches has changed.
  on NextNews(watch: Int, limit: Int) Result[Bool, String], do: delegate next_news(number, watch, limit)

  on Leave(), do: stop
  on Down(_, _), do: stop
end

fn enter(number: Int, owner: Address) Int do
  own(number)
  monitor owner
  number
end

## Opens a database, and makes the file if there is none. \`:memory:\` is one without a file.
pub fn open(path: String) Result[Address[Database], String] do
  number = connect(path)?
  Ok(spawn Database(Door(number:), opener()))
end

## Runs a function whose changes count all together or not at all. They count if it gives an
## \`Ok\`. If it gives an \`Err\` or crashes, nothing has happened. What belongs to the transaction is
## what is sent to the address that the function gets. Others can read meanwhile, and wait with
## what they write. A transaction in another one can fail on its own.
pub fn transaction[A](db: Address[Database], work: fn(Address[Database]) Result[A, String]) Result[A, String] do
  tx = (call Begin(opener()) on db within 15_000)?
  match work(tx) do
    Ok(value) -> do
      leave(tx, true)?
      Ok(value)
    end
    Err(problem) -> do
      leave(tx, false)?
      Err(problem)
    end
  end
end

fn leave(tx: Address[Database], keeps: Bool) Result[Void, String] do
  done = call Finish(keeps) on tx within time.infinity
  cast Leave on tx
  done
end
`,

  strings: `# Text. It never changes: every function gives a new one. A character is a code point of Unicode,
# and positions count characters from 0.

## Any value as text.
##
## \`\`\`swarm
## strings.from(3) + "!"  # => "3!"
## \`\`\`
pub extern fn from[A](value: A) String

## How many characters there are.
##
## \`\`\`swarm
## strings.length("Zoë")  # => 3
## \`\`\`
pub extern fn length(text: String) Int

## Whether there are no characters.
pub extern fn is_empty(text: String) Bool

## Whether a text is part of another.
##
## \`\`\`swarm
## strings.contains("teapot", "pot")  # => true
## \`\`\`
pub extern fn contains(text: String, part: String) Bool

## Whether a text begins with another.
##
## \`\`\`swarm
## strings.starts_with("teapot", "tea")  # => true
## \`\`\`
pub extern fn starts_with(text: String, start: String) Bool

## Whether a text ends with another.
##
## \`\`\`swarm
## strings.ends_with("teapot", "pot")  # => true
## \`\`\`
pub extern fn ends_with(text: String, part: String) Bool

## Where a part begins for the first time, if it is there.
##
## \`\`\`swarm
## strings.find("teapot", "pot")  # => Some(3)
## \`\`\`
pub extern fn find(text: String, part: String) Option[Int]

## The characters from one position up to another, which is not part of it. Positions outside
## count as the ends. It counts from the beginning each time, so whoever goes through all
## characters takes \`chars\`.
##
## \`\`\`swarm
## strings.slice("teapot", 1, 4)  # => "eap"
## \`\`\`
pub extern fn slice(text: String, from: Int, to: Int) String

## What stands before a separator and what stands after it, cut at the first one.
##
## \`\`\`swarm
## strings.split_once("path=a=b", "=")  # => Some(("path", "a=b"))
## \`\`\`
pub fn split_once(text: String, separator: String) Option[(String, String)] do
  at = find(text, separator)?
  Some((slice(text, 0, at), slice(text, at + length(separator), length(text))))
end

## Cuts a text at every separator.
##
## \`\`\`swarm
## strings.split("a,b", ",")  # => ["a", "b"]
## \`\`\`
pub extern fn split(text: String, separator: String) List[String]

## The lines of a text, however they end. An end of the last one adds no empty line.
##
## \`\`\`swarm
## strings.lines("tea\\r\\njam\\n")  # => ["tea", "jam"]
## \`\`\`
pub extern fn lines(text: String) List[String]

## Without spaces and ends of lines at both ends.
##
## \`\`\`swarm
## strings.trim("  tea ")  # => "tea"
## \`\`\`
pub extern fn trim(text: String) String

## Without spaces and ends of lines at the start.
##
## \`\`\`swarm
## strings.trim_start("  tea ")  # => "tea "
## \`\`\`
pub extern fn trim_start(text: String) String

## Without spaces and ends of lines at the end.
##
## \`\`\`swarm
## strings.trim_end("  tea ")  # => "  tea"
## \`\`\`
pub extern fn trim_end(text: String) String

## As many characters as wanted, with more of them in front if there are too few. Nothing is cut
## off.
##
## \`\`\`swarm
## strings.pad_start("7", 3, "0")  # => "007"
## \`\`\`
pub extern fn pad_start(text: String, width: Int, by: String) String

## The same with more of them at the end.
##
## \`\`\`swarm
## strings.pad_end("tea", 6, ".") + "3"  # => "tea...3"
## \`\`\`
pub extern fn pad_end(text: String, width: Int, by: String) String

## The same text so many times in a row. More than 4 GB of it is a crash.
##
## \`\`\`swarm
## strings.repeat("ab", 3)  # => "ababab"
## \`\`\`
pub extern fn repeat(text: String, times: Int) String

## Replaces every occurrence.
##
## \`\`\`swarm
## strings.replace("a-b-c", "-", "+")  # => "a+b+c"
## \`\`\`
pub extern fn replace(text: String, old: String, by: String) String

## In capital letters.
##
## \`\`\`swarm
## strings.upper("tea")  # => "TEA"
## \`\`\`
pub extern fn upper(text: String) String

## In small letters.
pub extern fn lower(text: String) String

## The whole number a text spells, if it does and an \`Int\` can hold it.
##
## \`\`\`swarm
## strings.parse_int("42")  # => Some(42)
## \`\`\`
pub extern fn parse_int(text: String) Option[Int]

## The number a text spells, like \`3\`, \`-0.5\` or \`1e6\`, if it does and a \`Float\` can hold it.
##
## \`\`\`swarm
## strings.parse_float("2.50")  # => Some(2.5)
## \`\`\`
pub extern fn parse_float(text: String) Option[Float]

## The exact number a text spells, like \`3\` or \`-0.50\`, if it does. \`Decimal(text)\` is for texts of the
## program itself, and crashes if they are none.
##
## \`\`\`swarm
## strings.parse_decimal("0.10")  # => Some(0.10)
## \`\`\`
pub extern fn parse_decimal(text: String) Option[Decimal]

## The characters of a text as a list.
##
## \`\`\`swarm
## strings.chars("Zoë")  # => ["Z", "o", "ë"]
## \`\`\`
pub extern fn chars(text: String) List[String]

## The bytes of a text in UTF-8.
##
## \`\`\`swarm
## strings.bytes("ë") |> bytes.length  # => 2
## \`\`\`
pub extern fn bytes(text: String) Bytes

## The text in some bytes. An \`Err\` says where they are no text in UTF-8.
pub extern fn from_bytes(data: Bytes) Result[String, String]
`,

  system: `# What a program finds around it, and how it ends.

## What stands behind the program on the command line: \`["add", "milk"]\` for
## \`swarm run notes.swr add milk\`.
pub extern fn args() List[String]

## What a name stands for in the environment, like \`PORT\`, if it is there.
pub extern fn env(name: String) Option[String]

## Ends the whole program at once, whatever its actors are at. 0 says that all went well, and
## anything up to 255 that something did not. What was put off with \`defer\` does not run.
pub extern fn exit(code: Int)
`,

  tables: `# Values that many actors look up without asking anybody. A map belongs to one actor, and the
# others send it a message. A table is there for all who have it, at the same time.
#
# \`\`\`swarm
# rates: Table[String, Float] = tables.new()
# tables.put(rates, "USD", 16_500.0)
# tables.get(rates, "USD")               # => Some(16500.0)
# \`\`\`
#
# Whoever gets a \`View\` can only look, so it is clear who writes: mostly one server. A table is
# there as long as anybody has it, also if the actor that made it is gone. It is only in memory:
# what has to stay belongs in a database.
#
# Every call does one thing as a whole. Between two calls others can change the table, so a value
# that depends on the one before is a matter for one server, or for \`tables.add\`.

## Values that are found by a key, for many actors at once. \`tables.new\` makes one, and all
## who have it see the same.
pub struct Table[K, V] do
end

## A table for those who only look. A \`Table\` can go wherever a \`View\` is wanted.
pub struct View[K, V] do
end

## A new table without entries.
pub extern fn new[K, V]() Table[K, V]

## The same table, for somebody who only looks.
pub fn view[K, V](table: Table[K, V]) View[K, V], do: table

## The value at a key, if there is one. It is a copy, so a large value takes its time.
pub extern fn get[K, V](table: View[K, V], key: K) Option[V]

## Whether the key is there.
pub extern fn has_key[K, V](table: View[K, V], key: K) Bool

## How many entries there are.
pub extern fn length[K, V](table: View[K, V]) Int

## Adds an entry, or replaces its value.
pub extern fn put[K, V](table: Table[K, V], key: K, value: V)

## Takes an entry out, if it is there.
pub extern fn remove[K, V](table: Table[K, V], key: K)

## Adds to a number and gives the sum, in one step, so nobody comes between. A key that is not
## there counts as 0.
pub extern fn add[K, V: Num](table: Table[K, V], key: K, amount: V) V
`,

  tasks: `# Work that is done at the same time, in an actor of its own, and gives a value back.
# \`tasks.async\` starts it, and \`tasks.await\` waits for what comes out.

# Nobody else can make one, so every task has been started.
struct Number do
  number: Int
end

## Something that is being worked out, and gives an \`A\`. Only the actor that started it can
## wait for it, and once. When that actor ends, the task ends too.
pub struct Task[A] do
  started: Number
end

extern fn start(work: fn() Void) Int
extern fn done[A](value: A)

## Runs a function in an actor of its own, and goes on at once.
pub fn async[A](work: fn() A) Task[A], do: Task(started: Number(number: start(() -> done(work()))))

## Waits for a task. If it crashed, or takes longer than the limit, this is an \`Err\` that says
## why. Without a limit, it gives up after 5 seconds. A task that is not done yet can be asked
## again.
pub extern fn await[A](task: Task[A]) Result[A, String]
pub extern fn await[A](task: Task[A], limit: Int) Result[A, String]

## Applies a function to every item, all at the same time, and gives the results in the
## order of the items, or the \`Err\` of the first one that crashed. It waits as long as it
## takes.
pub fn map[A, B](list: List[A], f: fn(A) B) Result[List[B], String] do
  list
    |> lists.map(item -> async(() -> f(item)))
    |> gather(0, [])
end

fn gather[A](started: List[Task[A]], at: Int, found: List[A]) Result[List[A], String] do
  match lists.get(started, at) do
    Some(task) -> gather(started, at + 1, lists.append(found, await(task, time.infinity)?))
    None -> Ok(found)
  end
end
`,

  tcp: `# Connections to other programs, with bytes going both ways.

## A program has a server for each connection, and it accepts what comes in.
## Bytes arrive in pieces of any size, so a line can come in two of them, and so can a letter.
pub protocol Connection do
  on Received(data: Bytes)
end

# Nobody else can make one, so only this module starts a Socket.
struct Handle do
  number: Int
end

extern fn bind(port: Int) Int
extern fn accept(handle: Int) Option[Int]
extern fn show(handle: Int, chain: String, key: String)
extern fn welcome(handle: Int)
extern fn say_end(handle: Int)
extern fn dial(host: String, port: Int) Result[Int, String]
extern fn own(handle: Int)
extern fn await(handle: Int)
extern fn let_go(handle: Int)

## Sets how many connections may be open that came to the ports of this program: all together, and from one
## address. Whoever comes when it is full is closed at once. It is the same limit as \`http.limit_connections\`.
pub extern fn limit_connections(all: Int, from_one: Int)

extern fn port_of(handle: Int) Int
extern fn peer(handle: Int) String
extern fn read(handle: Int, owner: Address) Option[Bytes]
extern fn write(handle: Int, data: Bytes, owner: Address)
extern fn with_receipt()
extern fn tell_end(owner: Address)
extern fn leave(owner: Address)
extern fn opener() Address
extern fn pull_forever(handle: Int) Result[Option[Bytes], String]
extern fn pull(handle: Int, limit: Int) Result[Option[Bytes], String]
extern fn push(handle: Int, data: Bytes) Result[Void, String]
extern fn is_quiet(handle: Int) Bool
extern fn secure(handle: Int, host: String, certificates: String) Result[Void, String]

## Takes connections at a port. Each one gets a Socket and a server of the program,
## which \`start\` gives for it. Port 0 is any free one, and \`Port()\` says which.
pub server Listener(port: Int, start: fn(Address[Socket]) Address[Connection]) do
  state handle: Handle = listen(port)
  state is_open: Bool = true

  ## The port it listens at.
  on Port() Int, do: port_of(handle.number)

  ## Takes no more connections. Those that are there go on.
  on Close() do
    stop
  end

  on Ready() do
    if is_open do
      take(handle.number, start, 64)
    end
  end

  # The servers of the program know best how to say goodbye.
  on Shutdown() do
    let_go(handle.number)
    next with (is_open: false)
  end
end

## The same over TLS 1.2 and 1.3. \`start\` is only asked once a connection is secure, and that has to
## happen within 10 seconds. If a file of the certificate is missing or wrong, it crashes and says why.
pub server TlsListener(port: Int, start: fn(Address[Socket]) Address[Connection], certificate: Certificate) do
  state handle: Handle = listen(port, certificate)
  state is_open: Bool = true

  ## The port it listens at.
  on Port() Int, do: port_of(handle.number)

  ## Takes no more connections. Those that are there go on.
  on Close() do
    stop
  end

  on Ready() do
    if is_open do
      take(handle.number, start, 64)
    end
  end

  on Shutdown() do
    let_go(handle.number)
    next with (is_open: false)
  end
end

## What proves who this server is: two files in the format PEM. \`chain\` is the certificate, and behind it
## those that lead from there to an authority that others know. \`key\` is the secret that belongs to it.
## When new files take their place, new connections get those, so nothing has to start again.
pub struct Certificate do
  chain: String
  key: String
end

## One connection. It ends when the other side closes it, and when the server of the
## program ends. That server ends along with it, unless it has \`on Down(who, reason)\`:
## then it hears about it, and has to \`stop\` by itself. The reason is "normal" if
## nothing went wrong.
pub server Socket(handle: Handle, start: fn(Address[Socket]) Address[Connection]) do
  state owner: Address[Connection] = begin(handle.number, start, self)

  ## Sends some bytes. Whoever sends faster than the other side reads has to wait.
  on Send(data: Bytes), do: write(handle.number, data, owner)

  ## Closes the connection, after everything that was sent before.
  on Close() do
    say_end(handle.number)
    leave(owner)
  end

  ## The other side, like \`127.0.0.1:50312\`.
  on Peer() String, do: peer(handle.number)

  # There may be something to read, or the owner is done with what it got.
  on Ready() do
    match read(handle.number, owner) do
      Some(data) -> do
        with_receipt()
        cast Received(data) on owner
      end
      None -> await(handle.number)
    end
  end

  on Down(_, _) do
    say_end(handle.number)
    leave(owner)
  end
end

## Connects to a port of another machine, or of this one. When this is done, the server
## that \`start\` gives is there. After 10 seconds without a connection it is an \`Err\`.
pub fn connect(host: String, port: Int, start: fn(Address[Socket]) Address[Connection]) Result[Address[Socket], String] do
  number = dial(host, port)?
  socket = spawn Socket(Handle(number:), start)
  # It answers as soon as the server of the program is there.
  _ = call Peer on socket
  Ok(socket)
end

## A connection that is read by asking, like an open file: for protocols where one side asks and
## the other answers. It closes along with the actor that opened it.
##
## \`\`\`swarm
## #| import tcp
## #| fn work() Result[Void, String] do
## connection = tcp.open("example.com", 7)?
## call Write(b"hello") on connection?
## answer = call Read on connection?      # Some(b"hello"), and None at the end
## #|   io.print(answer)
## #|   Ok()
## #| end
## \`\`\`
pub server OpenConnection(handle: Handle, owner: Address) do
  state number: Int = hold(handle.number, owner)

  ## What comes next, in pieces of any size. It waits as long as it takes, so whoever asks says
  ## how long that may be. \`None\` is the end.
  on Read() Result[Option[Bytes], String], do: pull_forever(number)

  ## What comes next, or an \`Err\` if that is nothing for so many milliseconds.
  on Read(limit: Int) Result[Option[Bytes], String], do: pull(number, limit)

  ## Sends some bytes. When the reply comes, they are on their way.
  on Write(data: Bytes) Result[Void, String], do: push(number, data)

  ## Goes on with TLS, for protocols that start without. The other side has to prove with a
  ## certificate that it is \`host\`. After an \`Err\` nothing goes over this connection any more.
  on Secure(host: String) Result[Void, String], do: secure(number, host, "")

  ## The same, and trusts only the certificates in a file.
  on Secure(host: String, certificates: String) Result[Void, String], do: secure(number, host, certificates)

  ## Whether the other side is still there, and said nothing that nobody read. So a connection
  ## can be used again after a while.
  on IsQuiet() Bool, do: is_quiet(number)

  ## The other side, like \`127.0.0.1:50312\`.
  on Peer() String, do: peer(number)

  ## Closes the connection, after everything that was sent before.
  on Close(), do: stop
  on Down(_, _), do: stop
end

## Connects to a port of another machine, or of this one, to read by asking. After 10 seconds
## without a connection it is an \`Err\`.
pub fn open(host: String, port: Int) Result[Address[OpenConnection], String] do
  number = dial(host, port)?
  Ok(spawn OpenConnection(Handle(number:), opener()))
end

fn hold(number: Int, owner: Address) Int do
  own(number)
  monitor owner
  number
end

fn listen(port: Int) Handle do
  number = bind(port)
  own(number)
  await(number)
  Handle(number:)
end

fn listen(port: Int, certificate: Certificate) Handle do
  handle = listen(port)
  show(handle.number, certificate.chain, certificate.key)
  handle
end

# Now and then the Listener looks at its messages too.
fn take(listener: Int, start: fn(Address[Socket]) Address[Connection], most: Int)
fn take(listener, _, 0), do: await(listener)
fn take(listener, start, most) do
  match accept(listener) do
    Some(number) -> do
      spawn Socket(Handle(number:), start)
      take(listener, start, most - 1)
    end
    None -> await(listener)
  end
end

fn begin(number: Int, start: fn(Address[Socket]) Address[Connection], socket: Address[Socket]) Address[Connection] do
  own(number)
  welcome(number)
  owner = start(socket)
  monitor owner
  tell_end(owner)
  await(number)
  owner
end
`,

  time: `# Clocks, dates and waiting. All times are in milliseconds, and a moment is how many of them
# have passed since 1970. It is the same everywhere, and only a date depends on the place. Without
# a \`Zone\` dates are in UTC.

# \`infinity\`, a time that never ends, is here as well. No type can be written for
# it, so the checker knows it by name.

## A day and a time. Months and days begin at 1.
pub struct Date do
  year: Int
  month: Int = 1
  day: Int = 1
  hour: Int = 0
  minute: Int = 0
  second: Int = 0
  millisecond: Int = 0
end

## Waits this many milliseconds, or forever with \`time.infinity\`.
pub extern fn sleep(ms: Int)

## This moment. The clock can be set, so use \`time.ticks\` to see how long something takes.
pub extern fn now() Int

## Milliseconds that only go up. One alone says nothing, but the difference of two does.
pub extern fn ticks() Int

## The date of a moment.
pub extern fn date(moment: Int) Date

## The moment of a date. What is too much goes on, so the 32nd of January is the first of
## February: \`date with (day: date.day + 30)\` is 30 days later.
##
## \`\`\`swarm
## time.moment(time.Date(year: 1970, day: 2))  # => 86400000
## \`\`\`
pub extern fn moment(date: Date) Int

## The day of the week, from 1 for Monday to 7 for Sunday.
##
## \`\`\`swarm
## time.weekday(0)  # => 4
## \`\`\`
pub extern fn weekday(moment: Int) Int

## A moment as other programs write it: \`2026-12-24T07:27:35.599Z\`.
##
## \`\`\`swarm
## time.to_iso(0)  # => "1970-01-01T00:00:00.000Z"
## \`\`\`
pub extern fn to_iso(moment: Int) String

## The moment a text like \`2026-12-24\` or \`2026-12-24T07:27:35+07:00\` stands for, if it is
## one. Without a zone it is UTC.
##
## \`\`\`swarm
## time.parse_iso("1970-01-02")  # => Some(86400000)
## \`\`\`
pub extern fn parse_iso(text: String) Option[Int]

## How the clocks of a place go, and went. \`time.zone\` gives one.
pub struct Zone do
  name: String
end

## The zone with a name like \`Asia/Jakarta\` or \`UTC\`. An \`Err\` says that there is none. The system
## knows them, and in a small container the package \`tzdata\` may be missing.
##
## \`\`\`swarm
## time.zone("Asia/Jakarta")  # => Ok(Zone(name: "Asia/Jakarta"))
## time.zone("WIB")           # => Err("there is no time zone \`WIB\`. They are called like \`Asia/Jakarta\`")
## \`\`\`
pub extern fn zone(name: String) Result[Zone, String]

## The zone that this computer is set to, or the variable \`TZ\`. If that says nothing, it is UTC.
pub fn local_zone() Zone, do: Zone(name: local_name())

extern fn local_name() String
extern fn in_zone(shown: Int, zone: Zone) Int
extern fn iso_in_zone(moment: Int, zone: Zone) String

## How far the clocks of a zone are ahead of UTC at a moment, in milliseconds.
##
## \`\`\`swarm
## time.offset(0, results.unwrap(time.zone("Asia/Tokyo"))) / 3_600_000  # => 9
## \`\`\`
pub extern fn offset(moment: Int, zone: Zone) Int

## What clocks and calendars in a zone show at a moment.
pub fn date(moment: Int, zone: Zone) Date, do: date(moment + offset(moment, zone))

## The moment when they show this in a zone. If clocks are set back, they show some times twice, and
## the first one counts. If they are set forward, they skip some, and then it is as much later.
##
## \`\`\`swarm
## berlin = results.unwrap(time.zone("Europe/Berlin"))
## time.moment(time.Date(year: 2026, month: 7, day: 1, hour: 12), berlin) |> time.to_iso  # => "2026-07-01T10:00:00.000Z"
## \`\`\`
pub fn moment(date: Date, zone: Zone) Int, do: in_zone(moment(date), zone)

## The day of the week in a zone, from 1 for Monday to 7 for Sunday.
pub fn weekday(moment: Int, zone: Zone) Int, do: weekday(moment + offset(moment, zone))

## A moment as other programs write it, by the clocks of a zone.
##
## \`\`\`swarm
## time.to_iso(0, results.unwrap(time.zone("Asia/Tokyo")))  # => "1970-01-01T09:00:00.000+09:00"
## \`\`\`
pub fn to_iso(moment: Int, zone: Zone) String, do: iso_in_zone(moment, zone)
`,

  topics: `# News for whoever wants to hear them. Who tells something does not know who listens, and nobody has
# to keep a list: a page shows an order as soon as it changes, a cache forgets what is out of date.
#
# \`\`\`swarm
# ORDERS: Topic[Order] = topics.topic("orders")
#
# #| struct Order do
# #|   id: Int
# #|   is_paid: Bool = false
# #| end
# server Page do
#   on Start, do: follow(self)
#   on Changed(order: Order), do: io.print("order #{order.id} is paid: #{order.is_paid}")
# end
#
# fn follow(page: Address[Page]) do
#   topics.watch(ORDERS, order -> page |> cast Changed(order))
# end
#
# fn pay(order: Order) do
#   topics.publish(ORDERS, order with (is_paid: true))
# end
# \`\`\`
#
# News are only for those who listen at that moment, and nobody keeps them. What must not get lost is
# a matter for \`jobs\`, and what somebody wants to know later belongs in a database.

import results

## What news are about, each of them a \`T\`. Everybody who uses the same name means the same topic, so a
## constant is a good place for it.
pub struct Topic[T] do
  name: String
  is_across: Bool
end

extern fn opener() Address
# Nothing comes at first, but the runtime needs to know its type.
extern fn begin[T](topic: Topic[T]) Result[Option[T], String]
extern fn take[T](topic: Topic[T]) Option[T]
extern fn send[T](value: T, topic: Topic[T])

## The topic with this name in this program. Its values can be of any type, but for what only means
## something where it is, like functions and tables.
pub fn topic[T](name: String) Topic[T], do: Topic(name:, is_across: false)

## The same for all nodes of a cluster: whoever listens on another node hears it too. Without a cluster
## it is like \`topic\`.
pub fn across_nodes[T](name: String) Topic[T], do: Topic(name:, is_across: true)

## Tells everybody who listens, also an actor that listens to itself. It waits for nobody, and does next
## to nothing if nobody listens.
pub fn publish[T](topic: Topic[T], value: T), do: send(value, topic)

## Listens from now on, until the actor that called this ends, or somebody sends \`Close\` to what this
## gives. \`tell\` mostly sends a message, which has the type that the actor likes:
## \`topics.watch(ORDERS, order -> page |> cast Changed(order))\`.
##
## - What one actor publishes comes in that order.
## - \`tell\` runs in an actor of its own. If it is too slow, up to 1,000 values or 16 MB wait for it. After
##   that it loses the oldest ones, and nobody else notices. The log says so.
## - Values from another node can get lost with the connection to it.
pub fn watch[T](topic: Topic[T], tell: fn(T)) Address[Watch] do
  watch = spawn Watch(opener(), () -> results.map(begin(topic), _ -> true), () -> tell_some(topic, tell, AT_ONCE))
  match call Begin on watch do
    Ok(_) -> watch
    Err(why) -> panic(why)
  end
end

# So many are told before it looks whether it should end.
AT_ONCE = 100

# Gives whether there may be more.
fn tell_some[T](topic: Topic[T], tell: fn(T), left: Int) Bool do
  if left == 0 do
    return true
  end
  match take(topic) do
    Some(value) -> do
      tell(value)
      tell_some(topic, tell, left - 1)
    end
    None -> false
  end
end

## What \`watch\` gives.
pub server Watch(owner: Address, begin: fn() Result[Bool, String], work: fn() Bool) do
  on Start, do: monitor owner

  on Begin Result[Bool, String], do: begin()

  # The runtime sends this when there is something new.
  on Ready() do
    if work() do
      cast Ready() on self
    end
  end

  ## Listens no more.
  on Close(), do: stop

  on Down(_, _), do: stop
end
`,

  traces: `# Follows one request through all actors that have a part in it, and into other servers.
#
# \`\`\`swarm
# #| fn charge(order: Int) Int, do: order
# #| order = 7
# receipt = traces.span("charge card", {"order": order}, () -> charge(order))
# \`\`\`
#
# It needs a collector of OpenTelemetry: \`OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318\`.
# Without one, these functions do nothing and cost next to nothing.
#
# Most of it comes by itself: a span for each request to an \`HttpServer\`, for each request to
# another server, for each \`call\` and \`cast\` that follows from them, and for each task. What the
# program writes to its log belongs to the span it is in.

## Runs a function as a step of its own, with a name that says what it does. Outside of any request
## a new trace begins with it.
pub fn span[A](name: String, work: fn() A) A do
  number = begin(name)
  defer finish(number)
  work()
end

## The same, with values that say more about it: a map, or a struct where they have different
## types.
pub fn span[A, B](name: String, values: B, work: fn() A) A do
  span(name, () -> do
    note(values)
    work()
  end)
end

## Adds values to the step that runs now. In a route, that is the request.
pub extern fn note[A](values: A)

## Gives the step that runs now another name. In a route, that is the request, which is only
## called \`GET\` without this: \`traces.rename("GET /users/:id")\`.
pub extern fn rename(name: String)

## The number of the trace, to show it to whoever reports a problem.
pub extern fn id() Option[String]

extern fn begin(name: String) Int
extern fn finish(number: Int)
`,

  validations: `# Rules for the values of a type, noted where the type is declared.
#
# \`\`\`swarm
# struct SignUp do
#   @validations.Min(Fixed(3))
#   @validations.Max(Config("MAX_NAME_LENGTH"))
#   name: String
#   @validations.Email
#   email: String
# end
# \`\`\`
#
# By themselves they are only notes. \`validations.json\`, \`validations.form\` and \`validations.check\` look at them,
# and find everything that is wrong, not only the first thing. A rule stands before a field or
# before a \`newtype\`, and then it holds wherever that type does. In an \`Option\` it only counts
# if there is something.
#
# What no annotation can say, a type says with the trait \`Rules\`, and all of these functions find that too:
#
# \`\`\`swarm
# struct Trip do
#   from: Int
#   to: Int
# end
#
# impl Rules for Trip do
#   fn of(trip), do: [At("to", trip.from <= trip.to, "is before the start")]
# end
# \`\`\`

import lists
import maps

## Where the number of a rule comes from. What has no number of its own here is asked for by its
## key each time something is checked.
pub type Limit =
  | Fixed(value: Int)
  | Config(key: String)

## The least a number can be, or how many characters, bytes, items or entries there have to be.
pub annotation Min(limit: Limit)

## The most a number can be, or how many characters, bytes, items or entries there can be.
pub annotation Max(limit: Limit)

## A text that looks like the address of a mailbox. Only a mail tells whether it is one.
pub annotation Email

## A text that is the address of a page, with \`http://\` or \`https://\`.
pub annotation Url

## A text that all of a pattern of the module \`regex\` fits, and what to say if it does not:
## \`@validations.Pattern(r"[a-z0-9-]+", "only has small letters, digits and \`-\`")\`.
pub annotation Pattern(pattern: String, message: String)

## Something that has to be true, and what to say if it is not. The problem of \`Holds\` stands at the
## whole value, and that of \`At\` at a field of it, or at something in there, like \`lines[2]\`.
pub type Rule =
  | Holds(is_true: Bool, message: String)
  | At(field: String, is_true: Bool, message: String)

## Rules of a type in the program itself, for a value or between its fields. They hold wherever the
## type does. All are asked for each time, also if others are broken already.
pub trait Rules do
  fn of(value: Self) List[Rule]
end

## One thing that is wrong, and where: \`address.lines[2]\`. The path of the whole value is empty.
pub struct Problem do
  path: String
  message: String
end

extern fn read[A](text: String) Result[A, List[Problem]]
extern fn read_form[A](text: String) Result[A, List[Problem]]
extern fn keys[A](value: A) List[String]

# What looking at a value finds, in the order of its parts: something wrong, or a value whose type
# has an \`impl Rules\`. \`names\` has the fields that go by another name in JSON.
type Step =
  | Broken(problem: Problem)
  | Ask(path: String, names: Map[String, String], rules: fn() List[Rule])

extern fn steps[A](value: A, limits: Map[String, Int], is_json: Bool) List[Step]
extern fn placed(path: String, at: String, names: Map[String, String]) String

## Reads a text in JSON right into a type, and checks its rules. The rules are looked at once
## everything has the right type.
pub fn json[A](text: String) Result[A, List[Problem]], do: checked(read(text)?, _ -> None, true)

## The same for rules with a \`Config\`: \`look\` gives the number for a key, for example by asking
## an actor. It is asked once for every key. Without a number the rule counts as broken.
pub fn json[A](text: String, look: fn(String) Option[Int]) Result[A, List[Problem]] do
  checked(read(text)?, look, true)
end

## The same for the body of an HTML form. A field that was left empty is \`None\` in an \`Option\`, a
## box is a \`Bool\`, and a \`List\` has all fields with its name.
pub fn form[A](text: String) Result[A, List[Problem]], do: checked(read_form(text)?, _ -> None, false)

## The same for rules with a \`Config\`.
pub fn form[A](text: String, look: fn(String) Option[Int]) Result[A, List[Problem]] do
  checked(read_form(text)?, look, false)
end

## Checks the rules of a value that is there already, and gives it back.
pub fn check[A](value: A) Result[A, List[Problem]], do: checked(value, _ -> None, false)

## The same for rules with a \`Config\`.
pub fn check[A](value: A, look: fn(String) Option[Int]) Result[A, List[Problem]] do
  checked(value, look, false)
end

fn checked[A](value: A, look: fn(String) Option[Int], is_json: Bool) Result[A, List[Problem]] do
  found = steps(value, limits(keys(value), look, {}), is_json)
  match lists.reduce(found, [], (all, step) -> all + problems(step)) do
    [] -> Ok(value)
    all -> Err(all)
  end
end

fn problems(step: Step) List[Problem]
fn problems(Broken(problem)), do: [problem]
fn problems(Ask(path, names, rules)) do
  rules()
    |> lists.filter(rule -> not rule.is_true)
    |> lists.map(rule -> match rule do
      Holds(_, message) -> Problem(path:, message:)
      At(field, _, message) -> Problem(path: placed(path, field, names), message:)
    end)
end

fn limits(keys: List[String], look: fn(String) Option[Int], found: Map[String, Int]) Map[String, Int]
fn limits([], _, found), do: found
fn limits([key | rest], look, found) do
  match look(key) do
    Some(n) -> limits(rest, look, maps.put(found, key, n))
    None -> limits(rest, look, found)
  end
end
`,

  yaml: `# Data as text in YAML 1.2. It gives the same \`Json\` as the module \`json\`.

## What a field or a shape is called in YAML, if it has another name there.
pub annotation Name(value: String)

## Reads a text in YAML 1.2 right into a type, as \`json.read\` does.
pub extern fn read[A](text: String) Result[A, String]

## Reads a text in YAML 1.2. The error says where the mistake is.
pub extern fn parse(text: String) Result[Json, String]

## Reads a text with several documents, which \`---\` keeps apart.
pub extern fn parse_all(text: String) Result[List[Json], String]

## Any value as a text in YAML.
pub extern fn write[A](value: A) String
`,
};
