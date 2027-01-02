/**
 * The library of Eciton, as it stands in the language itself. It is not edited here:
 * `npm run library -- update <folder>` takes it over from there, and `compare` says what is new.
 */
export const SOURCES = {
  actors: `# Message passing between actors, and functions to inspect and limit them. \`call\`, \`cast\`, \`!\` and
# \`!?\` need no import.

## Sends a message without waiting, and returns the address, for use in a pipeline. \`to ! Message()\` is the
## short form. With \`delay\`, the message is sent after that many milliseconds.
pub extern fn cast[M](to: Address, message: M) Address
pub extern fn cast[M](to: Address, message: M, delay: Int) Address

## Sends a message and waits for the reply. \`to !? Message()\` is the short form. \`limit\` is the
## timeout in milliseconds, by default 5 seconds.
pub extern fn call[M, R](to: Address, message: M) R
pub extern fn call[M, R](to: Address, message: M, limit: Int) R

## Returns \`true\` if the actor is still running.
pub extern fn alive(address: Address) Bool

## Returns the same address, typed as \`kind\`, if it belongs to this kind of actor, or to one that implements this
## protocol. This also works for an actor that has ended, so \`Down\` can use it: \`actors.as(who, Guest)\`.
pub extern fn as(address: Address, kind: Address) Option[Address]

## Sets the memory limit of the current actor, in bytes. Above it the actor crashes, and the others keep
## running. The default is a quarter of the memory limit of the program. Only \`main\` has no limit.
pub extern fn limit_memory(bytes: Int)

## Sets a time limit for the current actor, in milliseconds from now. After that it crashes. In an
## actor the limit applies to the current message, and not to the next one. A request to an
## \`HttpServer\` starts with 60 seconds, and its route can set another limit.
pub extern fn limit_time(milliseconds: Int)

## Returns the addresses in a registry.
pub extern fn registered(names: fn(String) Address) List[Address]

## A caller that waits for a reply of type \`R\`, for deferred replies. \`on Take() R from caller do\` binds it, and
## the actor stores it to reply later. Any actor that has it can reply, and only the first reply counts. When
## nobody holds a reference to it any more, the caller is told that no reply will come.
pub struct Caller[R] do
end

## Sends a deferred reply. Returns \`true\` if the caller was still waiting: not after another reply, not
## after its timeout, not when it has ended, and not after a \`cast\`. For a message without a
## return type, leave out \`value\`.
pub extern fn reply[R](to: Caller[R], value: R) Bool
pub extern fn reply(to: Caller[Void]) Bool

## Returns the address of the waiting caller, to \`monitor\` it.
pub extern fn address[R](caller: Caller[R]) Address
`,

  archives: `# Zip and tar archives, on the disk and in memory. An archive can come from anybody: names that lead out of the folder, like
# \`../../x\`, are an \`Err\`, and there is always a limit for what comes out.

## Packs everything in a folder into a file. The end of \`path\` says what it becomes: \`.zip\`, \`.tar\`, \`.tar.gz\` or
## \`.tgz\`. Links are kept as links, and never followed. The file is there when it is complete, and replaces an old one.
## A zip has room for 4 GB and 65,534 files.
##
## \`\`\`eciton
## _ = archives.pack("site", "site.tar.gz")
## \`\`\`
pub extern fn pack(folder: String, path: String) Result[Void, String]

## Unpacks an archive into a folder, which is created if it does not exist. The content says whether it is a zip, a tar or a
## \`.tar.gz\`. No more than 1 GB comes out.
##
## \`\`\`eciton
## _ = archives.unpack("upload.zip", "films")
## \`\`\`
pub fn unpack(path: String, folder: String) Result[Void, String], do: unpack(path, folder, 1_000_000_000)

## The same with another limit in bytes. There can also be no more than 100,000 files.
##
## - Nothing is written outside of the folder: names and links that lead out of it are an \`Err\`, and so are devices.
## - Files that exist are replaced. A link that stands in the way of a file is replaced too, and one in the way of a
##   folder is an \`Err\`.
## - Files get their permissions, but never the right to run as another user.
## - After an \`Err\`, what was unpacked before it stays. With \`files.temp_folder\` and \`files.rename\`, it is all or
##   nothing.
pub extern fn unpack(path: String, folder: String, most: Int) Result[Void, String]

## Creates a zip of files, by their names. The same files always result in the same bytes.
##
## \`\`\`eciton
## packed = archives.zip({"a.txt": b"one", "folder/b.txt": b"two"})?
## archives.unzip(packed, 1_000)?["folder/b.txt"]  # => b"two"
## \`\`\`
pub extern fn zip(files: Map[String, Bytes]) Result[Bytes, String]

## Returns the files of a zip, by their names. More than \`most\` bytes or 100,000 files are an \`Err\`, as a small archive can
## expand to very much (a zip bomb). Folders and links are left out.
pub extern fn unzip(data: Bytes, most: Int) Result[Map[String, Bytes], String]

## Creates a tar of files, by their names. \`bytes.gzip\` makes a \`.tar.gz\` of it.
pub extern fn tar(files: Map[String, Bytes]) Result[Bytes, String]

## Returns the files of a tar, like \`unzip\`. A \`.tar.gz\` is decompressed first, with a limit too:
## \`bytes.gunzip(data, most)? |> archives.untar(most)\`.
pub extern fn untar(data: Bytes, most: Int) Result[Map[String, Bytes], String]
`,

  args: `# Parses command-line arguments into a struct: each field is an option, and its type decides which values are valid.
#
# \`\`\`eciton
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
# parses \`notes.txt -n 5 --verbose\`. A field \`dry_run\` becomes \`--dry-run\`. A Bool is a flag without a value, and
# \`--no-verbose\` turns it off. A List can be repeated. \`--help\` shows all options
# with their \`##\` comments, and the rules of \`validations\` are checked too, unless they need \`look\`.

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

## A short option with one letter, as in \`-p 8080\`.
pub annotation Short(letter: String)

## A positional argument, given without the name of the field. A List takes all remaining arguments.
pub annotation Positional

## Why parsing returned no options: the user asked for help, or an argument is invalid.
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

## Parses the command-line arguments of this program.
pub fn read[A](of: Type[A]) Result[A, Stop], do: parse(of, system.args())

## Parses any list of arguments, for example in a test.
pub fn parse[A](of: Type[A], words: List[String]) Result[A, Stop] do
  parts = lists.map(reflection.fields(of), part)
  match gather(words, parts, {}) do
    Ok(found) -> finish(of, parts, found)
    Err(Help(_)) -> Err(Help(help(of)))
    Err(wrong) -> Err(wrong)
  end
end

## Returns the options, or exits: with the help text and exit code 0, or with the error message on standard error and exit code 2.
pub fn or_exit[A](read: Result[A, Stop]) A
pub fn or_exit(Ok(options)), do: options
pub fn or_exit(Err(Help(text))), do: leave(text, 0)
pub fn or_exit(Err(Wrong(problem))), do: leave("#{problem}\\nTry --help", 2)

## Returns the text that \`--help\` shows.
pub fn help[A](of: Type[A]) String, do: help(of, program())

## Returns that text for a program that has another name, or for one of its subcommands: \`args.help(Add, "notes add")\`.
pub fn help[A](of: Type[A], program: String) String do
  parts = lists.map(reflection.fields(of), part)
  placed = lists.filter(parts, p -> p.is_placed)
  usage = lists.join(["Usage:"] + lists.filter([program], name -> name != "") + ["[options]"] + lists.map(placed, usage_of), " ")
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
  if code == 0 do io.print(text) else io.print_error(text) end
  system.exit(code)
end

# What this program is called, or "" if it has no name.
extern fn program() String

# ---- the option for a field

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

# ---- parsing the arguments, one after another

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

# ---- building the struct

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

# The default values of flags and lists.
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

  assert: `# Assertions for tests. A test that crashes has failed.

import math
import time

## Crashes if \`ok\` is \`false\`.
pub extern fn is_true(ok: Bool)

## Crashes if \`got\` and \`want\` are not equal.
pub extern fn equal[A](got: A, want: A)

## Waits until \`is_so\` returns \`true\`, and crashes if that takes longer than five seconds. This is for what happens
## in another actor at some time, like the effect of a \`cast\`:
##
## \`\`\`eciton
## #| import assert
## #| import tables
## #| test "the total arrives" do
## #|   totals: Table[String, Int] = tables.new()
## #|   _ = spawn Adder(totals)
## assert.eventually(() -> tables.get(totals, "ada") == Some(3))
## #| end
## #| actor Adder(totals: Table[String, Int]) do
## #|   on Start, do: tables.put(totals, "ada", 3)
## #| end
## \`\`\`
##
## The function is called again and again, every 5 ms with this limit, so it should only look. After \`time.pause\` the time
## is that of the paused clock.
pub fn eventually(is_so: fn() Bool), do: eventually(is_so, 5_000)

## The same with another limit in milliseconds.
pub fn eventually(is_so: fn() Bool, limit: Int), do: wait_for(is_so, limit, time.ticks())

## Waits until \`get\` returns \`want\`, and otherwise fails like \`equal\`, with what it returned last. The limit is five seconds.
##
## \`\`\`eciton
## #| import assert
## #| actor Ear do
## #|   state heard: List[String] = []
## #|   on Say(word: String), do: next with (heard: heard + [word])
## #|   on Heard List[String], do: heard
## #| end
## #| test "words arrive" do
## #|   ear = spawn Ear()
## #|   cast Say("hi") on ear
## assert.eventually_equal(() -> call Heard on ear, ["hi"])
## #| end
## \`\`\`
pub fn eventually_equal[A](get: fn() A, want: A), do: eventually_equal(get, want, 5_000)

## The same with another limit in milliseconds.
pub fn eventually_equal[A](get: fn() A, want: A, limit: Int), do: wait_for_equal(get, want, limit, time.ticks())

fn wait_for_equal[A](get: fn() A, want: A, limit: Int, since: Int) do
  is_late = time.ticks() - since >= limit
  got = get()
  if got != want do
    if is_late do
      equal(got, want)
    end
    rest(limit, since)
    wait_for_equal(get, want, limit, since)
  end
end

fn wait_for(is_so: fn() Bool, limit: Int, since: Int) do
  # In this order, so it is called once more after the last pause.
  is_late = time.ticks() - since >= limit
  if not is_so() do
    if is_late do
      panic("this was still not true after #{limit} ms")
    end
    rest(limit, since)
    wait_for(is_so, limit, since)
  end
end

# Often enough to be fast, and at most about a thousand times.
fn rest(limit: Int, since: Int) do
  pause = math.max(limit / 1000, 5)
  time.sleep(math.min(pause, math.max(since + limit - time.ticks(), 1)))
end
`,

  assets: `# Files embedded into the program at compile time: pages, templates, migrations, pictures. So \`eciton run\` and
# an executable from \`eciton build\` have the same ones, and there are no extra files
# to deploy.
#
# \`\`\`eciton
# PAGE = assets.text("templates/page.html")
#
# fn main(), do: io.print(strings.replace(PAGE, "{name}", "Ada"))  # => <h1>Hello Ada</h1>
# \`\`\`
#
# A path is relative to the folder with the \`eciton.toml\`, or to that of the package that it is written in. It has
# to be a literal, and a missing file is a compile-time error. Later changes on the disk
# do not affect a running program.
#
# The limit is 64 MB for all of them together, and they stay in memory. A constant holds them once for all
# actors. For larger files, or paths only known at runtime, there is the module \`files\`.

## Returns the contents of a file as a string. The file has to be valid UTF-8.
pub extern fn text(path: String) String

## Returns the contents of a file as bytes, for binary files.
pub extern fn bytes(path: String) Bytes

## Returns all files in a folder, recursively, as a map from relative path to contents, sorted by
## name. Hidden files, whose names start with a dot, are left out.
##
## \`\`\`eciton
## MIGRATIONS = assets.folder("migrations")
##
## fn main(), do: io.print(maps.keys(MIGRATIONS))  # => ["1_users.sql", "2_notes.sql"]
## \`\`\`
pub extern fn folder(path: String) Map[String, Bytes]
`,

  bytes: `# Binary data, as in files and network protocols. \`Bytes\` are immutable: every function returns new
# ones. \`strings.bytes\` and \`strings.from_bytes\` convert between strings and bytes.

## Returns the number of bytes, in constant time.
pub extern fn length(data: Bytes) Int

## Returns \`true\` if there are no bytes.
pub extern fn is_empty(data: Bytes) Bool

## Returns the byte at the index \`position\`, from 0 to 255, or \`None\` if it is out of bounds. Indices start at 0.
##
## \`\`\`eciton
## bytes.at(b"abc", 0)  # => Some(97)
## \`\`\`
pub extern fn at(data: Bytes, position: Int) Option[Int]

## Returns the slice from the index \`from\` up to \`to\`, exclusive. Indices out of bounds are
## clamped. The slice shares the underlying buffer, so nothing is copied.
##
## \`\`\`eciton
## bytes.slice(b"abcd", 1, 3)  # => b"bc"
## \`\`\`
pub extern fn slice(data: Bytes, from: Int, to: Int) Bytes

## Returns the index of the first occurrence of \`part\`, or \`None\` if there is none.
##
## \`\`\`eciton
## bytes.find(b"abc", b"c")  # => Some(2)
## \`\`\`
pub extern fn find(data: Bytes, part: Bytes) Option[Int]

## Returns the index of the last occurrence of \`part\`, or \`None\` if there is none.
pub extern fn find_last(data: Bytes, part: Bytes) Option[Int]

## Returns \`true\` if \`data\` starts with the prefix \`start\`.
pub extern fn starts_with(data: Bytes, start: Bytes) Bool

## Concatenates a list of \`Bytes\`.
##
## \`\`\`eciton
## bytes.join([b"a", b"b"])  # => b"ab"
## \`\`\`
pub extern fn join(parts: List[Bytes]) Bytes

## Converts a list of numbers to bytes.
pub extern fn from_list(numbers: List[U8]) Bytes

## Converts bytes to a list of numbers.
pub extern fn to_list(data: Bytes) List[U8]

## Encodes bytes as Base64, with four characters for three bytes. JSON has no type for binary data, so it needs this.
##
## \`\`\`eciton
## bytes.to_base64(b"eciton")  # => "ZWNpdG9u"
## \`\`\`
pub extern fn to_base64(data: Bytes) String

## Decodes Base64. Returns an \`Err\` if \`text\` is invalid.
pub extern fn from_base64(text: String) Result[Bytes, String]

## Encodes bytes as Base64 for URLs and file names, as in a JSON Web Token: with \`-\` and \`_\` instead of \`+\` and \`/\`, and without \`=\`
## at the end.
##
## \`\`\`eciton
## bytes.to_base64_url(b"\\xfb\\xff~")  # => "-_9-"
## \`\`\`
pub fn to_base64_url(data: Bytes) String do
  to_base64(data) |> strings.replace("+", "-") |> strings.replace("/", "_") |> strings.replace("=", "")
end

## Decodes Base64 for URLs, with or without \`=\` at the end. Returns an \`Err\` if \`text\` is invalid.
pub fn from_base64_url(text: String) Result[Bytes, String] do
  if strings.contains(text, "+") or strings.contains(text, "/") do
    return Err("this is no Base64 for URLs")
  end
  plain = regex.replace(text, r"=+$", "") |> strings.replace("-", "+") |> strings.replace("_", "/")
  missing = math.mod(-strings.length(plain), 4)
  from_base64(plain + strings.repeat("=", missing)) |> results.map_err(_ -> "this is no Base64 for URLs")
end

## Compresses bytes with gzip, the format of \`.gz\` files. Data with repetitions gets small, like text and JSON, while
## pictures and videos are compressed already.
##
## \`\`\`eciton
## packed = bytes.gzip(b"many many many words")
## bytes.gunzip(packed, 1000)  # => Ok(b"many many many words")
## \`\`\`
pub extern fn gzip(data: Bytes) Bytes

## Decompresses gzip data. A few bytes can expand to very many (a zip bomb), so more than \`most\` bytes of output
## are an \`Err\`, and so is corrupt or truncated data.
pub extern fn gunzip(data: Bytes, most: Int) Result[Bytes, String]

## Compresses bytes with DEFLATE, which is what gzip has inside, without its head and its checksum. For formats that have it as a
## part, like zlib, PNG and PDF.
pub extern fn deflate(data: Bytes) Bytes

## Decompresses DEFLATE data, up to \`most\` bytes. What follows after its end is ignored, like the checksum of zlib. Zlib
## has two bytes in front, which have to be cut off:
##
## \`\`\`eciton
## zlib = bytes.from_base64("eJzLSM3JyQcABiwCFQ==") |> results.unwrap
## bytes.inflate(bytes.slice(zlib, 2, bytes.length(zlib)), 1000)  # => Ok(b"hello")
## \`\`\`
pub extern fn inflate(data: Bytes, most: Int) Result[Bytes, String]

## Encodes bytes as hexadecimal, with two digits for each byte, like \`ff00\`.
##
## \`\`\`eciton
## bytes.to_hex(b"az")  # => "617a"
## \`\`\`
pub extern fn to_hex(data: Bytes) String

## Decodes hexadecimal digits. Returns an \`Err\` if \`text\` is invalid.
pub extern fn from_hex(text: String) Result[Bytes, String]
`,

  clib: `# Command-line programs with subcommands, like \`git add\` and \`git log\`.
#
# \`\`\`eciton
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
# Each command has a struct for its options, as in \`args\`. \`notes --help\` lists the commands, and
# \`notes add --help\` the options of one.

import args
import io
import lists
import math
import reflection
import results
import strings
import system

## A subcommand, created with \`clib.command\` or \`clib.simple\`.
pub struct Command do
  name: String
  about: String
  start: fn(String, List[String]) Result[Void, End]
end

## Why a program ends early: the user asked for help, the arguments are invalid, or the command
## returned an error.
pub type End =
  | Asked(help: String)
  | Misused(problem: String)
  | Failed(reason: String)

## Creates a command with options, which are the struct \`of\`. The \`##\` comment of the struct is its description.
pub fn command[A](name: String, of: Type[A], run: fn(A) Result[Void, String]) Command do
  Command(name:, about: strings.replace(reflection.docs(of), "\\n", " "), start: (program, words) -> do
    match args.parse(of, words) do
      Ok(options) -> run(options) |> results.map_err(reason -> Failed(reason))
      Err(Help(_)) -> Err(Asked(args.help(of, "#{program} #{name}")))
      Err(Wrong(problem)) -> Err(Misused("#{problem}\\nTry #{program} #{name} --help"))
    end
  end)
end

## Creates a command without options.
pub fn simple(name: String, about: String, run: fn() Result[Void, String]) Command do
  Command(name:, about:, start: (program, words) -> do
    match words do
      [] -> run() |> results.map_err(reason -> Failed(reason))
      ["--help" or "-h"] -> Err(Asked("#{about}\\n\\nUsage: #{program} #{name}"))
      [word | _] -> Err(Misused("nothing takes \`#{word}\`\\nTry #{program} #{name} --help"))
    end
  end)
end

## Parses the command-line arguments and runs the command. The exit code is 0 on success, 1 if the command
## fails, and 2 if the arguments are invalid.
pub fn run(program: String, about: String, commands: List[Command]) do
  match start(program, about, commands, system.args()) do
    Ok() -> None
    Err(Asked(text)) -> leave(text, 0)
    Err(Misused(problem)) -> leave(problem, 2)
    Err(Failed(reason)) -> leave(reason, 1)
  end
end

## Parses and runs any list of arguments, for example in a test.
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

## Returns the text that \`--help\` shows.
pub fn help(program: String, about: String, commands: List[Command]) String do
  width = lists.reduce(commands, 0, (most, one) -> math.max(most, strings.length(one.name)))
  rows = lists.map(commands, one -> "  #{pad(one.name, width)}  #{one.about}")
  lists.join([about, "", "Usage: #{program} <command>", ""] + rows + ["", "Try #{program} <command> --help"], "\\n")
end

fn pad(text: String, width: Int) String do
  if strings.length(text) < width do pad(text + " ", width) else text end
end

fn leave(text: String, code: Int) Option[Void] do
  if code == 0 do io.print(text) else io.print_error(text) end
  system.exit(code)
end
`,

  cluster: `# Distributed programs, like in Erlang: actors on several machines send messages to each other wherever
# they run, and share registries. Nodes discover each other, so scaling out means only
# starting one more.
#
# \`\`\`eciton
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
# #| actor Room(name: String) do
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

## The configuration of a node. A node is a program that belongs to a cluster, and all nodes run the
## same program, or versions of it.
pub struct Settings do
  ## Returns the addresses of other nodes, as \`host:port\`. It is called every 5 seconds, so nodes can join and
  ## leave. The node's own address may be among them. See \`dns\` and \`fixed\`.
  find: fn() List[String]
  ## The shared secret: only nodes with the same one connect. At least 16 characters, as from \`openssl rand -hex 32\`.
  secret: String
  ## The port on which this node listens for others.
  port: Int = 7000
  ## The name of the node in logs. The default is the host name.
  name: String = ""
  ## Rejects nodes whose message types differ from those of this one. Without this, only the messages
  ## that differ cannot be sent there.
  strict: Bool = false
  ## For a program that only observes the cluster, like a dashboard. It can be another program than
  ## the nodes, and may join and leave: \`nodes\`, \`watch\` and \`wait_for\` do not include it.
  observer: Bool = false
end

## A node of a cluster. Its \`id\` is new each time that it starts, so two nodes can
## have the same name.
pub struct Node do
  name: String
  id: String
end

## An actor that is notified when nodes join and leave. \`cluster.watch(self)\` subscribes it.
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

## The metrics of a node, as \`eciton top\` shows them. Counters are cumulative from the start of the program,
## so the difference between two reports is what happened in between. Times are in nanoseconds, and
## memory is in bytes.
pub struct Report do
  node: Node
  ## The name of the program.
  name: String
  pid: Int
  uptime: Int
  ## The CPU time, summed over all cores.
  cpu: Int
  memory: Int
  ## How many threads run actors, and how many actors are ready and wait for a thread.
  threads: Int
  ready: Int
  ## Open connections, and connections that were refused because of a limit.
  connections: Int
  refused: Int
  ## A histogram of the durations of HTTP requests: how many took up to as many seconds as \`bounds\` has at the same
  ## index. The last item counts those above all bounds.
  requests: List[Int]
  bounds: List[Float]
  ## How many requests ended with a status of 500 or more.
  errors: Int
  ## Actors, grouped by kind.
  kinds: List[Kind]
  ## The connection to each other node.
  nodes: List[Way]
  ## Why actors crashed, for the last 100 places in the code where that happened.
  crashes: List[Crash]
end

## All crashes of the same kind of actor at the same place in the code, in a \`Report\`.
pub struct Crash do
  name: String
  ## The source location, like \`src/shop.etn:45\`. Empty if it is unknown.
  place: String
  ## The reason of the last crash. It can contain user input, and is truncated.
  reason: String
  count: Int
  ## The time of the last crash, in milliseconds since 1970.
  last: Int
end

## All actors of a node that run the same actor, or are tasks, in a \`Report\`.
pub struct Kind do
  name: String
  alive: Int
  started: Int
  crashed: Int
  ## The number of processed messages.
  handled: Int
  ## How long they ran.
  busy: Int
  ## Messages in the mailboxes: of all these actors, and of the one with the most.
  waiting: Int
  longest: Int
  ## Memory of their own values: of all these actors, and of the one with the most.
  memory: Int
  largest: Int
end

## The connection between a node and another one, in a \`Report\`.
pub struct Way do
  name: String
  ## The round-trip time. 0 if it is not known yet.
  latency: Int
  ## Bytes sent, received, and still waiting to be sent.
  sent: Int
  received: Int
  unsent: Int
end

REPORTS: Topic[Report] = topics.across_nodes("eciton.reports")

## Makes this program a node of a cluster. It does not block until others are there: alone, it works like any
## program, and keeps looking for them. From here on, registries \`across nodes\` are shared by all
## nodes, and an address reaches its actor on any node.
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

## Discovers nodes through a DNS name that resolves to all of them, like a service in Docker Compose, or a
## headless service in Kubernetes: \`cluster.dns("chat:7000")\`.
pub fn dns(address: String) fn() List[String], do: () -> look_up(address)

fn look_up(address: String) List[String] do
  match addresses(address) do
    Ok(all) -> all
    Err(why) -> panic("cannot look up #{address}: #{why}")
  end
end

## Uses a fixed list of addresses: \`cluster.fixed(["10.0.0.1:7000", "10.0.0.2:7000"])\`.
pub fn fixed(addresses: List[String]) fn() List[String], do: () -> addresses

## Returns this node.
pub fn node() Node do
  match lists.first(all_nodes()) do
    Some(node) -> node
    None -> panic("this program belongs to no cluster. \`cluster.join\` makes it a node")
  end
end

## Returns all connected nodes, with this one as the first.
pub fn nodes() List[Node], do: all_nodes()

## Returns the node on which an actor runs, or \`None\` if that node is gone, or without a cluster.
pub fn node_of(address: Address) Option[Node], do: home(address)

## Waits until the cluster has \`count\` nodes, including this one. \`limit\` is the timeout in milliseconds. For
## programs that should not start alone.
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

## Subscribes an actor to \`NodeUp\` and \`NodeDown\`. It gets \`NodeUp\` at once for each node that
## is connected already, but not for its own.
pub fn watch(watcher: Address[Watcher]) do
  hub = options.then(hub(), hub -> actors.as(hub, Hub))
  match hub do
    Some(hub) -> cast Watch(watcher) on hub
    None -> panic("this program belongs to no cluster. \`cluster.join\` makes it a node")
  end
end

## Calls \`tell\` once a second with the report of each node, including this one, until the calling actor ends or
## the returned address gets a \`Close\`. Nodes that nobody watches like this do no work for it.
## An \`observer\` sends no reports about itself.
##
## \`cluster.watch_reports(report -> board |> cast Arrived(report))\`
pub fn watch_reports(tell: fn(Report)) Address[topics.Watch], do: topics.watch(REPORTS, tell)

# Notifies all watchers about nodes. The runtime sends \`Changed\`.
actor Hub do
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

# Looks for nodes periodically. The function of the program runs in a task, so nothing else ends if
# it crashes.
actor Seeker(find: fn() List[String]) do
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

# Publishes the report of this node, if anybody subscribed to it.
actor Reporter do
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

  cron: `# Schedules like those of cron: every night at three, on the first of a month, every quarter of an hour on weekdays. For a
# fixed interval, \`cast ... after\` is enough. What must not be missed while the program is not running belongs into \`jobs.schedule\`.

import lists
import log
import maps
import math
import options
import results
import strings
import tasks
import time

## The times at which something happens. \`cron.parse\` returns one.
pub struct Schedule do
  minutes: List[Int]
  hours: List[Int]
  days: List[Int]
  months: List[Int]
  # From 0 for Sunday to 6.
  weekdays: List[Int]
  # Whether one of the two is enough, as both have a restriction.
  is_either: Bool
end

MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]
SHORT = {
  "@hourly": "0 * * * *",
  "@daily": "0 0 * * *",
  "@weekly": "0 0 * * 0",
  "@monthly": "0 0 1 * *",
  "@yearly": "0 0 1 1 *",
}

## Parses the five fields of a cron expression: minute, hour, day of the month, month and day of the week.
##
## - A field is \`*\` for all, a number, a range like \`9-17\`, or a list of them like \`0,30\`. \`/\` sets a step: \`*/15\`.
## - Months and days of the week can have names, like \`jan\` and \`mon-fri\`. Sunday is 0 or 7.
## - If both the day of the month and the day of the week are restricted, one of them is enough, as in every cron.
## - \`@hourly\`, \`@daily\`, \`@weekly\`, \`@monthly\` and \`@yearly\` are short forms.
##
## \`\`\`eciton
## cron.parse("*/15 9-17 * * mon-fri") |> results.is_ok  # => true
## cron.parse("61 * * * *")  # => Err("\`61\` is no minute, which goes from 0 to 59")
## \`\`\`
pub fn parse(text: String) Result[Schedule, String] do
  fields = options.unwrap_or(maps.get(SHORT, text), text) |> strings.split(" ") |> lists.filter(field -> field != "")
  match fields do
    [minute, hour, day, month, weekday] -> do
      weekdays = field(weekday, "day of the week", 0, 7, WEEKDAYS)? |> lists.map(n -> n % 7) |> lists.unique
      Ok(Schedule(
        minutes: field(minute, "minute", 0, 59, [])?,
        hours: field(hour, "hour", 0, 23, [])?,
        days: field(day, "day of the month", 1, 31, [])?,
        months: field(month, "month", 1, 12, MONTHS)?,
        weekdays:,
        is_either: not strings.starts_with(day, "*") and not strings.starts_with(weekday, "*"),
      ))
    end
    _ -> Err("\`#{text}\` needs five fields: minute, hour, day of the month, month and day of the week, like \`0 3 * * *\`")
  end
end

fn field(text: String, what: String, from: Int, to: Int, names: List[String]) Result[List[Int], String] do
  strings.split(text, ",")
    |> lists.map(part -> numbers(part, what, from, to, names))
    |> results.all
    |> results.map(all -> lists.flatten(all) |> lists.unique |> lists.sort)
end

fn numbers(part: String, what: String, from: Int, to: Int, names: List[String]) Result[List[Int], String] do
  range, step = match strings.split(part, "/") do
    [range] -> (range, 1)
    [range, step] -> (range, strings.parse_int(step) |> options.unwrap_or(0))
    _ -> (part, 0)
  end
  if step < 1 do
    return Err("\`#{part}\` needs a step after one \`/\`, from 1 on")
  end
  first, last = match strings.split(range, "-") do
    ["*"] -> (from, to)
    [one] -> do
      n = number(one, what, from, to, names)?
      # \`5/10\` goes on until the end.
      (n, if strings.contains(part, "/") do to else n end)
    end
    [a, b] -> (number(a, what, from, to, names)?, number(b, what, from, to, names)?)
    _ -> return Err("\`#{range}\` is no range, like \`1-5\`")
  end
  if first > last do
    return Err("the range \`#{range}\` ends before it begins")
  end
  Ok(first..last |> lists.filter(n -> (n - first) % step == 0))
end

fn number(text: String, what: String, from: Int, to: Int, names: List[String]) Result[Int, String] do
  named = lists.enumerate(names) |> lists.find((_, name) -> name == strings.lower(text)) |> options.map((at, _) -> at + from)
  match if named == None do strings.parse_int(text) else named end do
    Some(n) when n >= from and n <= to -> Ok(n)
    _ -> Err("\`#{text}\` is no #{what}, which goes from #{from} to #{to}")
  end
end

## Returns the first time after a moment at which a schedule is due, or \`None\` if there is none in the next 10 years, like
## on the 30th of February.
##
## When clocks are set forward, a time that is skipped is due as much later. When they are set back, a time that occurs
## twice is due once, but a schedule for every hour goes on as if nothing had happened.
##
## \`\`\`eciton
## cron.parse("0 3 * * *") |> results.map(nightly -> cron.next_after(nightly, 0, results.unwrap(time.zone("UTC"))))  # => Ok(Some(10800000))
## \`\`\`
pub fn next_after(schedule: Schedule, moment: Int, zone: Zone) Option[Int] do
  # The next full minute. All zones of today have offsets of whole minutes.
  date = time.date(moment)
  soon = time.moment(date with (minute: date.minute + 1, second: 0, millisecond: 0))
  near = if lists.length(schedule.hours) == 24 do lists.find(0..120 |> lists.map(n -> soon + n * MINUTE), at -> is_due(schedule, at, zone)) else None end
  if near == None do on_days(schedule, moment, zone, time.date(moment, zone), 3_660) else near end
end

MINUTE = 60_000

fn is_due(schedule: Schedule, moment: Int, zone: Zone) Bool do
  date = time.date(moment, zone)
  lists.contains(schedule.minutes, date.minute) and is_day(schedule, date)
end

fn is_day(schedule: Schedule, date: Date) Bool do
  is_day = lists.contains(schedule.days, date.day)
  is_weekday = lists.contains(schedule.weekdays, time.weekday(time.moment(date)) % 7)
  lists.contains(schedule.months, date.month) and if schedule.is_either do is_day or is_weekday else is_day and is_weekday end
end

fn on_days(schedule: Schedule, after: Int, zone: Zone, date: Date, left: Int) Option[Int]
fn on_days(_, _, _, _, 0), do: None
fn on_days(schedule, after, zone, date, left) do
  day = time.date(time.moment(time.Date(year: date.year, month: date.month, day: date.day)))
  found = if is_day(schedule, day) do
    schedule.hours
      |> lists.flat_map(hour -> schedule.minutes |> lists.map(minute -> time.moment(day with (hour:, minute:), zone)))
      |> lists.find(at -> at > after)
  else
    None
  end
  match found do
    Some(at) -> Some(at)
    None -> on_days(schedule, after, zone, time.date(time.moment(day with (day: day.day + 1))), left - 1)
  end
end

## Runs a function whenever a schedule is due, in the local time of a zone. It usually is the child of a supervisor.
##
## - Each run has its own actor. A crash is logged, and does not affect the next run.
## - If the last run is still going, the next one is skipped, with a warning in the log.
## - Times that pass while the program is not running are lost. \`jobs.schedule\` makes up for them.
##
## \`\`\`eciton
## supervisor App do
##   restart one
##   child Cron(nightly(), time.local_zone(), () -> io.print("cleaning up"))
## end
##
## fn nightly() Schedule, do: cron.parse("0 3 * * *") |> results.unwrap
## \`\`\`
pub actor Cron(schedule: Schedule, zone: Zone, run: fn()) do
  state due: Option[Int] = next_after(schedule, time.now(), zone)
  state is_running: Bool = false

  on Start, do: wait(self, due)

  ## Returns when the next run is due.
  on Due Option[Int], do: due

  on Look() do
    now = time.now()
    match due do
      Some(at) when at <= now -> do
        then = next_after(schedule, now, zone)
        wait(self, then)
        if is_running do
          log.warn("a scheduled run is skipped, as the last one still goes on", {"due": time.to_iso(at)})
        else
          spawn running(self, run)
        end
        next with (due: then, is_running: true)
      end
      _ -> wait(self, due)
    end
  end

  on Finish(found: Result[Void, String]) do
    match found do
      Ok() -> None
      Err(reason) -> log.error("a scheduled run failed", {"reason": reason})
    end
    next with (is_running: false)
  end
end

# Somebody can set the clock meanwhile, so it is looked at every minute.
fn wait(cron: Address[Cron], due: Option[Int])
fn wait(_, None), do: None
fn wait(cron, Some(at)) do
  cast Look on cron after math.min(math.max(at - time.now(), 1), MINUTE)
end

fn running(cron: Address[Cron], run: fn()) do
  link cron
  cast Finish(tasks.await(tasks.async(run), time.infinity)) on cron
end
`,

  crypto: `# Cryptography: hashes, passwords, tokens, signatures and encryption. Inputs and outputs are \`Bytes\`, and
# \`bytes.to_hex\` or \`bytes.to_base64\` convert them to strings.
#
# \`\`\`eciton
# stored = crypto.hash_password("correct horse")
# crypto.is_password("correct horse", stored)     # => true
# \`\`\`
#
# Always use \`hash_password\` for passwords: a plain hash of one is cracked in no time.

import bytes
import lists
import math
import options
import random
import results
import strings

## Returns the SHA-256 hash of \`data\`, which has 32 bytes.
pub extern fn sha256(data: Bytes) Bytes

## Returns the SHA-512 hash of \`data\`, which has 64 bytes.
pub extern fn sha512(data: Bytes) Bytes

## Returns a message authentication code: HMAC with SHA-256. Only holders of the key can compute it, so it proves
## that data comes from one of them, as with webhooks and signed cookies. An empty key works too, and everybody has it: if a
## key is missing in the configuration, stop, instead of going on with \`""\`.
pub extern fn hmac(key: Bytes, data: Bytes) Bytes

## The same with SHA-1, for protocols that ask for it, like the codes in \`totp\` and some webhooks. For your own data, use \`hmac\`.
pub extern fn hmac_sha1(key: Bytes, data: Bytes) Bytes

## Returns the SHA-1 hash of \`data\`, which has 20 bytes. It is broken: two files with the same hash can be made. So it is
## only for formats that ask for it, like the identifiers of Git.
pub extern fn sha1(data: Bytes) Bytes

## Returns \`true\` if \`code\` is the valid HMAC for this key and data.
pub extern fn is_hmac(key: Bytes, data: Bytes, code: Bytes) Bool

## Compares two secrets in constant time: the duration does not depend on where the first
## difference is, so a timing attack learns nothing.
pub extern fn is_same(one: Bytes, other: Bytes) Bool

## Hashes a password for storage, with Argon2id and a random salt, so the result differs every time. It is
## slow on purpose: about 20 ms and 19 MB. Other actors keep running meanwhile.
pub extern fn hash_password(password: String) String

## Returns \`true\` if \`password\` matches a hash from \`hash_password\`. Argon2id hashes from other programs
## work too.
pub extern fn is_password(password: String, hash: String) Bool

## Returns \`true\` if \`hash_password\` uses stronger parameters today than this hash. Then create a new hash at
## the next login of the user, as only then the password is available.
pub extern fn is_outdated(hash: String) Bool

## Derives a key from a password, with PBKDF2 and SHA-256: 32 bytes, the same for the same salt and
## rounds. Some protocols of other systems require it, and say how many rounds. If you choose, take 600,000 or more, and a random
## salt of 16 bytes. To store passwords, use \`hash_password\`.
pub extern fn derive_key(password: String, salt: Bytes, rounds: Int) Bytes

## Returns a random token that cannot be guessed, for sessions, links and API keys. It is safe to use in a URL.
pub extern fn token() String

## Returns a random key for \`seal\` and \`hmac\`, with 32 bytes.
pub fn new_key() Bytes, do: random.bytes(32)

## A key pair for signatures. What \`secret\` signs, everybody with \`public\` can verify, and
## the public key alone cannot sign. \`"#{keys}"\` shows both, so do not write a key pair to a log.
pub struct Keys do
  secret: Bytes
  public: Bytes
end

## Returns a random key pair for \`sign\` and \`is_signed\`, with 32 bytes for each key.
pub fn new_keys() Keys do
  secret = random.bytes(32)
  match public_key(secret) do
    Ok(public) -> Keys(secret:, public:)
    Err(why) -> panic(why)
  end
end

## Returns the public key for a secret key, so only the secret key has to be stored.
pub extern fn public_key(secret: Bytes) Result[Bytes, String]

## Signs data with Ed25519. The signature has 64 bytes. Unlike with \`hmac\`, verifying it needs no secret.
pub extern fn sign(secret: Bytes, data: Bytes) Result[Bytes, String]

## Returns \`true\` if \`signature\` is valid: the owner of the secret key signed exactly this data. It is \`false\` for the few
## public keys that belong to no secret key (*small order*).
pub extern fn is_signed(public: Bytes, data: Bytes, signature: Bytes) Bool

## Encrypts data with AES-256-GCM, so only somebody with the key can read it. The key has 32 bytes.
## Use a key of its own for each purpose, as \`open\` cannot know what the data was meant for, and a new one after 2^32
## messages at the latest: \`crypto.hmac(key, b"cookies")\` derives one from another.
pub extern fn seal(key: Bytes, data: Bytes) Result[Bytes, String]

## Decrypts the output of \`seal\`. Returns an \`Err\` if the key is wrong, or the data was changed.
pub extern fn open(key: Bytes, sealed: Bytes) Result[Bytes, String]

# ---- keys of other systems

## Signs data with RSA and SHA-256 (PKCS #1 v1.5), as services of Google and GitHub ask for it. \`key\` is a private key in the
## PEM format, \`-----BEGIN PRIVATE KEY-----\`, with 2048 to 4096 bits. \`openssl genrsa -out key.pem 2048\` makes one. For
## your own data, \`sign\` is faster and has shorter keys.
pub fn sign_rsa(key: String, data: Bytes) Result[Bytes, String] do
  body = match pem(key)? do
    ("RSA PRIVATE KEY", body) -> body
    ("PRIVATE KEY", body) -> inside(body, RSA)?
    (kind, _) -> return Err(no_key(kind, "a private key for RSA"))
  end
  rsa_sign(body, data)
end

## Returns \`true\` if \`signature\` is valid for this data and the public key, in the PEM format, \`-----BEGIN PUBLIC KEY-----\`.
pub fn is_signed_rsa(key: String, data: Bytes, signature: Bytes) Bool do
  body = match pem(key) do
    Ok(("RSA PUBLIC KEY", body)) -> Ok(body)
    Ok(("PUBLIC KEY", body)) -> shown(body, RSA)
    _ -> Err("")
  end
  match body do
    Ok(body) -> rsa_is_signed(body, data, signature)
    Err(_) -> false
  end
end

## Signs data with ECDSA, the curve P-256 and SHA-256, as Apple asks for it. \`key\` is a private key in the PEM format, like
## the file \`.p8\` of Apple. The signature has 64 bytes: two numbers of 32 bytes, as in a JSON Web Token.
pub fn sign_ecdsa(key: String, data: Bytes) Result[Bytes, String] do
  body = match pem(key)? do
    ("EC PRIVATE KEY", body) -> body
    ("PRIVATE KEY", body) -> inside(body, P256)?
    (kind, _) -> return Err(no_key(kind, "a private key for P-256"))
  end
  secret, public = ec_parts(body)?
  p256_sign(secret, public, data)
end

## Returns \`true\` if \`signature\`, with 64 bytes, is valid for this data and the public key in the PEM format.
pub fn is_signed_ecdsa(key: String, data: Bytes, signature: Bytes) Bool do
  body = match pem(key) do
    Ok(("PUBLIC KEY", body)) -> shown(body, P256)
    _ -> Err("")
  end
  match body do
    Ok(point) -> p256_is_signed(point, data, signature)
    Err(_) -> false
  end
end

## Makes a public key for \`is_signed_rsa\` of its two numbers, the modulus and the exponent, with the first byte first.
pub fn rsa_public_key(modulus: Bytes, exponent: Bytes) Result[String, String] do
  if bytes.length(trimmed(modulus)) < 256 or bytes.length(trimmed(modulus)) > 1024 or bytes.length(trimmed(exponent)) > 8 do
    return Err("a key for RSA has 2048 to 8192 bits")
  end
  Ok(to_pem("PUBLIC KEY", packed(0x30, packed(0x30, RSA + b"\\x05\\x00") + bits(packed(0x30, whole(modulus) + whole(exponent))))))
end

## Makes a public key for \`is_signed_ecdsa\` of the point on the curve P-256 that it is, with 32 bytes for each number.
pub fn ecdsa_public_key(x: Bytes, y: Bytes) Result[String, String] do
  if bytes.length(x) != 32 or bytes.length(y) != 32 do
    return Err("a point of P-256 has two numbers with 32 bytes")
  end
  Ok(to_pem("PUBLIC KEY", packed(0x30, packed(0x30, EC + P256) + bits(b"\\x04" + x + y))))
end

extern fn rsa_sign(key: Bytes, data: Bytes) Result[Bytes, String]
extern fn rsa_is_signed(key: Bytes, data: Bytes, signature: Bytes) Bool
extern fn p256_sign(secret: Bytes, public: Bytes, data: Bytes) Result[Bytes, String]
extern fn p256_is_signed(public: Bytes, data: Bytes, signature: Bytes) Bool

# The names of what a key is for, in DER.
RSA = b"\\x06\\x09\\x2a\\x86\\x48\\x86\\xf7\\x0d\\x01\\x01\\x01"
EC = b"\\x06\\x07\\x2a\\x86\\x48\\xce\\x3d\\x02\\x01"
P256 = b"\\x06\\x08\\x2a\\x86\\x48\\xce\\x3d\\x03\\x01\\x07"

BROKEN = "this key is damaged"

fn no_key(kind: String, wanted: String) String do
  if strings.contains(kind, "ENCRYPTED") do
    "this key has a password. \`openssl pkey -in key.pem -out open.pem\` takes it off"
  else
    "this is \`#{kind}\`, and #{wanted} is needed"
  end
end

# The kind of the first part of a PEM file that is a key, and its bytes.
fn pem(text: String) Result[(String, Bytes), String] do
  missing = "a key in the PEM format begins with \`-----BEGIN\`"
  _, rest = strings.split_once(text, "-----BEGIN ") |> options.ok_or(missing)?
  kind, rest = strings.split_once(rest, "-----") |> options.ok_or(missing)?
  body, behind = strings.split_once(rest, "-----END #{kind}-----") |> options.ok_or("the end of this key is missing")?
  # Files of OpenSSL can begin with the name of the curve.
  if kind == "EC PARAMETERS" do
    return pem(behind)
  end
  # Old files with a password have lines like \`Proc-Type: 4,ENCRYPTED\`.
  if strings.contains(body, ":") do
    return Ok(("ENCRYPTED #{kind}", b""))
  end
  data = lists.join(strings.words(body), "") |> bytes.from_base64 |> results.map_err(_ -> BROKEN)?
  Ok((kind, data))
end

fn to_pem(kind: String, data: Bytes) String do
  lines = bytes.to_base64(data) |> strings.chars |> lists.chunk(64) |> lists.map(line -> lists.join(line, ""))
  "-----BEGIN #{kind}-----\\n#{lists.join(lines, "\\n")}\\n-----END #{kind}-----\\n"
end

# The first item in DER: its tag, what is in it, and what stands behind it.
fn item(data: Bytes) Result[(Int, Bytes, Bytes), String] do
  tag, first = (options.unwrap_or(bytes.at(data, 0), -1), options.unwrap_or(bytes.at(data, 1), -1))
  from, size = if first < 128 do
    (2, first)
  else
    count = first - 128
    if count < 1 or count > 3 or bytes.length(data) < 2 + count do
      return Err(BROKEN)
    end
    (2 + count, lists.reduce(bytes.to_list(bytes.slice(data, 2, 2 + count)), 0, (n, byte) -> n * 256 + math.to_int(byte)))
  end
  if size < 0 or from + size > bytes.length(data) do
    return Err(BROKEN)
  end
  Ok((tag, bytes.slice(data, from, from + size), bytes.slice(data, from + size, bytes.length(data))))
end

fn item_of(data: Bytes, wanted: Int) Result[(Bytes, Bytes), String] do
  tag, inner, behind = item(data)?
  if tag == wanted do Ok((inner, behind)) else Err(BROKEN) end
end

# The key in a private key of PKCS #8, if it is of this kind.
fn inside(data: Bytes, kind: Bytes) Result[Bytes, String] do
  all, _ = item_of(data, 0x30)?
  _, rest = item_of(all, 0x02)?
  about, rest = item_of(rest, 0x30)?
  if bytes.find(about, kind) == None do
    return Err("this key is of another kind")
  end
  key, _ = item_of(rest, 0x04)?
  Ok(key)
end

# The same for a public key.
fn shown(data: Bytes, kind: Bytes) Result[Bytes, String] do
  all, _ = item_of(data, 0x30)?
  about, rest = item_of(all, 0x30)?
  key, _ = item_of(rest, 0x03)?
  if bytes.find(about, kind) == None or bytes.at(key, 0) != Some(0) do Err(BROKEN) else Ok(bytes.slice(key, 1, bytes.length(key))) end
end

# The secret number of a key for ECDSA, and its public point.
fn ec_parts(data: Bytes) Result[(Bytes, Bytes), String] do
  all, _ = item_of(data, 0x30)?
  _, rest = item_of(all, 0x02)?
  secret, rest = item_of(rest, 0x04)?
  tag, inner, behind = item(rest) |> results.map_err(_ -> NO_POINT)?
  point = match tag do
    # Which curve it is can stand in between.
    0xa0 -> do
      if bytes.find(inner, P256) == None do
        return Err("this key is for another curve than P-256")
      end
      point, _ = item_of(behind, 0xa1) |> results.map_err(_ -> NO_POINT)?
      point
    end
    0xa1 -> inner
    _ -> return Err(BROKEN)
  end
  public, _ = item_of(point, 0x03)?
  Ok((secret, bytes.slice(public, 1, bytes.length(public))))
end

NO_POINT = "the public part of this key is missing. \`openssl pkey -in key.pem -out whole.pem\` adds it"

fn packed(tag: Int, data: Bytes) Bytes do
  size = bytes.length(data)
  length = if size < 128 do
    <<size: U8>>
  elsif size < 256 do
    <<0x81: U8, size: U8>>
  else
    <<0x82: U8, size: U16>>
  end
  <<tag: U8>> + length + data
end

fn bits(data: Bytes) Bytes, do: packed(0x03, b"\\x00" + data)

# A number in DER has no zeros in front, but one if it would be negative otherwise.
fn whole(number: Bytes) Bytes do
  data = trimmed(number)
  packed(0x02, if options.unwrap_or(bytes.at(data, 0), 0) >= 128 do b"\\x00" + data else data end)
end

fn trimmed(number: Bytes) Bytes do
  if bytes.length(number) > 1 and bytes.at(number, 0) == Some(0) do trimmed(bytes.slice(number, 1, bytes.length(number))) else number end
end
`,

  csv: `# Encoding and decoding of CSV, the format of spreadsheets and exports (RFC 4180). A row can be read directly into a struct,
# whose fields are named in the first line:
#
# \`\`\`eciton
# #| struct Order do
# #|   item: String
# #|   @csv.Name("unit price")
# #|   price: Decimal
# #|   note: Option[String]
# #| end
# text = "item,unit price,note\\ntea,2.50,\\n\\"jam, red\\",3.10,\\"a \\"\\"big\\"\\" jar\\"\\n"
# orders: Result[List[Order], String] = csv.read(text)
# results.unwrap(orders) |> lists.map(o -> o.price) |> lists.sum      # => 5.60
# \`\`\`
#
# A cell in quotes can contain the separator, line breaks, and quotes, which are doubled. Everything is read strictly: a quote in the
# wrong place is an error with its line, and not a guess. Empty lines are skipped, and so is the byte order mark that
# Excel writes. Text has to be UTF-8.
#
# Every function takes the separator as an optional last argument, for files with \`;\` or tabs.

import files
import lists
import results
import strings

## Sets the name of a column, if it is not that of the field: \`@csv.Name("unit price")\`.
pub annotation Name(value: String)

# So many bytes one row may have. Without a limit, one quote too many would make a row of all that follows.
MOST = 1_048_576

# What is read of a file at once.
PIECE = 65_536

## Decodes rows into a list of structs. The first line has the names of the columns, in any order. Columns without a field are ignored,
## and a missing one gives the default value of its field. An empty cell is \`None\` in an \`Option\`. The
## error says in which line a value does not fit: \`line 3, price: expected a number, got "x"\`.
pub fn read[A](text: String) Result[List[A], String], do: read(text, ",")

pub fn read[A](text: String, separator: String) Result[List[A], String] do
  match rows(text, separator)? do
    [] -> Ok([])
    [(line, first) | rest] -> do
      header = header_of(line, first)?
      built(rest, header, 0, [])
    end
  end
end

## Decodes every row on its own, so a broken one does not stop the others. Each comes with the number of the line where it begins. Only a
## header that cannot be used is an \`Err\` for all of them.
##
## \`\`\`eciton
## #| struct Order do
## #|   item: String
## #|   price: Decimal
## #| end
## orders: List[(Int, Result[Order, String])] = results.unwrap(csv.read_each("item,price\\ntea,2.50\\njam,cheap\\n"))
## for (line, order) in orders do
##   match order do
##     Ok(order) -> io.print(order.item, order.price)   # => tea 2.50
##     Err(why) -> io.print("line #{line}: #{why}")     # => line 3: price: expected a number, got "cheap"
##   end
## end
## \`\`\`
pub fn read_each[A](text: String) Result[List[(Int, Result[A, String])], String], do: read_each(text, ",")

pub fn read_each[A](text: String, separator: String) Result[List[(Int, Result[A, String])], String] do
  checked(separator)
  all = strings.split(strings.trim_prefix(text, "\\u{feff}"), "\\n") |> lists.map(line -> strings.trim_suffix(line, "\\r"))
  match rows_alone(all, 0, separator, []) do
    [] -> Ok([])
    [(line, first) | rest] -> do
      header = header_of(line, results.map_err(first, why -> "line #{line}, #{why}")?)?
      Ok(lists.map(rest, (line, cells) -> (line, results.then(cells, cells -> fitting(header, cells)))))
    end
  end
end

fn fitting[A](header: List[String], cells: List[String]) Result[A, String] do
  if lists.length(cells) == lists.length(header) do build(header, cells) else Err(other_width(cells, header)) end
end

fn other_width(cells: List[String], header: List[String]) String do
  "this row has #{lists.length(cells)} cells, and there are #{lists.length(header)} columns"
end

# All rows with their lines. After a broken one it goes on with the next line.
fn rows_alone(all: List[String], i: Int, separator: String, done: List[(Int, Result[List[String], String])]) List[(Int, Result[List[String], String])] do
  if i == lists.length(all) do
    done
  elsif all[i] == "" do
    rows_alone(all, i + 1, separator, done)
  else
    match whole_row(all, i + 1, all[i], strings.count(all[i], "\\"")) do
      None -> rows_alone(all, i + 1, separator, lists.append(done, (i + 1, Err("this quote has no end"))))
      Some((row, next_line)) -> do
        cells = unquoted(row, separator, 0) |> results.map_err(why -> strings.trim_prefix(why, "line 0, "))
        rows_alone(all, if results.is_ok(cells) do next_line else i + 1 end, separator, lists.append(done, (i + 1, cells)))
      end
    end
  end
end

# Adds lines to a row until its last quote is closed. Returns it with the index of the line behind it.
fn whole_row(all: List[String], i: Int, row: String, quotes: Int) Option[(String, Int)] do
  if quotes % 2 == 0 do
    Some((row, i))
  elsif i == lists.length(all) or strings.length(row) > MOST do
    None
  else
    whole_row(all, i + 1, row + "\\n" + all[i], quotes + strings.count(all[i], "\\""))
  end
end

fn built[A](rows: List[(Int, List[String])], header: List[String], i: Int, done: List[A]) Result[List[A], String] do
  if i == lists.length(rows) do
    return Ok(done)
  end
  line, cells = rows[i]
  built(rows, header, i + 1, lists.append(done, one(line, header, cells)?))
end

fn one[A](line: Int, header: List[String], cells: List[String]) Result[A, String] do
  if lists.length(cells) != lists.length(header) do
    return Err("line #{line}: #{other_width(cells, header)}")
  end
  build(header, cells) |> results.map_err(why -> "line #{line}, #{why}")
end

fn header_of(line: Int, cells: List[String]) Result[List[String], String] do
  names = lists.map(cells, strings.trim)
  match lists.frequencies(names) |> maps.entries |> lists.find((name, count) -> count > 1 and name != "") do
    Some((name, _)) -> Err("line #{line}: there are two columns called \`#{name}\`")
    None -> Ok(names)
  end
end

## Creates a struct from the cells of one row and the names of its columns. For rows from \`csv.parse\` or \`csv.feed\`.
pub extern fn build[A](header: List[String], cells: List[String]) Result[A, String]

## Encodes structs as CSV, with the names of the fields in the first line. \`None\` is an empty cell. Lines
## end with \`\\r\\n\`.
##
## \`\`\`eciton
## #| struct Item do
## #|   name: String
## #|   count: Int
## #| end
## csv.write([Item(name: "tea, green", count: 3)])  # => "name,count\\r\\n\\"tea, green\\",3\\r\\n"
## \`\`\`
##
## A spreadsheet runs a cell that begins with \`=\`, \`+\`, \`-\` or \`@\` as a formula, also if a stranger typed it as their name. Put a \`'\`
## in front of such texts if the file is for people who open it in one.
pub fn write[A](rows: List[A]) String, do: write(rows, ",")

pub fn write[A](rows: List[A], separator: String) String do
  checked(separator)
  lists.reduce(rows, line_of(header(rows), separator), (text, row) -> text + line_of(cells(row), separator))
end

## Returns the names of the columns for a list of structs, also if it is empty.
pub extern fn header[A](rows: List[A]) List[String]

## Returns the cells of a struct, in the order of \`csv.header\`.
pub extern fn cells[A](row: A) List[String]

## Encodes the cells of one row, with a line break at the end. Good for writing row by row.
##
## \`\`\`eciton
## csv.line(["tea", "2.50", "a \\"big\\" cup"])  # => "tea,2.50,\\"a \\"\\"big\\"\\" cup\\"\\r\\n"
## \`\`\`
pub fn line(cells: List[String]) String, do: line(cells, ",")

pub fn line(cells: List[String], separator: String) String do
  checked(separator)
  line_of(cells, separator)
end

fn line_of(cells: List[String], separator: String) String
# An empty line would be no row.
fn line_of([""], _), do: "\\"\\"\\r\\n"
fn line_of(cells, separator), do: lists.join(lists.map(cells, cell -> quoted(cell, separator)), separator) + "\\r\\n"

fn quoted(cell: String, separator: String) String do
  if strings.contains(cell, "\\"") or strings.contains(cell, separator) or strings.contains(cell, "\\n") or strings.contains(cell, "\\r") do
    "\\"" + strings.replace(cell, "\\"", "\\"\\"") + "\\""
  else
    cell
  end
end

fn checked(separator: String) do
  if strings.length(separator) != 1 or strings.contains("\\"\\r\\n", separator) do
    panic("a separator of CSV is one character and no quote or line break, and not #{json.write(separator)}")
  end
end

## Parses CSV into its rows, each a list of cells. The first line is a row like any other, and rows can have different lengths.
##
## \`\`\`eciton
## csv.parse("a,b\\n1,\\"2,5\\"\\n")       # => Ok([["a", "b"], ["1", "2,5"]])
## csv.parse("a;b\\n1;2,5\\n", ";")    # => Ok([["a", "b"], ["1", "2,5"]])
## csv.parse("a,b\\n1,\\"2\\n")          # => Err("line 2: this quote has no end")
## \`\`\`
pub fn parse(text: String) Result[List[List[String]], String], do: parse(text, ",")

pub fn parse(text: String, separator: String) Result[List[List[String]], String] do
  rows(text, separator) |> results.map(all -> lists.map(all, row -> row[1]))
end

# Rows with the number of the line where they begin.
fn rows(text: String, separator: String) Result[List[(Int, List[String])], String] do
  all, left = through(strings.split(text, "\\n"), 0, reader(separator), "", [])?
  if left.open == "" do Ok(all) else Err("line #{left.began}: this quote has no end") end
end

## Reads a large file row by row into structs, without having all of it in memory. \`f\` gets the accumulator, which starts as \`first\`, and
## a row, and an \`Err\` ends it at once.
##
## \`\`\`eciton
## #| struct Order do
## #|   price: Decimal
## #| end
## fn add(sum: Decimal, order: Order) Result[Decimal, String], do: Ok(sum + order.price)
##
## total = csv.fold("orders.csv", Decimal(0), add)
## \`\`\`
pub fn fold[A, B](path: String, first: B, f: fn(B, A) Result[B, String]) Result[B, String], do: fold(path, first, f, ",")

pub fn fold[A, B](path: String, first: B, f: fn(B, A) Result[B, String], separator: String) Result[B, String] do
  start: (List[String], B) = ([], first)
  over(path, separator, start, (so_far, (line, cells)) -> do
    header, value = so_far
    if header == [] do
      Ok((header_of(line, cells)?, value))
    else
      row = one(line, header, cells)?
      Ok((header, f(value, row) |> results.map_err(why -> "line #{line}: #{why}")?))
    end
  end) |> results.map(done -> done[1])
end

## The same with the cells of each row as they are, and the first line is a row like any other.
pub fn fold_rows[B](path: String, first: B, f: fn(B, List[String]) Result[B, String]) Result[B, String] do
  fold_rows(path, first, f, ",")
end

pub fn fold_rows[B](path: String, first: B, f: fn(B, List[String]) Result[B, String], separator: String) Result[B, String] do
  over(path, separator, first, (value, (line, cells)) -> f(value, cells) |> results.map_err(why -> "line #{line}: #{why}"))
end

fn over[B](path: String, separator: String, first: B, f: fn(B, (Int, List[String])) Result[B, String]) Result[B, String] do
  file = files.open(path, Reading)?
  done = pieces(file, reader(separator), first, f)
  cast Close on file
  done
end

fn pieces[B](file: Address[OpenFile], reader: Reader, value: B, f: fn(B, (Int, List[String])) Result[B, String]) Result[B, String] do
  match call Read(PIECE) on file? do
    Some(piece) -> do
      rows, reader = fed(reader, piece)?
      pieces(file, reader, each(rows, 0, value, f)?, f)
    end
    None -> each(last(reader)?, 0, value, f)
  end
end

fn each[A, B](rows: List[A], i: Int, value: B, f: fn(B, A) Result[B, String]) Result[B, String] do
  if i == lists.length(rows) do Ok(value) else each(rows, i + 1, f(value, rows[i])?, f) end
end

## Reads CSV that arrives in pieces, like an upload: \`csv.feed\` returns the rows that a piece completes, and \`csv.finish\` the last one.
pub struct Reader do
  separator: String
  # How many lines are done, and the line where the unfinished row begins.
  lines: Int = 0
  began: Int = 0
  # The lines of a row that has an open quote, and the start of a line.
  open: String = ""
  rest: Bytes = b""
end

## Returns a \`Reader\` at the start of the data.
pub fn reader() Reader, do: reader(",")

pub fn reader(separator: String) Reader do
  checked(separator)
  Reader(separator:)
end

## Reads the next piece of the data, which can end anywhere. Returns the rows that are complete now, and the reader for the next piece. A row
## has at most 1 MB.
##
## \`\`\`eciton
## fn main() do
##   io.print(count(csv.reader(), [b"a,b\\n1,", b"2\\n3,4"], 0))  # => Ok(3)
## end
##
## fn count(reader: Reader, pieces: List[Bytes], sum: Int) Result[Int, String]
## fn count(reader, [], sum), do: Ok(sum + lists.length(csv.finish(reader)?))
## fn count(reader, [piece | rest], sum) do
##   rows, reader = csv.feed(reader, piece)?
##   count(reader, rest, sum + lists.length(rows))
## end
## \`\`\`
pub fn feed(reader: Reader, piece: Bytes) Result[(List[List[String]], Reader), String] do
  rows, reader = fed(reader, piece)?
  Ok((lists.map(rows, row -> row[1]), reader))
end

## Returns the last row, if the data did not end with a line break. An \`Err\` says that a quote has no end.
pub fn finish(reader: Reader) Result[List[List[String]], String] do
  last(reader) |> results.map(rows -> lists.map(rows, row -> row[1]))
end

fn fed(reader: Reader, piece: Bytes) Result[(List[(Int, List[String])], Reader), String] do
  match bytes.find_last(piece, b"\\n") do
    None -> do
      if bytes.length(reader.rest) + bytes.length(piece) > MOST do
        return Err(too_long(reader.lines + 1))
      end
      Ok(([], reader with (rest: reader.rest + piece)))
    end
    Some(at) -> do
      text = text_of(reader, reader.rest + bytes.slice(piece, 0, at))?
      rest = bytes.slice(piece, at + 1, bytes.length(piece))
      through(strings.split(text, "\\n"), 0, reader with (rest:), "", [])
    end
  end
end

fn last(reader: Reader) Result[List[(Int, List[String])], String] do
  text = text_of(reader, reader.rest)?
  rows, left = through([text], 0, reader, "", [])?
  if left.open == "" do Ok(rows) else Err("line #{left.began}: this quote has no end") end
end

fn text_of(reader: Reader, data: Bytes) Result[String, String] do
  strings.from_bytes(data) |> results.map_err(_ -> "in line #{reader.lines + 1} or later, this is no text in UTF-8. Export the file with that encoding")
end

fn too_long(line: Int) String, do: "line #{line}: this row has more than 1 MB. Maybe a quote has no end"

# Goes through whole lines. \`open\` is that of the reader, but nobody else holds it, so it grows in place.
fn through(all: List[String], i: Int, reader: Reader, open: String, done: List[(Int, List[String])]) Result[(List[(Int, List[String])], Reader), String] do
  if i == 0 and reader.open != "" do
    return on_with(all, 0, reader with (open: ""), reader.open, bytes.length(strings.bytes(reader.open)), done)
  end
  if i == lists.length(all) do
    return Ok((done, reader with (lines: reader.lines + i, open:)))
  end
  number = reader.lines + i + 1
  line = if number == 1 do strings.trim_prefix(all[i], "\\u{feff}") else all[i] end
  if not strings.contains(line, "\\"") do
    line = strings.trim_suffix(line, "\\r")
    through(all, i + 1, reader, "", if line == "" do done else lists.append(done, (number, strings.split(line, reader.separator))) end)
  elsif strings.count(line, "\\"") % 2 == 0 do
    through(all, i + 1, reader, "", lists.append(done, (number, unquoted(strings.trim_suffix(line, "\\r"), reader.separator, number)?)))
  else
    on_with(all, i + 1, reader with (began: number), line, bytes.length(strings.bytes(line)), done)
  end
end

# Adds lines to a row until its last quote is closed.
fn on_with(all: List[String], i: Int, reader: Reader, open: String, size: Int, done: List[(Int, List[String])]) Result[(List[(Int, List[String])], Reader), String] do
  if size > MOST do
    return Err(too_long(reader.began))
  end
  if i == lists.length(all) do
    return through(all, i, reader, open, done)
  end
  size = size + 1 + bytes.length(strings.bytes(all[i]))
  open = open + "\\n" + all[i]
  if strings.count(all[i], "\\"") % 2 == 0 do
    on_with(all, i + 1, reader, open, size, done)
  else
    row = unquoted(strings.trim_suffix(open, "\\r"), reader.separator, reader.began)?
    through(all, i + 1, reader, "", lists.append(done, (reader.began, row)))
  end
end

# The cells of a row that has quotes. A separator inside of quotes splits it too, so these parts are put together again.
fn unquoted(row: String, separator: String, line: Int) Result[List[String], String] do
  cells_from(strings.split(row, separator), 0, separator, line, [])
end

fn cells_from(parts: List[String], i: Int, separator: String, line: Int, done: List[String]) Result[List[String], String] do
  if i == lists.length(parts) do
    return Ok(done)
  end
  if strings.starts_with(parts[i], "\\"") do
    cell, to = closed(parts, i + 1, separator, parts[i], strings.count(parts[i], "\\""))
    inner = strings.slice(cell, 1, strings.length(cell) - 1)
    if not strings.ends_with(cell, "\\"") or strings.contains(strings.replace(inner, "\\"\\"", ""), "\\"") do
      return Err("line #{line}, cell #{lists.length(done) + 1}: there is something behind the closing quote")
    end
    cells_from(parts, to, separator, line, lists.append(done, strings.replace(inner, "\\"\\"", "\\"")))
  elsif strings.contains(parts[i], "\\"") do
    Err("line #{line}, cell #{lists.length(done) + 1}: a quote inside of a cell. The whole cell needs quotes, and the one in there is doubled")
  else
    cells_from(parts, i + 1, separator, line, lists.append(done, parts[i]))
  end
end

fn closed(parts: List[String], i: Int, separator: String, cell: String, quotes: Int) (String, Int) do
  if quotes % 2 == 0 or i == lists.length(parts) do
    (cell, i)
  else
    closed(parts, i + 1, separator, cell + separator + parts[i], quotes + strings.count(parts[i], "\\""))
  end
end
`,

  dns: `# Looks up names in the domain name system (DNS). Programs seldom need it: \`http\` and \`tcp\` look up the names of hosts by
# themselves.

import bytes
import files
import lists
import math
import options
import random
import results
import strings
import tcp
import time
import udp

## Returns the IP addresses of a host, sorted. The operating system looks them up, so names from \`/etc/hosts\` are found
## too. The timeout is 5 seconds.
##
## \`\`\`eciton
## dns.addresses("127.0.0.1")  # => Ok(["127.0.0.1"])
## \`\`\`
pub extern fn addresses(host: String) Result[List[String], String]

## A server that receives mail for a domain. The one with the lowest \`preference\` comes first.
pub struct MailServer do
  host: String
  preference: Int
end

## Returns the TXT records of a name, for example to check that somebody owns a domain. They come from the name servers in
## \`/etc/resolv.conf\`, and nothing proves that they are genuine. A name that does not exist is an \`Err\`, and one without
## such records an empty list.
pub fn texts(name: String) Result[List[String], String], do: read_texts(name, look_up(name, TXT, servers())?)

## Returns the TXT records that a certain name server knows.
pub fn texts(name: String, server: Peer) Result[List[String], String], do: read_texts(name, look_up(name, TXT, [server])?)

## Returns the mail servers of a domain (MX records), the preferred one first.
pub fn mail_servers(name: String) Result[List[MailServer], String], do: read_mail(name, look_up(name, MX, servers())?)

## Returns the mail servers that a certain name server knows.
pub fn mail_servers(name: String, server: Peer) Result[List[MailServer], String], do: read_mail(name, look_up(name, MX, [server])?)

MX = 15
TXT = 16
# How long a server may take, in milliseconds. Each is asked twice.
PATIENCE = 3_000
BROKEN = "the name server sent something that makes no sense"

# What a server sent, and where the data of the records are in there. Names in the data can lead to other places.
struct Answer do
  message: Bytes
  records: List[(Int, Bytes)]
end

fn read_texts(name: String, answer: Answer) Result[List[String], String] do
  answer.records
    |> lists.map((_, data) -> strings.from_bytes(options.ok_or(joined(data, []), BROKEN)?) |> results.map_err(_ -> BROKEN))
    |> results.all
    |> results.map_err(why -> "#{name}: #{why}")
end

# A text has parts of up to 255 bytes.
fn joined(data: Bytes, found: List[Bytes]) Option[Bytes]
fn joined(<<size: U8, part: Bytes(size) | rest>>, found), do: joined(rest, lists.append(found, part))
fn joined(b"", found), do: Some(bytes.join(found))
fn joined(_, _), do: None

fn read_mail(name: String, answer: Answer) Result[List[MailServer], String] do
  found = answer.records |> lists.map((at, data) -> mail_server(answer.message, at, data)) |> options.all
  Ok(options.ok_or(found, "#{name}: #{BROKEN}")? |> lists.sort_by(one -> one.preference))
end

fn mail_server(message: Bytes, at: Int, data: Bytes) Option[MailServer] do
  match data do
    <<preference: U16 | _>> -> Some(MailServer(host: name_at(message, at + 2, [])?, preference: math.to_int(preference)))
    _ -> None
  end
end

fn servers() List[Peer] do
  lines = files.lines("/etc/resolv.conf") |> results.unwrap_or([])
  found = lines |> lists.map(words) |> lists.filter_map(line -> match line do
    ["nameserver", address | _] -> Some(udp.Peer(address:, port: 53))
    _ -> None
  end)
  if found == [] do [udp.Peer(address: "127.0.0.1", port: 53)] else found end
end

fn words(line: String) List[String] do
  strings.replace(line, "\\t", " ") |> strings.split(" ") |> lists.filter(word -> word != "")
end

fn look_up(name: String, kind: Int, servers: List[Peer]) Result[Answer, String] do
  ask_each(question(name, kind)?, kind, servers + servers, "there is no name server")
    |> results.map_err(why -> "#{name}: #{why}")
end

# A server that knows that there is nothing has answered, and one that does not work has not.
fn ask_each(question: Bytes, kind: Int, servers: List[Peer], why: String) Result[Answer, String]
fn ask_each(_, _, [], why), do: Err(why)
fn ask_each(question, kind, [server | rest], _) do
  id = random.int(0, 65_535)
  match ask(<<id: U16>> + question, server) |> results.then(message -> read(message, id, kind)) do
    Ok(Some(answer)) -> Ok(answer)
    Ok(None) -> Err("there is no such name")
    Err(why) -> ask_each(question, kind, rest, why)
  end
end

# Everything but the number in front. The last part says that a longer answer is welcome.
fn question(name: String, kind: Int) Result[Bytes, String] do
  labels = (if strings.ends_with(name, ".") do strings.slice(name, 0, strings.length(name) - 1) else name end)
    |> strings.split(".")
    |> lists.map(strings.bytes)
  is_right = labels |> lists.all(label -> bytes.length(label) > 0 and bytes.length(label) < 64)
  if not is_right or strings.length(name) > 253 do
    return Err("\`#{name}\` cannot be a name in the domain name system")
  end
  parts = labels |> lists.map(label -> <<bytes.length(label): U8, label: Bytes>>) |> bytes.join
  Ok(<<0x0100: U16, 1: U16, 0: U16, 0: U16, 1: U16, parts: Bytes, 0: U8, kind: U16, 1: U16, 0: U8, 41: U16, 1232: U16, 0: U32, 0: U16>>)
end

fn ask(question: Bytes, server: Peer) Result[Bytes, String] do
  match udp.ask(server.address, server.port, question, PATIENCE)? do
    # It was cut, as it is too long for a packet.
    <<_: U16, flags: U16 | _>> when flags / 512 % 2 == 1 -> ask_long(question, server)
    message -> Ok(message)
  end
end

fn ask_long(question: Bytes, server: Peer) Result[Bytes, String] do
  connection = tcp.open(server.address, server.port)?
  defer cast Close on connection
  call Write(<<bytes.length(question): U16, question: Bytes>>) on connection?
  receive_all(connection, b"", time.ticks() + PATIENCE)
end

fn receive_all(connection: Address[OpenConnection], came: Bytes, until: Int) Result[Bytes, String]
fn receive_all(_, <<size: U16, message: Bytes(size) | _>>, _), do: Ok(message)
fn receive_all(connection, came, until) do
  match call Read(until - time.ticks()) on connection within time.infinity? do
    Some(more) -> receive_all(connection, came + more, until)
    None -> Err("the name server closed the connection too early")
  end
end

# \`Ok(None)\` is a name that does not exist.
fn read(message: Bytes, id: Int, kind: Int) Result[Option[Answer], String] do
  match message do
    <<same: U16, flags: U16, questions: U16, count: U16, _: U32 | _>> when math.to_int(same) == id and flags >= 0x8000 ->
      match flags % 16 do
        0 -> do
          at = options.ok_or(skip_questions(message, 12, math.to_int(questions)), BROKEN)?
          Ok(Some(Answer(message:, records: options.ok_or(records(message, at, math.to_int(count), kind, []), BROKEN)?)))
        end
        3 -> Ok(None)
        code -> Err("the name server refused with code #{code}")
      end
    _ -> Err(BROKEN)
  end
end

fn from(message: Bytes, at: Int) Bytes, do: bytes.slice(message, at, bytes.length(message))

fn skip_questions(message: Bytes, at: Int, count: Int) Option[Int]
fn skip_questions(_, at, 0), do: Some(at)
fn skip_questions(message, at, count), do: skip_questions(message, after_name(message, at)? + 4, count - 1)

fn records(message: Bytes, at: Int, count: Int, kind: Int, found: List[(Int, Bytes)]) Option[List[(Int, Bytes)]]
fn records(_, _, 0, _, found), do: Some(found)
fn records(message, at, count, kind, found) do
  start = after_name(message, at)?
  match from(message, start) do
    <<own: U16, _: U16, _: U32, size: U16, data: Bytes(size) | _>> -> do
      found = if math.to_int(own) == kind do lists.append(found, (start + 10, data)) else found end
      records(message, start + 10 + math.to_int(size), count - 1, kind, found)
    end
    _ -> None
  end
end

fn after_name(message: Bytes, at: Int) Option[Int] do
  match from(message, at) do
    <<0: U8 | _>> -> Some(at + 1)
    <<size: U8, _: Bytes(size) | _>> when size < 64 -> after_name(message, at + 1 + math.to_int(size))
    <<size: U8, _: U8 | _>> when size >= 192 -> Some(at + 2)
    _ -> None
  end
end

# The rest of a name can stand further in front. It always goes back, so this ends.
fn name_at(message: Bytes, at: Int, labels: List[String]) Option[String] do
  match from(message, at) do
    <<0: U8 | _>> -> Some(lists.join(labels, "."))
    <<size: U8, label: Bytes(size) | _>> when size < 64 and lists.length(labels) < 128 -> do
      text = strings.from_bytes(label) |> results.ok
      name_at(message, at + 1 + math.to_int(size), lists.append(labels, text?))
    end
    <<to: U16 | _>> when to >= 0xc000 and math.to_int(to) - 0xc000 < at -> name_at(message, math.to_int(to) - 0xc000, labels)
    _ -> None
  end
end
`,

  files: `# Files and folders. \`files.read\` and \`files.write\` take a path and read or write a whole
# file. To read or write step by step, open the file with \`files.open\`. An open file is an actor, so
# several actors can share it, one message after the other, and it is closed when the actor that opened it ends:
#
# \`\`\`eciton
# log = files.open("app.log", Adding)?
# call WriteLine("ready") on log?
# \`\`\`
#
# \`files.walk\` and \`files.glob\` find files, and the module \`paths\` takes paths apart.

import lists
import paths
import strings

## Reads a whole file as a string. An \`Err\` says why it cannot be read.
pub extern fn read(path: String) Result[String, String]

## Reads a whole file as bytes, for binary files. An \`Err\` says why it cannot be read.
pub extern fn read_bytes(path: String) Result[Bytes, String]

## Reads the lines of a file, without their line breaks. An \`Err\` says why it cannot be read.
pub extern fn lines(path: String) Result[List[String], String]

## Writes \`text\` to a file, which is created or overwritten. An \`Err\` says why it
## cannot be written.
pub extern fn write(path: String, text: String) Result[Void, String]

## Writes bytes to a file, which is created or overwritten.
pub extern fn write_bytes(path: String, data: Bytes) Result[Void, String]

## Appends \`text\` to a file, and creates the file if it does not exist.
pub extern fn append(path: String, text: String) Result[Void, String]

## Returns \`true\` if a file or folder exists at \`path\`.
pub extern fn exists(path: String) Bool

## Returns \`true\` if this error of \`files\` says that a file or folder does not exist: the one at the path, or the folder that
## it should go into. It is for the error as it was returned, without anything added to it.
##
## \`\`\`eciton
## #| import files
## fn settings() Result[String, String] do
##   match files.read("settings.toml") do
##     Err(why) when files.is_missing(why) -> Ok("")
##     other -> other
##   end
## end
## \`\`\`
pub extern fn is_missing(error: String) Bool

## Returns \`true\` if this error of \`files\` says that the user of the program does not have the permission.
pub extern fn is_denied(error: String) Bool

## Deletes a file or an empty folder.
pub extern fn delete(path: String) Result[Void, String]

## Deletes a file, or a folder with everything in it. Symbolic links in there are deleted, and what they lead to
## stays. It is no error if nothing exists at \`path\`. After an \`Err\` a part may be gone.
pub extern fn delete_all(path: String) Result[Void, String]

## Returns the names of the entries of a folder, sorted.
pub extern fn list(folder: String) Result[List[String], String]

## Creates a folder and its parent folders. It is no error if it exists already.
pub extern fn make_folder(path: String) Result[Void, String]

## Copies a file with its permissions. An existing file at \`to\` is overwritten.
pub extern fn copy(from: String, to: String) Result[Void, String]

## Copies a file, or a folder with everything in it. Files that exist only in \`to\` stay there. Symbolic links are
## copied as links. Sockets, pipes and devices are an \`Err\`.
pub extern fn copy_all(from: String, to: String) Result[Void, String]

## Renames or moves a file or folder, in one step. An existing file at \`to\` is replaced. Both have to be on the same
## file system: otherwise use \`copy_all\` and \`delete_all\`.
pub extern fn rename(from: String, to: String) Result[Void, String]

## Writes \`text\` to a file in one step: another program, or this one after a power failure, finds either the old
## contents or all of the new ones. It takes longer than \`write\`, as it waits until the disk has everything.
pub extern fn write_atomic(path: String, text: String) Result[Void, String]

## Writes bytes to a file in one step, like \`write_atomic\`.
pub extern fn write_bytes_atomic(path: String, data: Bytes) Result[Void, String]

## Creates an empty folder for temporary files and returns its path. Only this user can open it, and it is deleted
## with everything in it when the actor that called this ends.
##
## \`\`\`eciton
## folder = files.temp_folder()?
## files.write("#{folder}/notes.txt", "gone soon")?
## \`\`\`
pub extern fn temp_folder() Result[String, String]

## Creates an empty temporary file and returns its path. Only this user can open it, and it is deleted
## when the actor that called this ends.
pub extern fn temp_file() Result[String, String]

## What can be at a path. \`Other\` is a socket, a pipe or a device.
pub type Kind =
  | File
  | Folder
  | Link
  | Other

## The metadata of a file or folder. \`size\` is in bytes, \`changed\` the Unix timestamp in milliseconds of the last
## change of its contents, and \`mode\` its permissions as in \`chmod\`, like \`644\`.
pub struct Info do
  path: String
  kind: Kind
  size: Int
  changed: Int
  mode: String
end

## Returns the metadata of a file or folder. Symbolic links are followed.
##
## \`\`\`eciton
## files.info("/")?.kind  # => Folder
## \`\`\`
pub extern fn info(path: String) Result[Info, String]

## Returns the metadata of the link itself, if there is a symbolic link at \`path\`.
pub extern fn link_info(path: String) Result[Info, String]

## Returns the metadata of all entries of a folder, sorted by name. Symbolic links are not followed.
pub extern fn entries(folder: String) Result[List[Info], String]

## Returns everything in a folder, recursively and sorted, each folder before what is in it. Symbolic links
## are not followed.
##
## \`\`\`eciton
## #| import maps
## entries = files.walk("programs")?
## sources = entries |> lists.filter(one -> paths.extension(one.path) == "etn")
## #| _ = sources
## \`\`\`
pub fn walk(folder: String) Result[List[Info], String], do: walk(folder, _ -> true)

## Returns everything in a folder like \`walk\`, but only enters the folders for which \`enters\` returns \`true\`:
## \`files.walk(".", folder -> paths.name(folder.path) != ".git")\`. The others are in the result, without what is
## in them.
pub fn walk(folder: String, enters: fn(Info) Bool) Result[List[Info], String], do: walk_on(entries(folder)?, 0, enters, [])

fn walk_on(all: List[Info], at: Int, enters: fn(Info) Bool, found: List[Info]) Result[List[Info], String] do
  match lists.get(all, at) do
    Some(one) when one.kind == Folder and enters(one) ->
      walk_on(all, at + 1, enters, walk_on(entries(one.path)?, 0, enters, lists.append(found, one))?)
    Some(one) -> walk_on(all, at + 1, enters, lists.append(found, one))
    None -> Ok(found)
  end
end

## Returns the paths of all files and folders that match a pattern as in \`paths.matches\`, sorted. Folders that
## cannot be read are skipped. \`**\` does not follow symbolic links.
##
## \`\`\`eciton
## files.glob("docs/guide/w*.md")  # => ["docs/guide/web-apps.md", "docs/guide/web.md"]
## \`\`\`
pub fn glob(pattern: String) List[String] do
  parts = paths.normalize(pattern) |> strings.split("/") |> lists.filter(part -> part != "")
  search(if paths.is_absolute(pattern) do "/" else "" end, parts) |> lists.unique |> lists.sort
end

fn search(folder: String, parts: List[String]) List[String]
fn search(_, []), do: []
fn search(folder, ["**" | rest]) do
  inner = entries_of(folder) |> lists.filter(one -> not strings.starts_with(paths.name(one.path), "."))
  deeper = inner |> lists.filter(one -> one.kind == Folder) |> lists.flat_map(one -> search(one.path, ["**" | rest]))
  here = if rest == [] do lists.map(inner, one -> one.path) else search(folder, rest) end
  here + deeper
end

fn search(folder, [part | rest]) do
  found = if has_pattern(part) do
    entries_of(folder)
      |> lists.map(one -> one.path)
      |> lists.filter(path -> paths.matches_name(paths.name(path), part))
  else
    [paths.join(folder, strings.replace(part, "\\\\", ""))] |> lists.filter(exists)
  end
  if rest == [] do found else lists.flat_map(found, path -> search(path, rest)) end
end

fn has_pattern(part: String) Bool, do: lists.any(["*", "?", "[", "{"], sign -> strings.contains(part, sign))

fn entries_of(folder: String) List[Info] do
  match entries(if folder == "" do "." else folder end) do
    Ok(all) when folder == "" -> lists.map(all, one -> one with (path: paths.normalize(one.path)))
    Ok(all) -> all
    Err(_) -> []
  end
end

## Creates a symbolic link at \`path\` that leads to \`target\`. A relative target starts at the folder of the link, and
## does not have to exist.
pub extern fn link(path: String, target: String) Result[Void, String]

## Returns where a symbolic link leads, as it is written in the link.
pub extern fn link_target(path: String) Result[String, String]

## Returns the absolute path without any symbolic links and \`..\`. Everything in it has to exist. So
## \`paths.is_inside(files.resolve(path)?, files.resolve(folder)?)\` is \`true\` only if the file really is in the
## folder.
pub extern fn resolve(path: String) Result[String, String]

## Sets the permissions of a file or folder, as in \`chmod\`: \`files.set_mode("deploy.sh", "755")\`.
pub extern fn set_mode(path: String, mode: String) Result[Void, String]

## The mode in which a file is opened.
pub type Access =
  ## Read only, from the start. The file has to exist.
  | Reading
  ## Truncates the file: it starts empty.
  | Writing
  ## Keeps the contents and appends: writes go to the end, wherever it reads.
  | Adding
  ## Keeps the contents, and reads and writes at one position.
  | Changing

# Private to this module, so every OpenFile has a file.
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

## An open file. It processes one message after the other, so lines of several actors never interleave. It ends,
## and closes the file, along with the actor that started it.
pub actor OpenFile(handle: Handle, owner: Address) do
  state file: Int = begin(handle.number, owner)

  ## Reads the next line, without its line break. Returns \`None\` at the end of the file.
  on ReadLine() Result[Option[String], String], do: next_line(file)

  ## Reads the next bytes, at most as many as given. Returns \`None\` at the end of the file.
  on Read(most: Int) Result[Option[Bytes], String], do: next_bytes(file, most)

  ## Writes bytes. When the reply comes, the operating system has them.
  on Write(data: Bytes) Result[Void, String], do: put(file, data)

  ## Writes a string and a line break.
  on WriteLine(line: String) Result[Void, String], do: put_line(file, line)

  ## Moves to another position, in bytes from the start.
  on Seek(position: Int) Result[Void, String], do: move(file, position)

  ## Returns the size of the file in bytes.
  on Size() Result[Int, String], do: size(file)

  ## Closes the file, after all messages that were sent before.
  on Close() do
    stop
  end

  on Down(_, _) do
    stop
  end
end

## Opens a file as an actor. An \`Err\` says why it cannot be opened.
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

## Watches a file, or a folder with everything in it, until the calling actor ends or the returned address gets a \`Close\`.
## \`tell\` is called with the path of each file that was written, created, deleted or renamed. It usually sends a message:
## \`files.watch("notes", path -> index |> cast Changed(path))\`.
##
## - It does not say what happened. Look at the file then, which may be gone again.
## - Several changes shortly after each other are told once, when nothing more has come for 50 ms, or after a second.
## - If very much changes at once, the system leaves something out. Then \`path\` is that of the folder itself.
## - It needs Linux, and changes made by other machines in a network folder are not seen.
pub fn watch(path: String, tell: fn(String)) Result[Address[FileWatch], String] do
  watch = spawn FileWatch(opener(), path, tell)
  call Begin on watch?
  Ok(watch)
end

extern fn begin_watch(path: String) Result[Int, String]
extern fn changed(handle: Int) List[String]
extern fn await(handle: Int)

QUIET = 50
LONGEST = 1000

## What \`watch\` returns.
pub actor FileWatch(owner: Address, path: String, tell: fn(String)) do
  state handle: Option[Int] = None
  # What has changed and nobody knows yet, when that began, and how often something came since.
  state news: List[String] = []
  state since: Int = 0
  state count: Int = 0

  on Start, do: monitor owner

  on Begin Result[Void, String] do
    match begin_watch(path) do
      Ok(handle) -> do
        await(handle)
        reply Ok() with (handle: Some(handle))
      end
      Err(why) -> do
        cast Close on self
        Err(why)
      end
    end
  end

  # The runtime sends this when something happened.
  on Ready() do
    match handle do
      Some(handle) -> do
        found = changed(handle)
        await(handle)
        if found != [] do
          cast Settle(count + 1) on self after QUIET
          next with (news: lists.unique(news + found), since: if news == [] do time.ticks() else since end, count: count + 1)
        end
      end
      None -> None
    end
  end

  on Settle(number: Int) do
    if news != [] and (number == count or time.ticks() - since >= LONGEST) do
      lists.for_each(news, tell)
      next with (news: [])
    end
  end

  ## Stops watching.
  on Close(), do: stop

  on Down(_, _), do: stop
end
`,

  html: `# HTML templates for web pages. \`html"..."\` has the type \`Html\`, and interpolated values are escaped,
# which prevents cross-site scripting (XSS):
#
# \`\`\`eciton
# name = "<script>alert(1)</script>"
# html"<p>Hello #{name}</p>".value      # => "<p>Hello &lt;script&gt;alert(1)&lt;/script&gt;</p>"
# \`\`\`
#
# A value of type \`Html\` is inserted unescaped, and so is a list of them:
#
# \`\`\`eciton
# rows = ["tea", "cake"] |> lists.map(name -> html"<li>#{name}</li>")
# html"<ul>#{rows}</ul>".value          # => "<ul><li>tea</li><li>cake</li></ul>"
# \`\`\`
#
# In a quoted attribute, a Bool or an Option decides whether the attribute is there: \`checked="#{is_done}"\`. Where
# escaping is not enough, like in a \`<script>\`, a value does not compile.

import json
import strings

## A fragment of HTML. \`html.Html(text)\` converts any string, without escaping. Use it only for trusted content that
## contains no user input, for example a file of the program:
## \`html.Html(assets.text("templates/page.html"))\`.
pub newtype Html = String

## Embeds a value for the scripts of a page, as JSON in an element with this \`id\`. A script reads it with
## \`JSON.parse(document.getElementById("cart").textContent)\`.
##
## \`\`\`eciton
## html.data("cart", ["</script>"]).value  # => "<script type=\\"application/json\\" id=\\"cart\\">[\\"\\\\u003c/script>\\"]</script>"
## \`\`\`
pub fn data[A](id: String, value: A) Html do
  # In JSON a \`<\` only occurs in strings. Without one, nothing can close the element.
  text = Html(json.write(value) |> strings.replace("<", "\\\\u003c"))
  Html("<script type=\\"application/json\\" id=\\"#{html"#{id}".value}\\">#{text.value}</script>")
end
`,

  http: `# HTTP server and client, with streaming, server-sent events and WebSockets.
# \`http.serve(8080, route)\` is all that a small server needs.

## An HTTP request, as a route gets it. \`path\` has the segments of the path, so \`/users/7\` is
## \`["users", "7"]\` and \`/\` is \`[]\`. A \`HEAD\` request arrives as a
## \`GET\`, and the body of the response is not sent. The names of the headers are in lower case. If a
## parameter is in the query twice, the last one wins. \`http.body\` returns the body as it was sent,
## and \`http.body_text\` as a string. \`target\` is the request target as it was sent.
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

## The body of a request. If it has more than 1 MB, it is still being received when the route begins, so the
## route decides how to consume it: \`http.body\` waits for all of it, \`http.save_body\` streams it to a
## file, and \`http.fold_body\` processes it piece by piece. In a test, use
## \`http.Here(b"...")\`.
pub type Body =
  ## The complete body.
  | Here(data: Bytes)
  ## A body that is still being received. It can be read once, and only before the response is sent.
  | Coming(from: Upload)

## The source of a streamed request body.
pub struct Upload do
  connection: Address[Uploading]
  number: Int
end

protocol Uploading do
  on Pull(request: Int) Result[Option[Bytes], String]
end

## An HTTP response. \`url\` is the final URL after redirects, and only the response to an \`Outgoing\` request has it.
## \`socket\` is set by \`http.websocket\`, and \`make\` and \`size\` by \`http.stream\` and \`http.events\`.
pub struct Response do
  status: Int = 200
  headers: List[(String, String)] = []
  body: Bytes = b""
  url: String = ""
  socket: Option[fn(Address[WebSocket]) Address[Receiver]] = None
  make: Option[fn(Address[Stream]) Void] = None
  size: Option[Int] = None
end

## The program has an actor for each WebSocket, which implements this protocol to receive messages. Every text
## message arrives as a whole.
pub protocol Receiver do
  on Received(text: String)
end

## A request to another server. \`http.get\` is enough to fetch a page, and this is for
## everything else. \`timeout\` is in milliseconds, for the whole exchange. With \`follow\`,
## redirects are followed, up to 10 times. If one leads to another server, headers that can hold a secret, like
## \`authorization\` and \`cookie\`, are not sent there. \`make\` and \`size\` are set by
## \`http.with_pieces\`.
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

## Returns \`true\` if this error of a request says that \`timeout\` was over. The server may have done what the request asked for, unless
## \`is_unreachable\` is \`true\` too. It is for the error as it was returned, without anything added to it.
pub extern fn is_timeout(error: String) Bool

## Returns \`true\` if this error of a request or a WebSocket says that there was no connection to the server: its host is not
## known, nobody listens there, or it did not answer in time. No server has seen the request, so it can be sent again, also a \`POST\`.
##
## \`\`\`eciton
## #| import http
## #| import time
## fn order(request: Outgoing) Result[Response, String] do
##   match http.send(request) do
##     Err(why) when http.is_unreachable(why) -> do
##       time.sleep(1_000)
##       http.send(request)
##     end
##     other -> other
##   end
## end
## \`\`\`
pub extern fn is_unreachable(error: String) Bool

extern fn exchange(request: Outgoing) Result[Response, String]
extern fn dial(request: Outgoing) Result[Int, String]

## Sends a \`GET\` request. An \`Err\` says why there was no response. A status like 404 is a response, and no \`Err\`.
pub fn get(url: String) Result[Response, String], do: send(Outgoing(url:))

## Sends a request with any method: \`http.send(http.Outgoing(method: "DELETE", url:))\`.
pub fn send(request: Outgoing) Result[Response, String] do
  match request.make do
    Some(make) -> do
      _, response = send_pieces(request, make, true)?
      Ok(response)
    end
    None -> exchange(request)
  end
end

## Sends a value as JSON in a \`POST\` request.
pub fn post_json[A](url: String, value: A) Result[Response, String] do
  headers = [("content-type", "application/json")]
  send(Outgoing(method: "POST", url:, headers:, body: strings.bytes(as_json(value))))
end

## Sends a request and folds over the response body piece by piece, as it arrives, so it can be larger
## than the memory, or endless. \`f\` gets the accumulator, which starts as \`first\`, and the next piece. An
## \`Err\` stops it at once. With a status outside of 200 to 299 nothing is streamed: then the
## response has its body, and \`f\` is not called. \`timeout\` applies to each piece.
##
## \`\`\`eciton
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

## Downloads a response of any size into a file, and returns its size. An existing file is overwritten. On
## an error the file is deleted.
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

## Returns the request with a streaming body, which is produced piece by piece, so it can be larger than the memory.
## \`make\` works as in \`http.stream\`: it runs in its own actor, and is blocked while the
## server reads more slowly (backpressure). On an \`Err\` or a crash the request is aborted, so the server never takes
## a partial body for a complete one, and \`http.send\` returns that \`Err\`.
##
## \`\`\`eciton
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
## \`timeout\` applies to each piece, and then to the response. If the server rejects the body, or
## responds before it has all of it, \`make\` is stopped, and its \`defer\` still runs. If the server
## redirects the request to another URL that needs the body too, \`make\` runs once more.
pub fn with_pieces(request: Outgoing, make: fn(Address[Stream]) Result[Void, String]) Outgoing do
  request with (body: b"", make: Some(make), size: None)
end

## The same for a body of known size, in bytes. Some servers require it. If \`make\` sends
## more or less than that, the request is aborted.
pub fn with_pieces(request: Outgoing, size: Int, make: fn(Address[Stream]) Result[Void, String]) Outgoing do
  request with (body: b"", make: Some(make), size: Some(size))
end

## Uploads a file of any size as the body of a request:
## \`http.Outgoing(method: "PUT", url:) |> http.upload("film.mp4")\`. \`timeout\` works as in
## \`http.with_pieces\`.
pub fn upload(request: Outgoing, path: String) Result[Response, String] do
  file = files.open(path, Reading)?
  defer cast Close on file
  size = call Size on file?
  # Otherwise an empty body would pass for the complete file.
  if size == 0 and call Read(1) on file within time.infinity? != None do
    Err("#{path} does not say how large it is, so only \`http.with_pieces\` can send it")
  else
    request
      |> with_pieces(size, out -> do
        # After a redirect the body can be needed twice.
        call Seek(0) on file?
        copy(file, path, out, size)
      end)
      |> send()
  end
end

COPIED = 65_536

fn copy(file: Address[OpenFile], path: String, out: Address[Stream], left: Int) Result[Void, String] do
  if left == 0 do
    # If the file grows meanwhile, only its original size is sent.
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

# Returns the number of the response and what has arrived of it, as \`open_answer\` does.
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
    # A redirect: the body has to be sent again.
    None -> send_body(number, make, is_whole)
  end
end

fn make_body(number: Int, make: fn(Address[Stream]) Result[Void, String]) Result[Void, String] do
  out = spawn RequestStream(number, opener())
  work = tasks.async(() -> if makes_body(number) do make(out) else Ok() end)
  made = tasks.await(work, time.infinity)
  # After this reply everything sent before is on its way, and nothing follows it.
  call End on out within time.infinity
  cast Finish on out
  match made do
    Ok(made) -> made
    Err(why) -> Err("the body was not made: #{why}")
  end
end

actor RequestStream(number: Int, owner: Address) do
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

  # The server can close the connection or respond while nothing is being sent.
  on Look() do
    if is_open do
      send_piece(number, b"")
      self |> actors.cast(Look(), 500)
    end
  end

  on Finish(), do: stop
  on Down(_, _), do: stop
end

## Returns a response with a plain string as its body.
pub fn text(body: String) Response, do: Response(body: strings.bytes(body))

## Returns the whole body of a request. An \`Err\` says why it did not arrive, or that it has more than 10 MB.
pub fn body(request: Request) Result[Bytes, String], do: body(request, 10_000_000)

## The same with another limit, in bytes. The whole body is held in memory.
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

## Returns the body of a request as a string, with at most 10 MB. An \`Err\` says where it is invalid UTF-8.
pub fn body_text(request: Request) Result[String, String], do: strings.from_bytes(body(request)?)

## Folds over a request body piece by piece, so it can be larger than the memory. \`f\` gets the
## accumulator, which starts as \`first\`, and the next piece. An \`Err\` stops it at once. Pieces are split at arbitrary
## positions, so a line can span two of them. The total size is unlimited. Waiting
## for them does not count towards \`actors.limit_time\`, but after a minute without data it fails with a timeout.
##
## \`\`\`eciton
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

## Streams the body of a request into a file, and returns its size. An existing file is overwritten.
## On an error, or if there are more than \`most\` bytes, the file is deleted.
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

## Returns a response with binary data, like a picture. \`kind\` is its content type: \`image/png\`.
pub fn bytes(body: Bytes, kind: String) Response, do: Response(headers: [("content-type", kind)], body:)

## Serves a static file from a folder in \`assets\`, or a 404 if it does not exist. \`path\` is the path relative to
## the folder, and a subfolder is served as its \`index.html\`. The content type follows from the file
## extension. Nothing outside of \`files\` can be reached. If the client has the file cached already, the response is
## a 304 without a body.
##
## \`\`\`eciton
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

## Serves a file from the disk, of any size, or a 404 if it does not exist. The content type follows from the file
## extension. The file is streamed, so it does not have to fit into memory, and range requests are supported:
## players can seek in a video that way, and interrupted downloads resume. If the client has the file cached
## already, the response is a 304 without a body.
##
## The path is used as it is, so validate user input first. Segments of \`request.path\`
## never lead out of a folder (path traversal):
##
## \`\`\`eciton
## #| import http
## fn route(request: Request) Response
## fn route(Request(method: "GET", path: ["films", name], ..) as request), do: http.file(request, "films/#{name}")
## fn route(_), do: http.status(404)
## \`\`\`
##
## If the file changes while it is sent, the connection is aborted, so the client never gets a mixture of two versions.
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

# Most files are too small to need an actor for streaming.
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

## Returns the response with an \`ETag\`, a hash of its body. A client that has it cached sends the tag with its
## next request, and then the response is only a 304 (Not Modified). The page is still rendered,
## but not transferred:
## \`http.json(users) |> http.with_etag(request)\`. If the response has an \`etag\` header already, that one is used.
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

# What a conditional or range request asks for. The end of a part is exclusive.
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
    # \`if-range\`: the client has a part of another version.
    (Some(_), Some(other)) when other != tag -> Whole
    (Some("bytes=" + range), _) when request.method == "GET" -> part_in(strings.split(range, "-"), size)
    _ -> Whole
  end
end

# Invalid ranges and multiple ranges are ignored.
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

# Returns \`true\` if the client has this version cached.
fn is_known(request: Request, tag: String) Bool do
  match maps.get(request.headers, "if-none-match") do
    Some("*") -> true
    Some(known) -> strings.split(known, ",") |> lists.map(one -> strip(strings.trim(one))) |> lists.contains(strip(tag))
    None -> false
  end
end

# The prefix \`W/\` marks a weak tag: the same page in other bytes, for example compressed.
fn strip(tag: String) String
fn strip("W/" + tag), do: tag
fn strip(tag), do: tag

fn unchanged(response: Response, tag: String) Response do
  about_body = ["content-type", "content-language", "content-disposition"]
  headers = lists.filter(response.headers, (name, _) -> not lists.contains(about_body, strings.lower(name)))
  # The response with a body has this header too, if it can be compressed.
  Response(status: 304, headers: with_header(headers, "etag", tag) |> lists.append(("vary", "accept-encoding")))
end

fn with_header(headers: List[(String, String)], name: String, value: String) List[(String, String)] do
  lists.filter(headers, (other, _) -> strings.lower(other) != name) |> lists.append((name, value))
end

## Returns the content type for a file name, by its extension: \`text/css; charset=utf-8\` for \`style.css\`.
pub fn kind_of(name: String) String do
  ending = strings.split(name, ".") |> lists.last |> options.unwrap_or("") |> strings.lower
  match ending do
    "avif" -> "image/avif"
    "css" -> "text/css; charset=utf-8"
    "csv" -> "text/csv; charset=utf-8"
    "gif" -> "image/gif"
    "htm" or "html" -> "text/html; charset=utf-8"
    "ico" -> "image/x-icon"
    "jpeg" or "jpg" -> "image/jpeg"
    "js" or "mjs" -> "text/javascript; charset=utf-8"
    "json" or "map" -> "application/json"
    "md" -> "text/markdown; charset=utf-8"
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

## Returns a response with an HTML page: \`http.html(html"<h1>Hello #{name}</h1>")\`.
pub fn html(page: Html) Response do
  Response(headers: [("content-type", "text/html; charset=utf-8")], body: strings.bytes(page.value))
end

## Returns a response with any value, serialized as JSON.
pub fn json[A](value: A) Response do
  Response(headers: [("content-type", "application/json")], body: strings.bytes(as_json(value)))
end

## Returns a response with only a status code and its reason phrase, like \`Not Found\`, as the body.
pub fn status(code: Int) Response, do: Response(status: code, body: strings.bytes(phrase(code)))

## Redirects the browser to another URL, with the status 303.
pub fn redirect(to: String) Response, do: Response(status: 303, headers: [("location", to)])

## A cookie, which the browser stores and sends with every request. Without a \`lifetime\`, in milliseconds,
## it is deleted when the browser closes. By default it is only sent over TLS, or to the same computer, and
## scripts cannot read it. Other sites cannot send it with a form.
pub struct Cookie do
  name: String
  value: String
  lifetime: Option[Int] = None
  path: String = "/"
  is_secure: Bool = true
  is_readable: Bool = false
end

## Returns the cookies of a request, by name.
pub fn cookies(request: Request) Map[String, String] do
  sent = options.unwrap_or(maps.get(request.headers, "cookie"), "")
  strings.split(sent, ";") |> lists.reduce({}, (found, one) -> match strings.split(strings.trim(one), "=") do
    [name | [first | more]] -> maps.put(found, name, urls.decode(lists.join([first] + more, "=")))
    _ -> found
  end)
end

## Returns the value of a header in a response, whatever the case of its name, and the first one if there are several:
## \`http.header(response, "location")\`. The headers of a request are a map with names in lower case: \`maps.get(request.headers, "host")\`.
pub fn header(response: Response, name: String) Option[String] do
  match lists.find(response.headers, (key, _) -> strings.lower(key) == strings.lower(name)) do
    Some((_, value)) -> Some(value)
    None -> None
  end
end

## Returns the response with a cookie to set: \`http.redirect("/") |> http.with_cookie(cookie)\`.
pub fn with_cookie(response: Response, cookie: Cookie) Response do
  age = match cookie.lifetime do
    Some(ms) -> "; Max-Age=#{ms / 1000}"
    None -> ""
  end
  secure = if cookie.is_secure do "; Secure" else "" end
  hidden = if cookie.is_readable do "" else "; HttpOnly" end
  line = "#{urls.encode(cookie.name)}=#{urls.encode(cookie.value)}; Path=#{cookie.path}#{age}#{secure}#{hidden}; SameSite=Lax"
  response with (headers: lists.append(response.headers, ("set-cookie", line)))
end

## Returns the response with an instruction to delete a cookie.
pub fn without_cookie(response: Response, name: String) Response do
  with_cookie(response, Cookie(name:, value: "", lifetime: Some(0)))
end

## Returns a response with a streaming body, which is produced piece by piece, so it can be larger than the memory,
## and its first part is sent before the last one is known. \`make\` runs in its own actor, without
## a time limit, and the body ends when it returns. Resources that it opened, like a file, are closed then.
## If the client disconnects, \`make\` is stopped, and its \`defer\` still runs. If it
## crashes, the connection is aborted, so the client never takes a partial body for a complete one.
##
## \`\`\`eciton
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

## The same for a body of known size, in bytes, so the client can show the progress.
## If \`make\` sends more or less than that, the connection is aborted.
pub fn stream(kind: String, size: Int, make: fn(Address[Stream]) Void) Response do
  Response(headers: [("content-type", kind)], make: Some(make), size: Some(size))
end

## Returns a response that pushes events to a browser (server-sent events). The browser receives them
## with \`new EventSource("/news")\`, which reconnects if the connection breaks. Every event is
## created with \`http.event\`. If other actors send the events, \`make\` passes them the stream, and waits:
##
## \`\`\`eciton
## #| import http
## #| import time
## #| actor News do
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
## An actor with a list of streams can \`monitor\` them, to be notified when a browser disconnects.
pub fn events(make: fn(Address[Stream]) Void) Response do
  headers = [("content-type", "text/event-stream"), ("cache-control", "no-cache"), ("x-accel-buffering", "no")]
  Response(headers:, make: Some(make))
end

## Returns an event with data, for a \`Stream\` of \`http.events\`: \`cast Send(http.event("hello")) on out\`.
pub fn event(data: String) Bytes, do: event(data, "", "")

## The same with an event name, for \`addEventListener(name, ...)\` in the browser.
pub fn event(data: String, name: String) Bytes, do: event(data, name, "")

## The same with an \`id\`. A browser that reconnects sends the last one it received in the header
## \`last-event-id\`. For an event without a name, pass \`""\`.
pub fn event(data: String, name: String, id: String) Bytes do
  lines = strings.split(one_way(data), "\\n") |> lists.map(line -> "data: #{line}\\n")
  strings.bytes(field("event", name) + field("id", id) + lists.join(lines, "") + "\\n")
end

fn one_way(text: String) String, do: text |> strings.replace("\\r\\n", "\\n") |> strings.replace("\\r", "\\n")

# The line break at the end is always there, so no value can inject another field.
fn field(name: String, value: String) String
fn field(_, ""), do: ""
fn field(name, value) do
  match strings.split(one_way(value), "\\n") do
    [first | _] -> "#{name}: #{first}\\n"
    _ -> ""
  end
end

## Returns the response, marked to be sent without compression. By default, text, JSON and the like are compressed with
## gzip from 1 KB on, if the client accepts it. If an attacker can see the size of such responses, and can
## have the server repeat a string of theirs in them, they can guess other contents letter by letter (BREACH). So
## use this for responses that contain both a secret and user input:
## \`http.json(found) |> http.uncompressed\`. It sets \`cache-control: no-transform\`, which proxies respect too.
pub fn uncompressed(response: Response) Response do
  response with (headers: lists.append(response.headers, ("cache-control", "no-transform")))
end

## The rules for cross-origin requests (CORS), see \`http.cors\`. An origin is the start of a URL, like
## \`https://app.example.com\`, and \`*\` allows all of them. Without \`headers\`, a page can only send those that
## every form could, and \`content-type\`. It can read the usual response headers, and those in \`readable\`.
## Cookies are only sent \`with_cookies\`. A browser caches these permissions for \`lifetime\` milliseconds.
pub struct Cors do
  origins: List[String]
  methods: List[String] = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]
  headers: List[String] = []
  readable: List[String] = []
  with_cookies: Bool = false
  lifetime: Int = 600_000
end

## Returns the route with cross-origin access for pages of other sites (CORS). It also answers the preflight
## requests with \`OPTIONS\`, in which browsers ask for permission:
##
## \`\`\`eciton
## #| import http
## #| fn route(_: Request) Response, do: http.status(404)
## fn main(), do: http.serve(8080, route |> http.cors(http.Cors(origins: ["https://app.example.com"])))
## \`\`\`
##
## CORS only restricts what browsers let a page do. All other clients can send any request, as always.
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

# A cache must not reuse the response for one origin for another.
fn with_vary(response: Response) Response, do: response with (headers: lists.append(response.headers, ("vary", "origin")))

## Returns the route with protection against cross-site request forgery (CSRF). A browser sends the cookies of a
## user with every request, whatever page caused it, so another site could act in their name. A request from such a page
## gets a 403. \`GET\` and \`OPTIONS\` are always allowed, so they must not change anything, but a
## WebSocket is checked. Forms need no CSRF token for this, as browsers send the origin of a request
## themselves. Clients that are no browsers do not, and are allowed.
##
## \`\`\`eciton
## #| import http
## #| fn route(_: Request) Response, do: http.status(404)
## fn main(), do: http.serve(8080, http.same_origin(route))
## \`\`\`
pub fn same_origin(route: fn(Request) Response) fn(Request) Response, do: same_origin(route, [])

## The same, with other origins that are trusted too: \`["https://admin.example.com"]\`.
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
    # An older browser. Comparing the host has to do.
    (None, Some(origin)) -> options.map(strings.split_once(origin, "://"), (_, host) -> host) == header("host")
    (None, None) -> true
  end
end

## Returns a key for the client of a request, for rate limiting: its IP address without the port. With IPv6 it is the
## first half (/64), as every home has all addresses in it. Behind a proxy, apply \`http.behind_proxy\` first.
pub fn visitor(request: Request) String, do: visitor_of(request.peer)

## Returns the route for use behind a reverse proxy, like Caddy or nginx: \`peer\` becomes the client of the proxy, from
## the last entry of \`x-forwarded-for\`. Only for programs that are not reachable without the proxy, as any other client
## can forge this header.
pub fn behind_proxy(route: fn(Request) Response) fn(Request) Response do
  request -> match maps.get(request.headers, "x-forwarded-for") do
    Some(all) -> route(request with (peer: strings.split(all, ",") |> lists.last |> options.unwrap_or("") |> strings.trim))
    None -> route(request)
  end
end

## A rate limiter. It allows bursts of \`most\` requests, and then one more whenever its
## share of \`each\` milliseconds is over: with \`Limiter(10, 60_000)\` every six seconds. So nobody gets more than
## twice \`most\` in any such interval.
##
## \`\`\`eciton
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
## A key is any string: an IP address, a user, a token. It stores 100,000 of them, about 20 MB. If there are more within
## the interval, the oldest ones are evicted.
pub actor Limiter(most: Int, each: Int) do
  # The time at which the debt of each key is paid off, for the current interval and the previous one. A key in neither
  # has no debt left. The two maps are not in a struct, as a map in one is copied.
  state now: Map[String, Int] = {}
  state before: Map[String, Int] = {}
  state since: Int = time.ticks()

  on Start() do
    if most < 1 or each < 1 do
      panic("a \`Limiter\` allows something at least once, in at least a millisecond, and not #{most} times in #{each}")
    end
  end

  ## Takes one request for this key. \`Ok\` allows it, and an \`Err\` has the milliseconds until the next one is allowed.
  on Take(key: String) Result[Void, Int] do
    ticks = time.ticks()
    key = short(key)
    is_over = ticks - since >= each or maps.length(now) >= MOST_SEEN
    # In fractions of a millisecond, \`most\` of them, so nothing is rounded.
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

# Long keys are hashed, so nobody can fill the memory with them.
fn short(key: String) String do
  if strings.length(key) > 64 do crypto_sum(strings.bytes(key)) else key end
end

## Returns the route with rate limiting: \`key\` returns the key of a request for the limiter. Above the limit, a client
## gets a 429, which says when to retry:
##
## \`\`\`eciton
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

## Returns a response with the status 429 (Too Many Requests), which tells the client to retry after \`milliseconds\`.
pub fn too_many(milliseconds: Int) Response do
  status(429) with (headers: [("retry-after", "#{(milliseconds + 999) / 1000}")])
end

## Upgrades the connection to a WebSocket, so both sides can send messages at any time. \`start\` returns the
## actor that receives them. A browser lets every website connect, cookies
## included: where that matters, check \`origin\` in the headers of the request first.
pub fn websocket(start: fn(Address[WebSocket]) Address[Receiver]) Response do
  Response(socket: Some(start))
end

## Opens a WebSocket connection as a client, to a URL like \`wss://example.com/chat\`.
## \`start\` returns the actor that receives the messages, and it is running when this
## function returns:
##
## \`\`\`eciton
## #| import http
## #| import io
## actor Listener(socket: Address[WebSocket]) do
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

## The same with headers or another \`timeout\`, which applies until the connection is established.
## All other fields of the request are ignored: \`http.Outgoing(url:, headers: [("authorization", token)])\`.
pub fn connect_with(request: Outgoing, start: fn(Address[WebSocket]) Address[Receiver]) Result[Address[WebSocket], String] do
  number = dial(request)?
  socket = spawn WebSocket(Line(number:), start)
  # The reply comes as soon as the actor of the program is running.
  _ = call Peer on socket
  Ok(socket)
end

## Runs an HTTP server on a port, for as long as the program runs.
pub fn serve(port: Int, route: fn(Request) Response) do
  running = spawn HttpServer(port, route)
  link running
  time.sleep(time.infinity)
end

## The same over TLS, for \`https://\` and \`wss://\`:
##
## \`\`\`eciton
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

## A TLS certificate: two files in PEM format. \`chain\` is the
## certificate, followed by the intermediate certificates up to a trusted certificate authority. \`key\` is
## the private key. When the files are replaced, new connections use the new ones, so
## no restart is needed.
pub struct Certificate do
  chain: String
  key: String
end

extern fn as_json[A](value: A) String
extern fn phrase(status: Int) String
extern fn bind(port: Int) Int
extern fn bind_at(address: String, port: Int) Int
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

## Sets the maximum number of open incoming connections of this program: in total, and per client IP
## address. Above it a client gets a 503, or is disconnected with TLS. The default follows from the limits of the system
## for open files and memory, and is a quarter of that for one address that is not in a private network.
##
## Behind a proxy all connections come from its address, so there the second limit has to be as high as the first.
pub extern fn limit_connections(all: Int, from_one: Int)

extern fn drain() Int
extern fn show(handle: Int, chain: String, key: String)
extern fn first_look(handle: Int) Int
extern fn is_last(handle: Int) Bool
extern fn is_idle(handle: Int) Bool
extern fn upgrade(handle: Int, response: Response) Bool
extern fn take_over(handle: Int)
extern fn begin_pieces(handle: Int, response: Response) Bool
# In this module \`bytes\` is a function.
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
extern fn send_bytes(handle: Int, data: Bytes, owner: Address)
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
extern fn ended_one(handle: Int, who: Address, status: Int)
extern fn answers(handle: Int)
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

# Private, so only this module can open a connection.
struct Line do
  number: Int
end

## An HTTP server on a port. Every request runs in its own actor, so one that is
## slow or crashes does not affect the others. Port 0 picks any free port, and \`Port()\` returns
## it. A request that takes longer than 60 seconds crashes, unless its
## route sets another limit with \`actors.limit_time\`.
##
## It shuts down gracefully: when the program is asked to end, it accepts no more connections, finishes the requests
## that it has begun, and closes WebSockets.
pub actor HttpServer(port: Int, route: fn(Request) Response) do
  state line: Line = listen(port)
  state is_open: Bool = true

  ## Returns the port on which it listens.
  on Port() Int, do: port_of(line.number)

  ## Stops accepting connections. Open ones continue.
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

## Listens at one address of this machine only: \`127.0.0.1\` for a program behind a proxy on the same machine, or for
## pages that nobody else should see, or the address of one network. Everything else is as for \`HttpServer\`.
pub actor HttpServerAt(address: String, port: Int, route: fn(Request) Response) do
  state line: Line = listen_with(bind_at(address, port))
  state is_open: Bool = true

  ## Returns the port on which it listens.
  on Port() Int, do: port_of(line.number)

  ## Stops accepting connections. Open ones continue.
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

## Like \`HttpServer\`, over TLS 1.2 and 1.3. If a file of the certificate is missing or invalid, it crashes with the
## reason. If that happens later, the old certificate stays in use until the new files are valid, and a warning in the
## log says what is wrong with them. The TLS handshake has a timeout of 10 seconds.
pub actor HttpsServer(port: Int, route: fn(Request) Response, certificate: Certificate) do
  state line: Line = listen(port, certificate)
  state is_open: Bool = true

  ## Returns the port on which it listens.
  on Port() Int, do: port_of(line.number)

  ## Stops accepting connections. Open ones continue.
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

actor HttpConnection(line: Line, route: fn(Request) Response, is_new: Bool) do
  state worker: Option[Address] = greet(line.number, self, is_new)

  on Ready() do
    # The actor of a request stays the worker until its response is sent. Only then the next request is read.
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
    # The next request may be buffered already.
    next with (worker: go_on(line.number, route, self))
  end

  on Down(who, reason) do
    if worker == Some(who) do
      write(line.number, status(without_answer(reason)))
      next with (worker: go_on(line.number, route, self))
    end
  end

  # Only the actor of the request calls this, and waits meanwhile.
  on Pull(request: Int) Result[Option[Bytes], String], do: next_piece(line.number, request)

  # Graceful shutdown: requests that have begun get their response, and so do those already on their way.
  on Drain() do
    # The next response tells the client that it was the last one on this connection.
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

## A streaming body while it is produced, see \`http.stream\`, \`http.events\` and \`http.with_pieces\`.
pub protocol Stream do
  ## Sends the next piece. If the receiver reads more slowly, the sender has to wait (backpressure).
  on Send(data: Bytes)

  ## Ends the body, after all messages that were sent before.
  on Close()
end

actor HttpStream(line: Line, route: fn(Request) Response, make: fn(Address[Stream]) Void, how: How) do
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
    # Without the end of the body, the client knows that it is incomplete.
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

  # A keep-alive message, as proxies close idle connections.
  on Look() do
    if how.is_events do
      cast Send(b":\\n\\n") on self
      self |> actors.cast(Look(), 30_000)
    end
  end

  # A browser reconnects, and reaches the next program. Any other body continues to its end.
  on Drain() do
    _ = is_last(line.number)
    if how.is_events do
      cast Close on self
    end
  end
end

# How a stream is sent.
struct How do
  is_events: Bool
  is_packed: Bool
  size: Option[Int]
end

fn how_to(response: Response, is_packed: Bool) How do
  How(is_events: has_events(response), is_packed:, size: response.size)
end

# A body that is compressed while it is streamed has another size, which is unknown.
fn as_sent(response: Response, is_packed: Bool) Response do
  if is_packed do response with (size: None) else response end
end

fn is_too_much(how: How, sent: Int) Bool, do: sent > options.unwrap_or(how.size, sent)
fn is_too_little(how: How, sent: Int) Bool, do: sent < options.unwrap_or(how.size, sent)

fn not_the_size(how: How, sent: Int) String do
  "the body has #{sent} bytes and not #{options.unwrap_or(how.size, 0)}, as was said"
end

# The state for compressing a stream: the previous data as context, and the buffered pieces in reverse order.
# All pieces that have arrived are compressed together, as many small ones would not get any smaller.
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

actor StreamMaker(make: fn(Address[Stream]) Void, out: Address[Stream]) do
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
  # Before anything else, as \`make\` can finish at once.
  monitor maker
  cast Work on maker
  maker
end

fn has_events(response: Response) Bool, do: lists.contains(response.headers, ("content-type", "text/event-stream"))

# An HTTP/2 connection, on which many requests are multiplexed, each with a number. It reads and writes for all
# of them, and stays until the last one is finished, also when the client has disconnected. So every
# caller always gets a reply.
actor Http2Connection(line: Line, route: fn(Request) Response) do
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

  # Sends the next piece of a response. The reply says whether another one can follow.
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

  on Down(who, reason) do
    ended_one(line.number, who, without_answer(reason))
    next with (waiting: settle(line.number, waiting))
  end

  # Requests that have begun get their response, and so do those already on their way.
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

# Callers that wait for the next piece of a request body, and for buffer space for the next one of a response.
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
      worker = spawn Http2Request(route, me, number, stream)
      works_on(number, stream, worker)
      monitor worker
      cast Work(with_upload(request, me)) on worker
      begin_requests(number, route, me)
    end
    None -> await_many(number)
  end
end

# After every event: sends what can be sent, and returns the callers that are still waiting.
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

actor Http2Request(route: fn(Request) Response, to: Address[Http2Connection], handle: Int, number: Int) do
  on Work(request: Request) do
    answers(handle)
    actors.limit_time(60_000)
    response, is_packed = answer_to(request, route)
    cast Answer(number, response, is_packed) on to
    stop
  end
end

actor Http2Stream(to: Address[Http2Connection], number: Int, make: fn(Address[Stream]) Void, how: How) do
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
    # Without the end of the body, the client is told that it is incomplete.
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

## A WebSocket connection, on which both sides can send messages at any time. It ends when the
## other side closes it, or when the actor of the program ends. That actor ends along with
## it, unless it handles \`on Down(who, reason)\`: then it is notified, and has to \`stop\`
## by itself. The reason is "normal" if there was no error.
pub actor WebSocket(line: Line, start: fn(Address[WebSocket]) Address[Receiver]) do
  state owner: Address[Receiver] = take_socket(line.number, start, self)
  state is_waiting: Bool = false

  ## Sends a text message. If the other side reads more slowly, the sender has to wait (backpressure).
  on Send(text: String), do: send_text(line.number, text, owner)

  ## Sends a binary message, like an image. In a browser it arrives as a \`Blob\` or an \`ArrayBuffer\`, as its \`binaryType\` says.
  on SendBytes(data: Bytes), do: send_bytes(line.number, data, owner)

  ## Closes the connection, after all messages that were sent before.
  on Close(), do: close(line.number, 1000, owner)

  ## Returns the address of the other side, like \`127.0.0.1:50312\`.
  on Peer() String, do: peer(line.number)

  # There may be data to read, or the owner has processed the last message.
  on Ready() do
    match hear(line.number, owner) do
      Some(text) -> do
        with_receipt()
        cast Received(text) on owner
      end
      None -> await(line.number)
    end
  end

  # The closing handshake has a timeout.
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

  # A ping, as proxies close idle connections, and only sending detects a dead one.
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
  # The first message may have arrived together with the request.
  me |> actors.cast(Ready())
  me |> actors.cast(Look(), 30_000)
  owner
end

fn listen(port: Int) Line, do: listen_with(bind(port))

fn listen_with(number: Int) Line do
  own(number)
  await(number)
  Line(number:)
end

fn listen(port: Int, certificate: Certificate) Line do
  line = listen(port)
  show(line.number, certificate.chain, certificate.key)
  line
end

# Stops listening.
fn finish(port: Int, route: fn(Request) Response) do
  # Connections that are waiting already are still accepted.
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

# Returns after a number of connections, so the server can process its messages too.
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
    # It comes from an HttpStream, and the next request may be buffered already.
    take_over(number)
    me |> actors.cast(Ready())
  end
  me |> actors.cast(Look(), first_look(number))
  None
end

# Nothing more is read while a request is being processed.
fn go_on(number: Int, route: fn(Request) Response, me: Address[HttpConnection]) Option[Address] do
  match read(number) do
    Some(request) -> do
      worker = spawn HttpRequest(route, me, number)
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

# Returns the response of a route, and whether a streaming body has to be compressed.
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

# The status for a request whose actor ended without an answer. It only ends normally when the client is gone, and
# 499 is what others log for that.
fn without_answer(reason: String) Int
fn without_answer("normal"), do: 499
fn without_answer(_), do: 500

# An actor and not a function, as a crash in a function would end the whole program.
actor HttpRequest(route: fn(Request) Response, to: Address[HttpConnection], handle: Int) do
  on Work(request: Request) do
    answers(handle)
    actors.limit_time(60_000)
    response, is_packed = answer_to(request, route)
    cast Answer(response, is_packed) on to
    stop
  end
end
`,

  ids: `# UUIDs: identifiers with 128 bits that can be made anywhere without asking anybody, as RFC 9562 defines them.
#
# \`\`\`eciton
# #| struct Order do
# #|   id: Uuid
# #|   item: String
# #| end
# order = Order(id: ids.v7(), item: "tea")
# strings.length(order.id.value)      # => 36
# \`\`\`
#
# Use \`ids.v7\` for keys in a database: it begins with the time, so new rows stand next to each other, and an index stays
# fast. Use \`ids.v4\` if nobody may learn from an identifier when it was made. An identifier is no secret: for links and sessions
# take \`crypto.token\`.

import bytes
import random
import regex
import results
import strings
import time
import validations

## A UUID, as its usual text with small letters: \`f47ac10b-58cc-4372-a567-0e02b2c3d479\`. Create one with \`ids.v4\`, \`ids.v7\` or
## \`ids.parse\`. In JSON and in a database it is a string. \`validations.json\` checks its form, and \`json.read\` does not.
pub newtype Uuid = String

impl Rules for Uuid do
  fn of(id), do: [Holds(is_uuid(id.value), "is no UUID")]
end

## Returns a random UUID (version 4).
pub fn v4() Uuid, do: of_version(4, random.bytes(16))

## Returns a UUID that begins with the current time in milliseconds, and is random otherwise (version 7). They sort by the time when they
## were made, but those of the same millisecond have no order.
pub fn v7() Uuid, do: of_version(7, <<time.now(): Bits(48), random.bytes(10): Bytes>>)

fn of_version(version: Int, data: Bytes) Uuid do
  match data do
    <<a: Bits(48), _: Bits(4), b: Bits(12), _: Bits(2), c: Bits(62)>> ->
      written(<<a: Bits(48), version: Bits(4), b: Bits(12), 2: Bits(2), c: Bits(62)>>)
    _ -> panic("a UUID has 16 bytes")
  end
end

fn written(data: Bytes) Uuid do
  hex = bytes.to_hex(data)
  part = (from, to) -> strings.slice(hex, from, to)
  Uuid("#{part(0, 8)}-#{part(8, 12)}-#{part(12, 16)}-#{part(16, 20)}-#{part(20, 32)}")
end

## Parses a UUID of any version, in small or capital letters. Returns \`None\` if \`text\` is something else.
##
## \`\`\`eciton
## ids.parse("F47AC10B-58CC-4372-A567-0E02B2C3D479")  # => Some(Uuid("f47ac10b-58cc-4372-a567-0e02b2c3d479"))
## ids.parse("f47ac10b")                              # => None
## \`\`\`
pub fn parse(text: String) Option[Uuid], do: if is_uuid(text) do Some(Uuid(strings.lower(text))) else None end

fn is_uuid(text: String) Bool, do: regex.matches(text, r"[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")

## Returns the moment that a UUID of version 7 begins with, or \`None\` for all others.
##
## \`\`\`eciton
## ids.parse("017f22e2-79b0-7cc3-98c4-dc0c0c07398f") |> options.then(ids.moment) |> options.map(time.to_iso)  # => Some("2022-02-22T19:22:22.000Z")
## \`\`\`
pub fn moment(id: Uuid) Option[Int] do
  match to_bytes(id) do
    <<at: Bits(48), 7: Bits(4), _: Bits(12) | _>> -> Some(at)
    _ -> None
  end
end

## Returns the 16 bytes of a UUID, for binary formats.
pub fn to_bytes(id: Uuid) Bytes, do: strings.replace(id.value, "-", "") |> bytes.from_hex |> results.unwrap_or(b"")

## Creates a UUID from its 16 bytes, or returns \`None\` if there are more or fewer.
pub fn from_bytes(data: Bytes) Option[Uuid], do: if bytes.length(data) == 16 do Some(written(data)) else None end
`,

  io: `# Standard input and output.

## Writes its arguments on one line, with spaces between them. It takes any number of values, of any types, which only
## this function can. A function of your own takes a list or a tuple.
pub extern fn print[A](values: A)

## Writes a string without a line break, for example for a prompt.
pub extern fn write(text: String)

## Writes a line to standard error, for messages that do not belong to the result of a program. So they are still seen when the output
## goes into a file or another program. For the log of a server there is \`log\`.
pub extern fn print_error(text: String)

## Reads the next line from standard input. Returns \`None\` at the end of the input.
pub extern fn read_line() Option[String]

## Reads standard input until its end: \`eciton run count.etn < words.txt\`.
pub extern fn read_all() String

## Prints a value for debugging, in the syntax of the language with the names of its fields, and returns
## it unchanged. So it can be used in the middle of a pipeline. \`label\` is printed in front.
pub extern fn inspect[A](value: A) A
pub extern fn inspect[A](value: A, label: String) A
`,

  jobs: `# A persistent job queue for background work: jobs are stored in a database until they are done, also if the
# program ends in between.
#
# \`\`\`eciton
# #| struct Email do
# #|   to: String
# #|   text: String
# #| end
# #| db = sqlite.open(":memory:")?
# emails: Queue[Email] = jobs.queue(db, "emails")?
# jobs.add(emails, Email(to: "ada@example.com", text: "Welcome"))?
# \`\`\`
#
# A \`Worker\` runs them, as a child of a supervisor:
#
# \`\`\`eciton
# supervisor App(work: Work) do
#   restart one
#   child jobs.Worker(work, 4)
# end
# \`\`\`
#
# A job that returns an \`Err\` or crashes is retried with exponential backoff: after a second, two, four and so on, at
# most an hour. After 10 attempts it counts as failed, and \`jobs.failed\` returns it. If the whole
# program ends in the middle of a job, the job runs again half a minute later. So a job can
# run twice (at-least-once delivery), and has to be idempotent.
#
# With the pool of the package \`pg\` instead of \`db\`, the same jobs are stored in Postgres, and
# workers on several machines share them.

import cron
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
import topics

## A database that can store jobs: one of \`sqlite\`, a pool of the package \`pg\`, and the transactions of
## both.
pub protocol Statements do
  on Run(sql: String) Result[Int, String]
  on Run[A](sql: String, values: A) Result[Int, String]
  on First[A](sql: String) Result[Option[A], String]
  on First[A, B](sql: String, values: B) Result[Option[A], String]
  on Query[A, B](sql: String, values: B) Result[List[A], String]
end

## A queue of jobs, each of type \`A\`.
pub struct Queue[A] do
  db: Address[Statements]
  name: String
  is_postgres: Bool
end

## A job that failed after all attempts, with the last error.
pub struct Failed[A] do
  id: Int
  job: A
  error: String
end

## The configuration of a \`Worker\`: which jobs it runs, and how. \`jobs.work\` creates it.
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
  schedule: Option[String]
end

# When a job of \`schedule\` runs, as it is stored.
struct Timetable do
  schedule: Schedule
  zone: Zone
end

MOST_TRIES = 10
# The interval in which a worker polls for jobs, and extends its lease on the ones it is running.
LOOK = 250
# The interval after an error of the database.
LOOK_LATER = 2_000
# The duration of a lease: for this long no other worker takes the job.
HOLD = 30_000

IN_SQLITE = """
  create table if not exists _jobs (
    id integer primary key, queue text not null, job text not null, planned integer not null, starts integer not null,
    tries integer not null default 0, error text, has_failed integer not null default 0, name text, every integer, schedule text, unique (queue, name)
  );
  create index if not exists _jobs_next on _jobs (queue, starts) where has_failed = 0
  """

# An advisory lock: of two programs that start at once, one waits until the other has created the table.
IN_POSTGRES = """
  select pg_advisory_xact_lock(7_381_274);
  create table if not exists _jobs (
    id bigint generated always as identity primary key, queue text not null, job text not null, planned bigint not null, starts bigint not null,
    tries bigint not null default 0, error text, has_failed bigint not null default 0, name text, every bigint, schedule text, unique (queue, name)
  );
  alter table _jobs add column if not exists schedule text;
  create index if not exists _jobs_next on _jobs (queue, starts) where has_failed = 0
  """

## Returns the queue with this name in a database. It is created if it does not exist.
pub fn queue[A](db: Address[Statements], name: String) Result[Queue[A], String] do
  is_postgres = is_in_postgres(db)?
  call Run(if is_postgres do IN_POSTGRES else IN_SQLITE end) on db?
  if not is_postgres do
    add_schedule(db)?
  end
  Ok(Queue(db:, name:, is_postgres:))
end

# A table of Eciton 0.4 has no such column, and SQLite cannot add one only if it is missing.
fn add_schedule(db: Address[Statements]) Result[Void, String] do
  found: Option[Int] = call First("select count(*) from pragma_table_info('_jobs') where name = 'schedule'") on db?
  if found == Some(0) do
    match call Run("alter table _jobs add column schedule text") on db do
      Ok(_) -> None
      # Another program was quicker.
      Err(why) -> if not strings.contains(why, "duplicate column") do return Err(why) end
    end
  end
  Ok()
end

# Only one of the two databases knows this function. The other one returns an error, without any effect.
fn is_in_postgres(db: Address[Statements]) Result[Bool, String] do
  version: Result[Option[String], String] = call First("select version()") on db
  match version do
    Ok(_) -> Ok(true)
    Err(why) -> if strings.contains(why, "no such function") do Ok(false) else Err(why) end
  end
end

# The current time as an SQL expression. Where several machines share a database, its clock counts and not theirs.
fn now(is_postgres: Bool) String do
  if is_postgres do "(extract(epoch from statement_timestamp()) * 1000)::bigint" else ":now" end
end

# The parameters of a statement, including the one for \`now\`.
fn given(values: Map[String, Json]) Map[String, Json], do: maps.put(values, "now", Whole(time.now()))

## Returns the queue as part of a transaction: \`jobs.within(emails, tx)\`. A job that is added to
## it only exists if the transaction is committed.
pub fn within[A](queue: Queue[A], tx: Address[Statements]) Queue[A], do: queue with (db: tx)

## Adds a job to run as soon as possible.
pub fn add[A](queue: Queue[A], job: A) Result[Void, String], do: add_in(queue, job, 0)

## Adds a job to run after a delay in milliseconds.
pub fn add_in[A](queue: Queue[A], job: A, milliseconds: Int) Result[Void, String] do
  add_when(queue, job, "#{now(queue.is_postgres)} + :moment", milliseconds)
end

## Adds a job to run at a point in time, as returned by \`time.now()\` and \`time.moment\`.
pub fn add_at[A](queue: Queue[A], job: A, moment: Int) Result[Void, String], do: add_when(queue, job, ":moment", moment)

fn add_when[A](queue: Queue[A], job: A, starts: String, moment: Int) Result[Void, String] do
  call Run("insert into _jobs (queue, job, planned, starts) values (:queue, :job, #{starts}, #{starts})", given({"queue": Text(queue.name), "job": Text(json.write(job)), "moment": Whole(moment)})) on queue.db?
  tell_workers(queue)
  Ok()
end

## Schedules a recurring job, with an interval in milliseconds. \`name\` identifies it, so it exists
## only once however often the program starts, and on however many machines. Runs that were missed in the
## meantime are made up for by a single one.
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
      every = excluded.every, schedule = null, job = excluded.job
    """, given({"queue": Text(queue.name), "name": Text(name), "every": Whole(every), "job": Text(json.write(job))})) on queue.db?
  tell_workers(queue)
  Ok()
end

## Schedules a recurring job at the times of a cron expression, in the local time of a zone. \`name\` identifies it, as for
## \`repeat\`. The times are stored in the database, so the next run is not forgotten when the program ends: one that was
## missed in the meantime runs at the next start, and several are made up for by a single one.
##
## \`\`\`eciton
## #| struct Report do
## #|   kind: String
## #| end
## #| db = sqlite.open(":memory:")?
## reports: Queue[Report] = jobs.queue(db, "reports")?
## jobs.schedule(reports, "weekly", cron.parse("0 8 * * mon")?, time.zone("Asia/Jakarta")?, Report(kind: "sales"))?
## \`\`\`
pub fn schedule[A](queue: Queue[A], name: String, schedule: Schedule, zone: Zone, job: A) Result[Void, String] do
  first = cron.next_after(schedule, time.now(), zone) |> options.ok_or("the schedule of \`#{name}\` is never due")?
  # The same schedule keeps its next run, however often the program starts.
  call Run("""
    insert into _jobs (queue, name, schedule, job, planned, starts) values (:queue, :name, :schedule, :job, :first, :first)
    on conflict (queue, name) do update set
      planned = case when _jobs.schedule = excluded.schedule then _jobs.planned else excluded.planned end,
      starts = case when _jobs.schedule = excluded.schedule then _jobs.starts else excluded.starts end,
      every = null, schedule = excluded.schedule, job = excluded.job
    """, {"queue": Text(queue.name), "name": Text(name), "schedule": Text(json.write(Timetable(schedule:, zone:))), "job": Text(json.write(job)), "first": Whole(first)}) on queue.db?
  tell_workers(queue)
  Ok()
end

## Removes a recurring job that \`repeat\` or \`schedule\` added.
pub fn stop_repeating[A](queue: Queue[A], name: String) Result[Void, String] do
  call Run("delete from _jobs where queue = :queue and name = :name", {"queue": queue.name, "name": name}) on queue.db?
  Ok()
end

## Returns the number of jobs that are waiting or running.
pub fn length[A](queue: Queue[A]) Result[Int, String] do
  found: Option[Int] = call First("select count(*) from _jobs where queue = :queue and has_failed = 0", {"queue": queue.name}) on queue.db?
  Ok(options.unwrap_or(found, 0))
end

## Returns the failed jobs, the latest first, and at most 1,000.
pub fn failed[A](queue: Queue[A]) Result[List[Failed[A]], String] do
  found: List[(Int, String, String)] = call Query("select id, job, error from _jobs where queue = :queue and has_failed = 1 order by id desc limit 1000", {"queue": queue.name}) on queue.db?
  results.all(lists.map(found, row -> do
    job: A = json.read(row[1]) |> results.map_err(why -> "job #{row[0]} does not fit its type: #{why}")?
    Ok(Failed(id: row[0], job:, error: row[2]))
  end))
end

## Retries a failed job, with all its attempts again.
pub fn retry[A](queue: Queue[A], id: Int) Result[Void, String] do
  call Run("update _jobs set has_failed = 0, tries = 0, starts = #{now(queue.is_postgres)} where queue = :queue and id = :id and has_failed = 1", given({"queue": Text(queue.name), "id": Whole(id)})) on queue.db?
  tell_workers(queue)
  Ok()
end

## Deletes a failed job.
pub fn drop[A](queue: Queue[A], id: Int) Result[Void, String] do
  call Run("delete from _jobs where queue = :queue and id = :id and has_failed = 1", given({"queue": Text(queue.name), "id": Whole(id)})) on queue.db?
  Ok()
end

## Creates the configuration of a \`Worker\`: the queue, and the function that runs a job.
pub fn work[A](queue: Queue[A], run: fn(A) Result[Void, String]) Work do
  Work(db: queue.db, name: queue.name, is_postgres: queue.is_postgres, run: text -> do
    job: A = json.read(text) |> results.map_err(why -> "the job does not fit its type: #{why}")?
    run(job)
  end)
end

## Runs the jobs of a queue, at most \`at_once\` concurrently and each in its own actor. Several
## workers, also in other programs, can share a queue, and each job goes to one of them. A job that this program adds
## starts at once, and for those of others a worker polls four times a second. On a graceful shutdown it starts
## no more jobs and finishes the running ones.
pub actor Worker(work: Work, at_once: Int) do
  state running: List[Taken] = []
  state is_closing: Bool = false
  # Of the messages \`Look\` only the one with this number counts, as an earlier one can take the place of the next.
  state turn: Int = 0
  state is_called: Bool = false

  on Start do
    listen(self, work.name)
    cast Look(0) on self
  end

  # Many jobs at once are one reason to look.
  on Added() do
    if is_called do
      return
    end
    pause = if is_paused() do 0 else 5 end
    cast Look(turn + 1) on self after pause
    next with (turn: turn + 1, is_called: true)
  end

  on Look(number: Int) do
    if number != turn do
      return
    end
    hold(work, running)
    more = if is_closing do Some([]) else fill(self, work, at_once - lists.length(running)) end
    all = running + options.unwrap_or(more, [])
    pause = if more == None do LOOK_LATER else until_look(work, all, is_closing or lists.length(all) >= at_once) end
    cast Look(turn + 1) on self after pause
    next with (running: all, turn: turn + 1, is_called: false)
  end

  on Done(taken: Taken, found: Result[Void, String]) do
    report(work, taken, finish(work, taken, found))
    left = lists.filter(running, other -> other != taken)
    more = if is_closing do None else fill(self, work, at_once - lists.length(left)) end
    # The job may have to run again before the time that is known.
    if is_paused() do
      cast Added on self
    end
    next with (running: left + options.unwrap_or(more, []))
  end

  ## Returns the number of running jobs.
  on Running Int, do: lists.length(running)

  on Shutdown Bool, do: delegate finished(self) with (is_closing: true)
end

# The names of the queues that got a job from this program.
ADDED: Topic[String] = topics.topic("_jobs")

fn listen(worker: Address[Worker], queue: String) do
  topics.watch(ADDED, name -> if name == queue do cast Added on worker end)
end

# In a transaction this comes before others can see the job. But a worker that looks then has to wait until the
# transaction is over, as it writes too.
fn tell_workers[A](queue: Queue[A]), do: topics.publish(ADDED, queue.name)

# Whether a test has paused the clock.
extern fn is_paused() Bool

# How long a worker has nothing to do. With a paused clock, looking four times a second would be very often in a week that
# is over at once. So then it sleeps until the next job, but at most an hour, as another program may have added one.
fn until_look(work: Work, running: List[Taken], is_full: Bool) Int do
  if work.is_postgres or not is_paused() do
    return LOOK
  end
  most = if lists.is_empty(running) do 3_600_000 else HOLD / 4 end
  if is_full do
    return most
  end
  found: Result[Option[Int], String] = call First("select starts from _jobs where queue = :queue and has_failed = 0 order by starts limit 1", {"queue": work.name}) on work.db within time.infinity
  match found do
    Ok(Some(starts)) -> do
      wait = starts - time.now()
      if wait > 0 do math.min(wait, most) else LOOK end
    end
    Ok(None) -> most
    Err(_) -> LOOK_LATER
  end
end

fn finished(worker: Address[Worker]) Bool do
  if call Running on worker within time.infinity == 0 do
    return true
  end
  time.sleep(20)
  finished(worker)
end

# Extends the leases of the running jobs. If another worker took a job in the meantime, its number
# of attempts differs.
fn hold(work: Work, running: List[Taken]) do
  now = now(work.is_postgres)
  for taken in running do
    sql = "update _jobs set starts = #{now} + #{HOLD} where id = :id and tries = :tries and starts < #{now} + #{HOLD / 2}"
    held = call Run(sql, given(named(taken))) on work.db within time.infinity
    report_problem(work, held)
  end
end

fn named(taken: Taken) Map[String, Json], do: {"id": Whole(taken.id), "tries": Whole(taken.tries)}

# Returns \`None\` if the database returned an error.
fn fill(worker: Address[Worker], work: Work, count: Int) Option[List[Taken]] do
  if count < 1 do
    return Some([])
  end
  now = now(work.is_postgres)
  waiting = "select id from _jobs where queue = :queue and has_failed = 0 and starts <= #{now} order by starts, id limit :count"
  changed = "update _jobs set starts = #{now} + #{HOLD}, tries = tries + 1"
  gives = "returning _jobs.id, job, tries, planned, every, schedule"
  # Workers that poll at the same time get different jobs, without blocking each other.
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

# Runs in a task, so a crash becomes an \`Err\`.
fn attempt(worker: Address[Worker], work: Work, taken: Taken) do
  link worker
  # Only a job during which the program itself ended every time reaches this number of attempts.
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
  is_recurring = taken.every != None or taken.schedule != None
  match (found, is_recurring) do
    # A finished job is deleted, also if another worker has taken it by now.
    (Ok(), false) -> call Run("delete from _jobs where id = :id and tries >= :tries", named(taken)) on work.db within time.infinity
    (Ok(), true) -> plan(work, taken, None)
    (Err(reason), true) when taken.tries >= MOST_TRIES -> plan(work, taken, Some(reason))
    (Err(reason), false) when taken.tries >= MOST_TRIES -> do
      log.error("job failed", {"queue": work.name, "job": strings.from(taken.id), "reason": reason})
      change(work, taken, "has_failed = 1", 0, Some(reason))
    end
    (Err(reason), _) -> do
      log.warn("job has to be tried again", {"queue": work.name, "job": strings.from(taken.id), "reason": reason})
      change(work, taken, "starts = #{now(work.is_postgres)} + :wait", pause(taken.tries), Some(reason))
    end
  end
end

fn plan(work: Work, taken: Taken, error: Option[String]) Result[Int, String] do
  match (taken.schedule, taken.every) do
    (Some(text), _) -> do
      times: Timetable = json.read(text)?
      match cron.next_after(times.schedule, time.now(), times.zone) do
        Some(next_run) -> change(work, taken, "planned = :wait, starts = :wait, tries = 0", next_run, error)
        None -> change(work, taken, "has_failed = 1", 0, Some("its schedule is never due again"))
      end
    end
    # The next run is computed from the first one, so a job for every day always runs at the same time of day.
    (_, Some(every)) -> do
      at = "planned + ((#{now(work.is_postgres)} - planned) / :wait + 1) * :wait"
      change(work, taken, "planned = #{at}, starts = #{at}, tries = 0", every, error)
    end
    _ -> Ok(0)
  end
end

# Only has an effect while this worker holds the lease.
fn change(work: Work, taken: Taken, sets: String, wait: Int, error: Option[String]) Result[Int, String] do
  error = match error do
    # Postgres does not support this character in strings.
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

  json: `# Encoding and decoding of JSON. Parsing returns a \`Json\`, and any value can be serialized. \`Bytes\` are encoded
# as Base64 strings.

## A JSON or YAML value.
pub type Json =
  | Null
  | Flag(value: Bool)
  | Whole(value: Int)
  | Number(value: Float)
  | Text(value: String)
  | Array(items: List[Json])
  | Object(fields: Map[String, Json])

## Sets the name of a field or a variant in JSON, if it differs.
pub annotation Name(value: String)

## Decodes JSON directly into a type, which has to be known from the context:
## \`user: Result[User, String] = json.read(text)\`. Unknown fields are
## ignored. A missing field gets its default value, or None if it is an Option. For a field that is an
## \`Option[Option[A]]\`, \`null\` is \`Some(None)\`, so it differs from a missing one. The error says where the
## JSON does not match the type.
pub extern fn read[A](text: String) Result[A, String]

## Parses JSON into a \`Json\`. The error says where the syntax is invalid.
pub extern fn parse(text: String) Result[Json, String]

## Converts any value to \`Json\`: a struct becomes an Object, a list an Array, and None is Null.
## A field that is an \`Option[Option[A]]\` is left out if it is None.
pub extern fn from[A](value: A) Json

## Serializes any value as JSON, on one line. None is \`null\`, except for a field that is an \`Option[Option[A]]\`: there it
## is left out, and \`Some(None)\` is \`null\`.
pub extern fn write[A](value: A) String

## Serializes any value as JSON, indented on several lines for people to read.
pub extern fn pretty[A](value: A) String

## Returns the value of the field \`key\` of an Object, or \`None\`.
pub fn get(value: Json, key: String) Option[Json]
pub fn get(Object(fields:), key), do: maps.get(fields, key)
pub fn get(_, _), do: None

## Returns the item at the index \`position\` of an Array, or \`None\`.
pub fn at(value: Json, position: Int) Option[Json]
pub fn at(Array(items:), position), do: lists.get(items, position)
pub fn at(_, _), do: None

## Returns \`true\` if \`value\` is Null.
pub fn is_null(value: Json) Bool
pub fn is_null(Null), do: true
pub fn is_null(_), do: false

## Returns the string, or \`None\` if \`value\` is something else.
pub fn as_string(value: Json) Option[String]
pub fn as_string(Text(value:)), do: Some(value)
pub fn as_string(_), do: None

## Returns the integer, or \`None\` if \`value\` is something else.
pub fn as_int(value: Json) Option[Int]
pub fn as_int(Whole(value:)), do: Some(value)
pub fn as_int(_), do: None

## Returns the number as a \`Float\`, or \`None\` if \`value\` is something else. Integers are converted.
pub fn as_float(value: Json) Option[Float]
pub fn as_float(Number(value:)), do: Some(value)
pub fn as_float(Whole(value:)), do: Some(math.to_float(value))
pub fn as_float(_), do: None

## Returns the boolean, or \`None\` if \`value\` is something else.
pub fn as_bool(value: Json) Option[Bool]
pub fn as_bool(Flag(value:)), do: Some(value)
pub fn as_bool(_), do: None

## Returns the items of an Array, or \`None\` if \`value\` is something else.
pub fn as_list(value: Json) Option[List[Json]]
pub fn as_list(Array(items:)), do: Some(items)
pub fn as_list(_), do: None

## Returns the fields of an Object, or \`None\` if \`value\` is something else.
pub fn as_map(value: Json) Option[Map[String, Json]]
pub fn as_map(Object(fields:)), do: Some(fields)
pub fn as_map(_), do: None
`,

  jwt: `# JSON Web Tokens: signed claims, as identity providers and many APIs use them. Everybody can read the claims of a token,
# and nobody can change them without the key.
#
# \`\`\`eciton
# struct Claims do
#   sub: String
#   exp: Int
# end
# #| fn main() do
# #|   key = strings.bytes("a secret with 32 bytes or more....")
# #|   now = time.now() / 1000
# token = jwt.sign(Claims(sub: "ada", exp: now + 3600), Hs256(key))
# claims: Result[Claims, String] = jwt.verify(results.unwrap(token), [Hs256(key)])
# #|   io.print(results.is_ok(claims))
# #| end
# \`\`\`
#
# For the log-in of a web page, use the module \`sessions\`: a session can be ended at once, and a token is valid until it
# expires.

import bytes
import crypto
import json
import lists
import maps
import options
import results
import strings
import time

## How a token is signed, and the key for that. \`Hs256\` has one secret for both sides, of at least 32 bytes. The others
## have a key pair in the PEM format: \`sign\` takes the private key and \`verify\` the public one.
pub type SigningKey =
  | Hs256(secret: Bytes)
  ## RSA with SHA-256, the most common one.
  | Rs256(pem: String)
  ## ECDSA with the curve P-256, as Apple uses it.
  | Es256(pem: String)

## The clocks of two servers can differ by so many seconds.
LEEWAY = 60

struct Header do
  alg: String
  typ: Option[String] = None
  kid: Option[String] = None
  crit: Option[List[String]] = None
end

struct Times do
  exp: Option[Float] = None
  nbf: Option[Float] = None
end

fn name(key: SigningKey) String
fn name(Hs256(_)), do: "HS256"
fn name(Rs256(_)), do: "RS256"
fn name(Es256(_)), do: "ES256"

## Signs the claims, which can be any value that \`json.write\` takes. \`exp\` is when the token expires, in seconds since
## 1970: without it, the token is valid forever.
pub fn sign[A](claims: A, key: SigningKey) Result[String, String], do: signed(json.write(claims), key, "")

## The same with the name of the key in the header, \`kid\`, by which the other side finds the key.
pub fn sign[A](claims: A, key: SigningKey, id: String) Result[String, String], do: signed(json.write(claims), key, id)

fn signed(claims: String, key: SigningKey, id: String) Result[String, String] do
  named = if id == "" do "" else ",\\"kid\\":#{json.write(id)}" end
  text = "#{to_text(strings.bytes("{\\"alg\\":\\"#{name(key)}\\",\\"typ\\":\\"JWT\\"#{named}}"))}.#{to_text(strings.bytes(claims))}"
  data = strings.bytes(text)
  signature = match key do
    Hs256(secret) when bytes.length(secret) < 32 -> Err("a secret for HS256 has at least 32 bytes, and this one has #{bytes.length(secret)}")
    Hs256(secret) -> Ok(crypto.hmac(secret, data))
    Rs256(pem) -> crypto.sign_rsa(pem, data)
    Es256(pem) -> crypto.sign_ecdsa(pem, data)
  end
  Ok("#{text}.#{to_text(signature?)}")
end

fn to_text(data: Bytes) String, do: bytes.to_base64_url(data)

## Checks the signature and the time of a token, and decodes its claims. It has to be signed with one of the keys, in the
## way that belongs to the key: what the token says about that alone is never trusted. \`exp\` and \`nbf\` are checked, with a
## minute of tolerance. What \`iss\` and \`aud\` have to be only the program knows, so compare them afterwards.
pub fn verify[A](token: String, keys: List[SigningKey]) Result[A, String] do
  claims = checked(token, keys)?
  json.read(claims)
end

fn checked(token: String, keys: List[SigningKey]) Result[String, String] do
  match strings.split(token, ".") do
    [head, body, code] -> do
      header: Header = json.read(part(head)?) |> results.map_err(_ -> "the header of this token is invalid")?
      # It names what has to be understood, and nothing is.
      if header.crit != None do
        return Err("this token needs an extension that is not supported")
      end
      signature = bytes.from_base64_url(code) |> results.map_err(_ -> "the signature of this token is invalid")?
      data = strings.bytes("#{head}.#{body}")
      if not lists.any(keys, key -> name(key) == header.alg and fits(key, data, signature)) do
        return Err("this token is not signed with a key that is known here")
      end
      claims = part(body)?
      times: Times = json.read(claims) |> results.map_err(why -> "the claims of this token are invalid: #{why}")?
      now = time.now() / 1000
      if options.is_some(times.exp) and options.unwrap(times.exp) + LEEWAY <= now do
        return Err("this token has expired")
      end
      if options.is_some(times.nbf) and options.unwrap(times.nbf) - LEEWAY > now do
        return Err("this token is not valid yet")
      end
      Ok(claims)
    end
    _ -> Err("this is no token")
  end
end

fn fits(key: SigningKey, data: Bytes, signature: Bytes) Bool do
  match key do
    Hs256(secret) -> bytes.length(secret) >= 32 and crypto.is_hmac(secret, data, signature)
    Rs256(pem) -> crypto.is_signed_rsa(pem, data, signature)
    Es256(pem) -> crypto.is_signed_ecdsa(pem, data, signature)
  end
end

fn part(text: String) Result[String, String], do: bytes.from_base64_url(text) |> results.then(strings.from_bytes) |> results.map_err(_ -> "a part of this token is no text")

## Returns the name of the key in the header of a token, \`kid\`, to find the key for \`verify\`. Nothing is checked yet.
pub fn key_id(token: String) Option[String] do
  head, _ = strings.split_once(token, ".")?
  header: Result[Header, String] = json.read(results.ok(part(head))?)
  results.ok(header)?.kid
end

struct Found do
  kty: String
  kid: Option[String] = None
  crv: Option[String] = None
  alg: Option[String] = None
  n: Option[String] = None
  e: Option[String] = None
  x: Option[String] = None
  y: Option[String] = None
end

struct All do
  keys: List[Map[String, Json]]
end

## Reads the public keys of a provider, by their name: a *JSON Web SigningKey Set*, as found under an address like
## \`https://www.googleapis.com/oauth2/v3/certs\`. Keys of other kinds are left out. Providers change them, so if a name is
## missing, fetch the keys again.
pub fn read_keys(text: String) Result[Map[String, SigningKey], String] do
  all: All = json.read(text)?
  Ok(maps.from(lists.filter_map(all.keys, key_of)))
end

fn key_of(fields: Map[String, Json]) Option[(String, SigningKey)] do
  found: Result[Found, String] = json.read(json.write(fields))
  match results.ok(found)? do
    Found(kty: "RSA", kid:, n: Some(n), e: Some(e), alg:, ..) when alg == None or alg == Some("RS256") -> do
      pem = crypto.rsa_public_key(number(n)?, number(e)?)
      Some((options.unwrap_or(kid, ""), Rs256(results.ok(pem)?)))
    end
    Found(kty: "EC", crv: Some("P-256"), kid:, x: Some(x), y: Some(y), ..) -> do
      pem = crypto.ecdsa_public_key(number(x)?, number(y)?)
      Some((options.unwrap_or(kid, ""), Es256(results.ok(pem)?)))
    end
    _ -> None
  end
end

fn number(text: String) Option[Bytes], do: results.ok(bytes.from_base64_url(text))
`,

  kv: `# A persistent key-value store, for data that needs no tables of its own: settings,
# sessions, carts, counters. It is stored in a database of \`sqlite\`, next to the other tables.
#
# \`\`\`eciton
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
# A key is a string, an integer, a Bool, Bytes, or a tuple of them. Keys are ordered element by
# element, as with \`<\`. A value is anything that can be serialized as JSON. If its type gets another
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

## A store with keys of type \`K\` and values of type \`V\`.
pub struct Store[K, V] do
  db: Address[Database]
  name: String
end

## A change that \`watch\` reports: the current value of a key, or \`None\` if it was removed or has expired.
pub struct Change[K, V] do
  key: K
  value: Option[V]
end

extern fn opener() Address
extern fn write_key[K](key: K) Bytes
extern fn read_key[K](key: Bytes) Result[K, String]

NOW = "(expires is null or expires > ?)"

## Returns the store with this name in a database. Programs that use the same name share the values.
pub fn store[K, V](db: Address[Database], name: String) Result[Store[K, V], String] do
  call Run("""
    create table if not exists _kv (store text, key blob, value text not null, expires integer, primary key (store, key)) without rowid;
    create index if not exists _kv_expires on _kv (expires) where expires is not null
    """) on db?
  Ok(Store(db:, name:))
end

## Returns the store as part of a transaction: \`kv.within(carts, tx)\`. Changes through it are only
## kept if the transaction is committed.
pub fn within[K, V](store: Store[K, V], tx: Address[Database]) Store[K, V], do: Store(db: tx, name: store.name)

## Returns the value for \`key\`, or \`None\` if the key does not exist.
pub fn get[K, V](store: Store[K, V], key: K) Result[Option[V], String] do
  found: Option[String] = call First("select value from _kv where store = ? and key = ? and #{NOW}", (store.name, write_key(key), time.now())) on store.db?
  match found do
    Some(text) -> Ok(Some(value_of(store, text)?))
    None -> Ok(None)
  end
end

## Returns \`true\` if \`key\` exists.
pub fn has_key[K, V](store: Store[K, V], key: K) Result[Bool, String] do
  found: Option[Int] = call First("select 1 from _kv where store = ? and key = ? and #{NOW}", (store.name, write_key(key), time.now())) on store.db?
  Ok(options.is_some(found))
end

## Stores a value under \`key\`, and replaces an existing one. It does not expire.
pub fn put[K, V](store: Store[K, V], key: K, value: V) Result[Void, String] do
  write(store, key, value, None)
end

## Stores a value that expires after some milliseconds, like a session.
pub fn put_for[K, V](store: Store[K, V], key: K, value: V, milliseconds: Int) Result[Void, String] do
  # Expired values are deleted here, when new ones of this kind are added.
  call Run("delete from _kv where expires <= ?", time.now()) on store.db?
  write(store, key, value, Some(time.now() + milliseconds))
end

## Removes \`key\` and its value, if it exists.
pub fn remove[K, V](store: Store[K, V], key: K) Result[Void, String] do
  call Run("delete from _kv where store = ? and key = ?", (store.name, write_key(key))) on store.db?
  Ok()
end

## Updates the value for \`key\` atomically, and returns the new one. No other actor can change it
## between reading and writing: \`kv.update(visits, page, n -> options.unwrap_or(n, 0) + 1)\`. The
## expiry of the value does not change.
pub fn update[K, V](store: Store[K, V], key: K, change: fn(Option[V]) V) Result[V, String] do
  changed(store, key, change, (here, new) -> put(here, key, new))
end

## The same, and a value that did not exist yet expires after some milliseconds. So this counts
## events in a time window: \`kv.update_for(tries, name, 60_000, n -> options.unwrap_or(n, 0) + 1)\`.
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

## Returns all keys with their values, sorted by key.
pub fn list[K, V](store: Store[K, V]) Result[List[(K, V)], String] do
  rows(store, b"", b"\\xff", -1)
end

## Returns the entries whose keys start with a prefix: \`kv.list(carts, "ada")\` for keys like \`("ada", 1)\`.
pub fn list[K, V, P](store: Store[K, V], prefix: P) Result[List[(K, V)], String] do
  start = write_key(prefix)
  rows(store, start, start + b"\\xff", -1)
end

## Returns the next page: at most \`limit\` entries after the key \`after\`, or the first ones with \`None\`. For
## stores that are too large for one list.
pub fn page[K, V](store: Store[K, V], after: Option[K], limit: Int) Result[List[(K, V)], String] do
  match after do
    # No key sorts between a key and the same one followed by a 0 byte.
    Some(key) -> rows(store, write_key(key) + b"\\0", b"\\xff", limit)
    None -> rows(store, b"", b"\\xff", limit)
  end
end

# ---- watching

# The watches, and the changed keys for each. They are in temporary tables of the open database and not in its file,
# so other programs do not see them. If a transaction is rolled back, so are its changes here.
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

# The batch size for reading changes, and the longest wait for one before it checks again.
AT_ONCE = 100
PATIENCE = 60_000

## Calls \`tell\` for every change in a store, until the calling actor ends, or the returned address gets a
## \`Close\`. \`tell\` usually sends a message, of a type that the receiver chooses:
##
## \`\`\`eciton
## #| import io
## #| import kv
## #| struct Cart do
## #|   items: List[String]
## #| end
## actor Page(carts: Store[String, Cart]) do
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
## - It reports changes that this program makes through the same open database, also with its own SQL. Changes
##   by other programs to the file are not reported.
## - Changes in a transaction are reported when it is committed, and never if it is rolled back.
## - Each key is reported with its current value. If a key changes several times before a slow watcher reads it, it is
##   reported only once, with the last value, so nothing piles up. The order is that of the last changes.
## - When a value expires, it is reported as \`None\` at that time.
pub fn watch[K, V](store: Store[K, V], tell: fn(Change[K, V])) Result[Address[Watch], String] do
  begin_watch(store, b"", tell)
end

## The same for one key, or for all keys with this prefix:
## \`kv.watch(carts, "ada", tell)\` for keys like \`("ada", 1)\`.
pub fn watch[K, V, P](store: Store[K, V], prefix: P, tell: fn(Change[K, V])) Result[Address[Watch], String] do
  begin_watch(store, write_key(prefix), tell)
end

## A subscription, as returned by \`watch\`.
pub actor Watch(db: Address[Database], owner: Address, run: fn()) do
  on Start do
    monitor owner
    monitor db
    # The task ends along with this actor.
    _ = tasks.async(() -> work(self, db, run))
  end

  ## Cancels the subscription.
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
  # From here on the database tracks changes. In a transaction this is an error.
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

# However a watch ends, its changes are no longer collected.
actor Cleaner(watch: Address[Watch], db: Address[Database], id: Int) do
  on Start, do: monitor watch

  on Down(_, _) do
    db |> cast Run("delete from _kv_watches where id = ?", id) |> cast Run("delete from _kv_news where watch = ?", id)
    stop
  end
end

# Reports the new changes, and then waits for more. \`ends\` is when the next value may expire.
fn follow[K, V](store: Store[K, V], watched: Watched, tell: fn(Change[K, V]), ends: Option[Int]) do
  if options.unwrap_or(ends, time.now() + 1) <= time.now() do
    # Deleting an expired value is a change too, so there is one code path for all changes.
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
    (Err(why), _) or (_, Err(why)) -> log.error("cannot tell a change", {"store": store.name, "reason": why})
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
      # A pause before the next attempt, as the problem may last.
      time.sleep(1000)
      None
    end
  end
end

## Returns the number of values.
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

  lists: `# Lists: ordered, immutable collections. Every function that changes a list returns a new one.

# Functions that take a function are written in Eciton, so they are preempted and can crash like any
# other code. A list is mutated in place as long as it is uniquely referenced.

## Returns the number of items in \`list\`, in constant time.
##
## \`\`\`eciton
## lists.length(["a", "b"])  # => 2
## \`\`\`
pub extern fn length[A](list: List[A]) Int

## Returns \`true\` if \`list\` has no items.
pub extern fn is_empty[A](list: List[A]) Bool

## Returns the item at the index \`position\`, or \`None\` if it is out of bounds. Takes constant time.
##
## \`\`\`eciton
## lists.get(["a", "b"], 1)  # => Some("b")
## \`\`\`
pub extern fn get[A](list: List[A], position: Int) Option[A]

## Returns the first item, or \`None\` if \`list\` is empty.
##
## \`\`\`eciton
## lists.first([3, 1, 2])  # => Some(3)
## \`\`\`
pub fn first[A](list: List[A]) Option[A], do: get(list, 0)

## Returns the last item, or \`None\` if \`list\` is empty.
pub fn last[A](list: List[A]) Option[A], do: get(list, length(list) - 1)

## Returns \`true\` if \`item\` is in \`list\`. Takes linear time.
##
## \`\`\`eciton
## lists.contains([1, 2], 2)  # => true
## \`\`\`
pub extern fn contains[A](list: List[A], item: A) Bool

## Returns \`list\` with \`item\` added at the end.
##
## \`\`\`eciton
## [1, 2] |> lists.append(3)  # => [1, 2, 3]
## \`\`\`
pub extern fn append[A](list: List[A], item: A) List[A]

## Returns \`list\` with the item at the index \`position\` replaced. An index out of bounds is a crash, as with \`list[9]\`. It
## takes constant time if \`list\` is uniquely referenced, and else copies it.
##
## \`\`\`eciton
## ["a", "b"] |> lists.put(1, "z")  # => ["a", "z"]
## \`\`\`
pub extern fn put[A](list: List[A], position: Int, item: A) List[A]

## Returns \`list\` with \`item\` inserted before the index \`position\`. Indices out of bounds are clamped.
##
## \`\`\`eciton
## ["a", "c"] |> lists.insert(1, "b")  # => ["a", "b", "c"]
## \`\`\`
pub fn insert[A](list: List[A], position: Int, item: A) List[A] do
  slice(list, 0, position) + [item] + slice(list, math.max(position, 0), length(list))
end

## Returns \`list\` without the item at the index \`position\`. If it is out of bounds, nothing is removed.
##
## \`\`\`eciton
## ["a", "b", "c"] |> lists.remove(1)  # => ["a", "c"]
## \`\`\`
pub fn remove[A](list: List[A], position: Int) List[A] do
  if position < 0 do list else slice(list, 0, position) + slice(list, position + 1, length(list)) end
end

## Returns a list with \`item\` as often as \`times\` says.
##
## \`\`\`eciton
## lists.repeat(0, 3)  # => [0, 0, 0]
## \`\`\`
pub fn repeat[A](item: A, times: Int) List[A], do: map(1..times, _ -> item)

## Returns the items of \`list\` in reverse order.
##
## \`\`\`eciton
## lists.reverse([1, 2, 3])  # => [3, 2, 1]
## \`\`\`
pub extern fn reverse[A](list: List[A]) List[A]

## Joins the items into one string, with \`separator\` between them.
##
## \`\`\`eciton
## ["a", "b"] |> lists.join(", ")  # => "a, b"
## \`\`\`
pub extern fn join[A](list: List[A], separator: String) String

## Returns the sum of all items.
##
## \`\`\`eciton
## lists.sum([1, 2, 3])  # => 6
## \`\`\`
pub extern fn sum[A: Num](list: List[A]) A

## Sorts \`list\` in ascending order. The sort is stable: equal items keep their order. A \`Float\` that is not a
## number, like the root of -1, comes last.
##
## \`\`\`eciton
## lists.sort([3, 1, 2])  # => [1, 2, 3]
## \`\`\`
pub extern fn sort[A: Ord](list: List[A]) List[A]

## Sorts \`list\` in ascending order by the key that \`f\` returns for each item. The sort is stable.
##
## \`\`\`eciton
## ["ccc", "a", "bb"] |> lists.sort_by(strings.length)  # => ["a", "bb", "ccc"]
## \`\`\`
pub fn sort_by[A, B: Ord](list: List[A], f: fn(A) B) List[A], do: sort_with(list, map(list, f))

extern fn sort_with[A, B](list: List[A], keys: List[B]) List[A]

## Searches a sorted list in logarithmic time. Returns \`Ok\` with the index of \`item\`, or \`Err\` with the index where it
## would have to be inserted. Of equal items it finds the first.
##
## \`\`\`eciton
## lists.binary_search([1, 3, 5], 3)  # => Ok(1)
## lists.binary_search([1, 3, 5], 4)  # => Err(2)
## \`\`\`
pub fn binary_search[A: Ord](list: List[A], item: A) Result[Int, Int], do: binary_search_by(list, item, x -> x)

## The same for a list that is sorted by the key that \`f\` returns for each item.
##
## \`\`\`eciton
## [("jam", 3), ("tea", 5)] |> lists.binary_search_by("tea", (name, _) -> name)  # => Ok(1)
## \`\`\`
pub fn binary_search_by[A, B: Ord](list: List[A], key: B, f: fn(A) B) Result[Int, Int] do
  at = first_from(list, key, f, 0, length(list))
  if at < length(list) and f(list[at]) == key do Ok(at) else Err(at) end
end

# The first index whose key is not smaller.
fn first_from[A, B: Ord](list: List[A], key: B, f: fn(A) B, low: Int, high: Int) Int do
  if low >= high do
    return low
  end
  middle = (low + high) / 2
  if f(list[middle]) < key do
    first_from(list, key, f, middle + 1, high)
  else
    first_from(list, key, f, low, middle)
  end
end

## Inserts \`item\` into a sorted list, so that it stays sorted. To add many items, append them all and sort once.
##
## \`\`\`eciton
## [1, 3, 5] |> lists.insert_sorted(4)  # => [1, 3, 4, 5]
## \`\`\`
pub fn insert_sorted[A: Ord](list: List[A], item: A) List[A] do
  match binary_search(list, item) do
    Ok(at) or Err(at) -> insert(list, at, item)
  end
end

## Applies a function to every item.
##
## \`\`\`eciton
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

## Returns the items for which \`f\` returns \`true\`.
##
## \`\`\`eciton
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

## Applies \`f\` to every item, and keeps the values that it returns in \`Some\`.
##
## \`\`\`eciton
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

## Applies \`f\`, which returns a list, to every item, and concatenates the results.
##
## \`\`\`eciton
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

## Concatenates a list of lists into one list.
##
## \`\`\`eciton
## lists.flatten([[1, 2], [], [3]])  # => [1, 2, 3]
## \`\`\`
pub fn flatten[A](parts: List[List[A]]) List[A], do: flat_map(parts, part -> part)

## Splits \`list\` into the items for which \`f\` returns \`true\`, and all others.
##
## \`\`\`eciton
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

## Groups the items by the key that \`f\` returns for each. Both the groups and the items in them
## keep the order of \`list\`.
##
## \`\`\`eciton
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

## Removes duplicates. The first occurrence of each item stays, in the order of \`list\`.
##
## \`\`\`eciton
## lists.unique([2, 1, 2, 3, 1])  # => [2, 1, 3]
## \`\`\`
pub fn unique[A](list: List[A]) List[A], do: maps.keys(maps.from(map(list, item -> (item, true))))

## Removes items with the same key, which \`f\` returns for each. The first one of each key stays.
##
## \`\`\`eciton
## ["tea", "jam", "milk"] |> lists.unique_by(strings.length)  # => ["tea", "milk"]
## \`\`\`
pub fn unique_by[A, B](list: List[A], f: fn(A) B) List[A], do: unique_from(list, f, 0, {}, [])

fn unique_from[A, B](list: List[A], f: fn(A) B, i: Int, seen: Map[B, Bool], done: List[A]) List[A] do
  if i == length(list) do
    return done
  end
  item = list[i]
  key = f(item)
  if maps.has_key(seen, key) do
    unique_from(list, f, i + 1, seen, done)
  else
    unique_from(list, f, i + 1, maps.put(seen, key, true), append(done, item))
  end
end

## Counts how often each item occurs, in the order of their first occurrence.
##
## \`\`\`eciton
## lists.frequencies(["tea", "jam", "tea"])  # => {"tea": 2, "jam": 1}
## \`\`\`
pub fn frequencies[A](list: List[A]) Map[A, Int], do: reduce(list, {}, (all, item) -> maps.update(all, item, 1, n -> n + 1))

## Creates a map from the key that \`f\` returns for each item to the item. If several have the same key, the last one wins.
## \`lists.group_by\` keeps them all.
##
## \`\`\`eciton
## ["tea", "milk"] |> lists.index_by(strings.length)  # => {3: "tea", 4: "milk"}
## \`\`\`
pub fn index_by[A, B](list: List[A], f: fn(A) B) Map[B, A], do: maps.from(map(list, item -> (f(item), item)))

## Returns the first item for which \`f\` returns \`true\`, or \`None\` if there is none.
##
## \`\`\`eciton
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

## Returns the index of the first item for which \`f\` returns \`true\`, or \`None\` if there is none.
##
## \`\`\`eciton
## ["tea", "jam"] |> lists.find_index(name -> name == "jam")  # => Some(1)
## \`\`\`
pub fn find_index[A](list: List[A], f: fn(A) Bool) Option[Int], do: index_from(list, f, 0)

fn index_from[A](list: List[A], f: fn(A) Bool, i: Int) Option[Int] do
  if i == length(list) do
    None
  elsif f(list[i]) do
    Some(i)
  else
    index_from(list, f, i + 1)
  end
end

## Returns \`true\` if \`f\` returns \`true\` for at least one item. It stops at the first one.
##
## \`\`\`eciton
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

## Returns \`true\` if \`f\` returns \`true\` for every item, and also if \`list\` is empty.
##
## \`\`\`eciton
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

## Returns the number of items for which \`f\` returns \`true\`.
##
## \`\`\`eciton
## [1, 2, 3] |> lists.count(n -> n > 1)  # => 2
## \`\`\`
pub fn count[A](list: List[A], f: fn(A) Bool) Int, do: reduce(list, 0, (sum, item) -> if f(item) do sum + 1 else sum end)

## Returns the largest item, or \`None\` if \`list\` is empty. Of equal items it is the first.
##
## \`\`\`eciton
## lists.max([3, 9, 4])  # => Some(9)
## \`\`\`
pub fn max[A: Ord](list: List[A]) Option[A], do: max_by(list, item -> item)

## Returns the smallest item, or \`None\` if \`list\` is empty. Of equal items it is the first.
##
## \`\`\`eciton
## lists.min([3, 9, 4])  # => Some(3)
## \`\`\`
pub fn min[A: Ord](list: List[A]) Option[A], do: min_by(list, item -> item)

## Returns the item with the largest key returned by \`f\`, or \`None\` if \`list\` is empty. Of equal keys the first wins.
##
## \`\`\`eciton
## ["jam", "sugar", "tea"] |> lists.max_by(strings.length)  # => Some("sugar")
## \`\`\`
pub fn max_by[A, B: Ord](list: List[A], f: fn(A) B) Option[A], do: best(list, f, (a, b) -> a > b)

## Returns the item with the smallest key returned by \`f\`, or \`None\` if \`list\` is empty. Of equal keys the first wins.
##
## \`\`\`eciton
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

## Returns the slice from the index \`from\` up to \`to\`, exclusive. Indices out of bounds are
## clamped. The slice shares the items with \`list\`, so nothing is copied.
##
## \`\`\`eciton
## lists.slice(["a", "b", "c", "d"], 1, 3)  # => ["b", "c"]
## \`\`\`
pub extern fn slice[A](list: List[A], from: Int, to: Int) List[A]

## Returns the first \`count\` items, or all if there are fewer.
##
## \`\`\`eciton
## lists.take([1, 2, 3], 2)  # => [1, 2]
## \`\`\`
pub fn take[A](list: List[A], count: Int) List[A], do: slice(list, 0, count)

## Returns \`list\` without its first \`count\` items.
##
## \`\`\`eciton
## lists.drop([1, 2, 3], 2)  # => [3]
## \`\`\`
pub fn drop[A](list: List[A], count: Int) List[A], do: slice(list, count, length(list))

## Returns the items before the first one for which \`f\` returns \`false\`.
##
## \`\`\`eciton
## [1, 2, 9, 1] |> lists.take_while(n -> n < 5)  # => [1, 2]
## \`\`\`
pub fn take_while[A](list: List[A], f: fn(A) Bool) List[A], do: take(list, count_while(list, f))

## Returns the items from the first one on for which \`f\` returns \`false\`.
##
## \`\`\`eciton
## [1, 2, 9, 1] |> lists.drop_while(n -> n < 5)  # => [9, 1]
## \`\`\`
pub fn drop_while[A](list: List[A], f: fn(A) Bool) List[A], do: drop(list, count_while(list, f))

fn count_while[A](list: List[A], f: fn(A) Bool) Int do
  find_index(list, item -> not f(item)) |> options.unwrap_or(length(list))
end

## Splits \`list\` into chunks of \`size\` items. The last one can have fewer.
##
## \`\`\`eciton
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

## Returns all runs of \`size\` neighbours, each starting one item after the last (a sliding window). It is empty if
## \`list\` is shorter than that. The windows share the items with \`list\`.
##
## \`\`\`eciton
## lists.window([1, 2, 3, 4], 2)  # => [[1, 2], [2, 3], [3, 4]]
## \`\`\`
pub fn window[A](list: List[A], size: Int) List[List[A]] do
  if size < 1 do
    panic("lists.window looks at 1 item at least, and not at #{size}")
  end
  map(0..length(list) - size, from -> slice(list, from, from + size))
end

## Reduces \`list\` to one value: calls \`f\` with the accumulator, which starts as \`first\`, and each item.
##
## \`\`\`eciton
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

## Like \`reduce\`, but returns the accumulator after each item, for example for running totals.
##
## \`\`\`eciton
## [1, 2, 3] |> lists.scan(0, (sum, n) -> sum + n)  # => [1, 3, 6]
## \`\`\`
pub fn scan[A, B](list: List[A], first: B, f: fn(B, A) B) List[B], do: scan_from(list, first, f, 0, [])

fn scan_from[A, B](list: List[A], value: B, f: fn(B, A) B, i: Int, done: List[B]) List[B] do
  if i == length(list) do
    return done
  end
  now = f(value, list[i])
  scan_from(list, now, f, i + 1, append(done, now))
end

## Calls \`f\` for every item, for its side effects.
pub fn for_each[A](list: List[A], f: fn(A)) do
  for item in list do
    f(item)
  end
end

## Returns a list of tuples, each with the index of an item and the item.
##
## \`\`\`eciton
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

## Returns a list of tuples with the items at the same index in both lists. It is as long as the shorter list.
##
## \`\`\`eciton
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

## Splits a list of pairs into two lists, the inverse of \`lists.zip\`.
##
## \`\`\`eciton
## lists.unzip([("tea", 3), ("jam", 5)])  # => (["tea", "jam"], [3, 5])
## \`\`\`
pub fn unzip[A, B](pairs: List[(A, B)]) (List[A], List[B]), do: (map(pairs, pair -> pair[0]), map(pairs, pair -> pair[1]))
`,

  locales: `# Dates, numbers and money as people in a country write them. There is English, and the languages of Southeast Asia. A
# program keeps moments as timestamps and amounts as \`Decimal\`, and only turns them into text where somebody reads them.

import lists
import math
import options
import results
import strings
import time

## A language and a country, like \`id-ID\`. \`locales.get\` returns one.
pub struct Locale do
  tag: String
end

## How much of a date is written: \`Tuesday, December 29, 2026\`, \`December 29, 2026\`, \`Dec 29, 2026\` or \`12/29/26\`.
pub type Style = Full | Long | Medium | Short

# How a locale writes. Lists are texts with \`|\` between their parts, so nothing is made that nobody asks for.
struct Data do
  tag: String
  months: String
  short_months: String
  weekdays: String # from Monday
  halves: String
  dates: String # one for each \`Style\`
  clock: String
  both: String
  era: Int # how many years the calendar is ahead
  group: String
  point: String
  least: Int # from here on there is something between the groups of a number
  digits: String # empty if they are the common ones
  money: String
  debt: String
  symbols: String
  now: String
  one_ago: String # from seconds to years
  ago: String
  in_one: String
  in_some: String
end

## Finds a locale by its tag. A language alone is enough, and \`_\` works as well as \`-\`, as in the variable \`LANG\`. English of
## a country that is not here is written like in Britain, as most countries do.
##
## The tags are \`en-US\`, \`en-GB\`, \`en-SG\`, \`en-PH\`, \`id-ID\`, \`ms-MY\`, \`ms-BN\`, \`fil-PH\`, \`th-TH\`, \`vi-VN\`, \`km-KH\`, \`lo-LA\`,
## \`my-MM\` and \`pt-TL\`.
##
## \`\`\`eciton
## locales.get("id")     # => Ok(Locale(tag: "id-ID"))
## locales.get("en-AU")  # => Ok(Locale(tag: "en-GB"))
## locales.get("fr")     # => Err("there is no locale \`fr\` yet")
## \`\`\`
pub fn get(tag: String) Result[Locale, String] do
  match find(tag, all()) do
    Some(locale) -> Ok(locale)
    None -> Err("there is no locale \`#{tag}\` yet")
  end
end

## Returns all locales.
pub fn all() List[Locale], do: lists.map(TAGS, tag -> Locale(tag:))

## Chooses the locale that somebody prefers, out of those that a program offers. \`wanted\` is what a browser sends in the header
## \`accept-language\`. If nothing fits, it is the first one.
##
## \`\`\`eciton
## offered = [locales.Locale(tag: "en-US"), locales.Locale(tag: "id-ID")]
## locales.choose("fr, id;q=0.9, en;q=0.8", offered)  # => Locale(tag: "id-ID")
## locales.choose("", offered)                        # => Locale(tag: "en-US")
## \`\`\`
pub fn choose(wanted: String, offered: List[Locale]) Locale do
  match offered do
    [] -> panic("there has to be at least one locale to choose from")
    [first | _] -> do
      strings.split(wanted, ",")
        |> lists.filter_map(preference)
        |> lists.sort_by((_, weight) -> -weight)
        |> lists.filter_map((tag, _) -> find(tag, offered))
        |> lists.first
        |> options.unwrap_or(first)
    end
  end
end

fn preference(text: String) Option[(String, Float)] do
  tag, weight = strings.split_once(text, ";") |> options.unwrap_or((text, "q=1"))
  match strings.split_once(strings.trim(weight), "q=") do
    Some(("", number)) -> do
      q = strings.parse_float(strings.trim(number)) |> options.unwrap_or(0.0)
      if q > 0.0 and q <= 1.0 do Some((strings.trim(tag), q)) else None end
    end
    _ -> None
  end
end

fn find(tag: String, offered: List[Locale]) Option[Locale] do
  language, country = parts(tag)
  same = lists.filter(offered, l -> parts(l.tag)[0] == language)
  match lists.find(same, l -> parts(l.tag)[1] == country) do
    Some(locale) -> Some(locale)
    None -> do
      # All but a few countries write English like the British.
      usual = if language == "en" and country != "" do "gb" else "" end
      match lists.find(same, l -> parts(l.tag)[1] == usual) do
        Some(locale) -> Some(locale)
        None -> lists.first(same)
      end
    end
  end
end

# \`id_ID.UTF-8\` is \`("id", "id")\`. In between there can be a script, as in \`ms-Latn-MY\`.
fn parts(tag: String) (String, String) do
  text = strings.replace(tag, "_", "-") |> strings.lower
  name = strings.split_once(text, ".") |> options.map((before, _) -> before) |> options.unwrap_or(text)
  match strings.split(name, "-") do
    [language | rest] -> do
      country = lists.find(rest, part -> strings.length(part) == 2) |> options.unwrap_or("")
      (if language == "tl" do "fil" else language end, country)
    end
    [] -> ("", "")
  end
end

## Writes the date of a timestamp in a time zone. In Thailand the years are those of the Buddhist calendar.
##
## \`\`\`eciton
## jakarta = results.unwrap(time.zone("Asia/Jakarta"))
## locales.date(locales.Locale(tag: "id-ID"), 1798531200000, jakarta, Full)   # => "Selasa, 29 Desember 2026"
## locales.date(locales.Locale(tag: "en-US"), 1798531200000, jakarta, Short)  # => "12/29/26"
## locales.date(locales.Locale(tag: "th-TH"), 1798531200000, jakarta, Long)   # => "29 ธันวาคม 2569"
## \`\`\`
pub fn date(locale: Locale, moment: Int, zone: Zone, style: Style) String do
  data = data(locale.tag)
  own_digits(data, date_in(data, moment, zone, style))
end

## Writes the time of day of a timestamp in a time zone, without seconds.
##
## \`\`\`eciton
## jakarta = results.unwrap(time.zone("Asia/Jakarta"))
## locales.time_of_day(locales.Locale(tag: "id-ID"), 1798531200000, jakarta)  # => "15.00"
## locales.time_of_day(locales.Locale(tag: "en-US"), 1798531200000, jakarta)  # => "3:00 PM"
## \`\`\`
pub fn time_of_day(locale: Locale, moment: Int, zone: Zone) String do
  data = data(locale.tag)
  own_digits(data, time_in(data, moment, zone))
end

## Writes the date and the time of day.
##
## \`\`\`eciton
## jakarta = results.unwrap(time.zone("Asia/Jakarta"))
## locales.date_time(locales.Locale(tag: "id-ID"), 1798531200000, jakarta, Long)    # => "29 Desember 2026 pukul 15.00"
## locales.date_time(locales.Locale(tag: "en-US"), 1798531200000, jakarta, Medium)  # => "Dec 29, 2026, 3:00 PM"
## \`\`\`
pub fn date_time(locale: Locale, moment: Int, zone: Zone, style: Style) String do
  data = data(locale.tag)
  text = part(data.both, place(style))
    |> strings.replace("{date}", date_in(data, moment, zone, style))
    |> strings.replace("{time}", time_in(data, moment, zone))
  own_digits(data, text)
end

fn date_in(data: Data, moment: Int, zone: Zone, style: Style) String do
  date = time.date(moment, zone)
  year = date.year + data.era
  part(data.dates, place(style))
    |> strings.replace("{weekday}", part(data.weekdays, time.weekday(moment, zone) - 1))
    |> strings.replace("{month}", part(data.months, date.month - 1))
    |> strings.replace("{mon}", part(data.short_months, date.month - 1))
    |> strings.replace("{0m}", two(date.month))
    |> strings.replace("{m}", "#{date.month}")
    |> strings.replace("{0d}", two(date.day))
    |> strings.replace("{d}", "#{date.day}")
    |> strings.replace("{year}", "#{year}")
    |> strings.replace("{yy}", two(math.mod(year, 100)))
end

fn time_in(data: Data, moment: Int, zone: Zone) String do
  date = time.date(moment, zone)
  data.clock
    |> strings.replace("{0H}", two(date.hour))
    |> strings.replace("{H}", "#{date.hour}")
    |> strings.replace("{h}", "#{(date.hour + 11) % 12 + 1}")
    |> strings.replace("{min}", two(date.minute))
    |> strings.replace("{half}", part(data.halves, date.hour / 12))
end

fn place(style: Style) Int
fn place(Full), do: 0
fn place(Long), do: 1
fn place(Medium), do: 2
fn place(Short), do: 3

fn two(n: Int) String, do: strings.pad_start("#{n}", 2, "0")

fn part(all: String, at: Int) String, do: strings.split(all, "|") |> lists.get(at) |> options.unwrap

## Returns the names of the months, beginning with January.
##
## \`\`\`eciton
## locales.months(locales.Locale(tag: "ms-MY")) |> lists.take(3)  # => ["Januari", "Februari", "Mac"]
## \`\`\`
pub fn months(locale: Locale) List[String], do: strings.split(data(locale.tag).months, "|")

## Returns the short names of the months. Some languages write them with a point.
##
## \`\`\`eciton
## locales.short_months(locales.Locale(tag: "id-ID")) |> lists.take(3)  # => ["Jan", "Feb", "Mar"]
## \`\`\`
pub fn short_months(locale: Locale) List[String], do: strings.split(data(locale.tag).short_months, "|")

## Returns the names of the days of the week, beginning with Monday, as \`time.weekday\` counts them.
##
## \`\`\`eciton
## locales.weekdays(locales.Locale(tag: "id-ID")) |> lists.take(2)  # => ["Senin", "Selasa"]
## \`\`\`
pub fn weekdays(locale: Locale) List[String], do: strings.split(data(locale.tag).weekdays, "|")

## Writes a number, with at most three decimals.
##
## \`\`\`eciton
## locales.number(locales.Locale(tag: "id-ID"), 1234567.891)  # => "1.234.567,891"
## locales.number(locales.Locale(tag: "en-US"), 1234567)      # => "1,234,567"
## \`\`\`
pub fn number[A: Num](locale: Locale, n: A) String do
  text = math.format(n, 3)
  decimals = lists.find([0, 1, 2], count -> strings.ends_with(text, strings.repeat("0", 3 - count))) |> options.unwrap_or(3)
  number(locale, n, decimals)
end

## The same with exactly so many decimals. It is rounded like \`math.round\`.
##
## \`\`\`eciton
## locales.number(locales.Locale(tag: "vi-VN"), 1234.5, 2)  # => "1.234,50"
## \`\`\`
pub fn number[A: Num](locale: Locale, n: A, decimals: Int) String do
  data = data(locale.tag)
  own_digits(data, written(data, math.format(n, decimals)))
end

## Writes a share of one as a percentage, without decimals.
##
## \`\`\`eciton
## locales.percent(locales.Locale(tag: "en-US"), 0.256)  # => "26%"
## \`\`\`
pub fn percent(locale: Locale, share: Float) String, do: number(locale, share * 100.0, 0) + "%"

## Writes an amount of money. The currency is a code like \`IDR\`, and says how many decimals there are. The space that belongs
## between some symbols and the number is a non-breaking one, \`\\u{a0}\`, so a line never ends there.
##
## \`\`\`eciton
## locales.money(locales.Locale(tag: "id-ID"), Decimal("15000"), "IDR")   # => "Rp 15.000"
## locales.money(locales.Locale(tag: "id-ID"), Decimal("1234.5"), "USD")  # => "US$1.234,50"
## locales.money(locales.Locale(tag: "en-US"), Decimal("-9.99"), "USD")   # => "-$9.99"
## locales.money(locales.Locale(tag: "vi-VN"), 50000, "VND")              # => "50.000 ₫"
## \`\`\`
pub fn money[A: Num](locale: Locale, amount: A, currency: String) String do
  if strings.length(currency) != 3 or not lists.all(strings.chars(currency), c -> strings.contains(LETTERS, c)) do
    panic("a currency is a code like \`IDR\` or \`USD\`, and not \`#{currency}\`")
  end
  data = data(locale.tag)
  decimals = if strings.contains(WHOLE, currency) do 0 elsif strings.contains(THREE, currency) do 3 else 2 end
  text = written(data, math.format(amount, decimals))
  symbol = symbol(data, currency)
  pattern, digits = if strings.starts_with(text, "-") do (data.debt, strings.slice(text, 1, strings.length(text))) else (data.money, text) end
  # Letters need a space before or after them, and signs do not.
  before = if is_letter(strings.slice(symbol, strings.length(symbol) - 1, strings.length(symbol))) do symbol + "\\u{a0}" else symbol end
  after = if is_letter(strings.slice(symbol, 0, 1)) do "\\u{a0}" + symbol else symbol end
  shown = pattern
    |> strings.replace("{c}\\u{a0}", symbol + "\\u{a0}")
    |> strings.replace("\\u{a0}{c}", "\\u{a0}" + symbol)
    |> strings.replace("{n}{c}", "{n}" + after)
    |> strings.replace("{c}{n}", before + "{n}")
    |> strings.replace("{c}", symbol)
    |> strings.replace("{n}", digits)
  own_digits(data, shown)
end

LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"

fn symbol(data: Data, currency: String) String do
  match strings.split_once(" " + data.symbols, " #{currency}=") do
    Some((_, rest)) -> strings.split_once(rest, " ") |> options.map((symbol, _) -> symbol) |> options.unwrap_or(rest)
    None -> currency
  end
end

fn is_letter(char: String) Bool, do: strings.upper(char) != strings.lower(char)

# Puts the signs of a country into a number like \`-1234.50\`.
fn written(data: Data, text: String) String do
  sign, rest = if strings.starts_with(text, "-") do ("-", strings.slice(text, 1, strings.length(text))) else ("", text) end
  whole, decimals = strings.split_once(rest, ".") |> options.unwrap_or((rest, ""))
  count = strings.length(whole)
  first = count % 3
  groups = strings.chars(strings.slice(whole, first, count)) |> lists.chunk(3) |> lists.map(three -> lists.join(three, ""))
  all = if first == 0 do groups else [strings.slice(whole, 0, first) | groups] end
  between = if count < strings.length("#{data.least}") do "" else data.group end
  sign + lists.join(all, between) + (if decimals == "" do "" else data.point + decimals end)
end

# Nothing but numbers has the common digits where others are used.
fn own_digits(data: Data, text: String) String do
  if data.digits == "" do
    text
  else
    lists.reduce(0..9, text, (text, n) -> strings.replace(text, "#{n}", strings.slice(data.digits, n, n + 1)))
  end
end

## Says how far a moment is away from another one, which is mostly \`time.now()\`: in seconds, minutes, hours, days, weeks, months
## or years, and only in full ones.
##
## \`\`\`eciton
## now = 1798531200000
## locales.relative(locales.Locale(tag: "id-ID"), now - 2 * 86_400_000, now)  # => "2 hari yang lalu"
## locales.relative(locales.Locale(tag: "en-US"), now + 3_600_000, now)       # => "in 1 hour"
## locales.relative(locales.Locale(tag: "en-US"), now, now)                   # => "now"
## \`\`\`
pub fn relative(locale: Locale, moment: Int, now: Int) String do
  data = data(locale.tag)
  seconds = (moment - now) / 1000
  if seconds == 0 do
    return data.now
  end
  # The smallest Int has no positive one.
  far = if seconds < 0 do -seconds else seconds end
  unit, count = lists.find([(6, 31_557_600), (5, 2_629_800), (4, 604_800), (3, 86_400), (2, 3600), (1, 60)], (_, size) -> far >= size)
    |> options.map((unit, size) -> (unit, far / size))
    |> options.unwrap_or((0, far))
  all = match (seconds < 0, count == 1) do
    (true, true) -> data.one_ago
    (true, false) -> data.ago
    (false, true) -> data.in_one
    (false, false) -> data.in_some
  end
  own_digits(data, part(all, unit) |> strings.replace("{0}", written(data, "#{count}")))
end

# ---- data
# Written by ci/locales.py, from the CLDR of Unicode. See THIRD-PARTY-LICENSES.txt.

TAGS = ["en-US", "en-GB", "en-SG", "en-PH", "id-ID", "ms-MY", "ms-BN", "fil-PH", "th-TH", "vi-VN", "km-KH", "lo-LA", "my-MM", "pt-TL"]

# Amounts in these have no decimals, and in those three. All others have two.
WHOLE = "ADP AFN ALL BIF BYR CLP COP DJF ESP GNF HUF IDR IQD IRR ISK ITL JPY KMF KPW KRW LAK LBP LUF MGA MGF MMK MRO PYG RWF SLL SOS STD SYP TMM TRL UGX UYI VND VUV XAF XOF XPF YER ZMK ZWD"
THREE = "BHD JOD KWD LYD OMR TND"

fn data(tag: String) Data do
  match tag do
    "en-US" -> en_us()
    "en-GB" -> en_gb()
    "en-SG" -> en_sg()
    "en-PH" -> en_ph()
    "id-ID" -> id_id()
    "ms-MY" -> ms_my()
    "ms-BN" -> ms_bn()
    "fil-PH" -> fil_ph()
    "th-TH" -> th_th()
    "vi-VN" -> vi_vn()
    "km-KH" -> km_kh()
    "lo-LA" -> lo_la()
    "my-MM" -> my_mm()
    "pt-TL" -> pt_tl()
    _ -> panic("there is no locale \`#{tag}\`. \`locales.get\` finds one")
  end
end

fn en_us() Data do
  Data(
    tag: "en-US",
    months: "January|February|March|April|May|June|July|August|September|October|November|December",
    short_months: "Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec",
    weekdays: "Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday",
    halves: "AM|PM",
    dates: "{weekday}, {month} {d}, {year}|{month} {d}, {year}|{mon} {d}, {year}|{m}/{d}/{yy}",
    clock: "{h}:{min} {half}",
    both: "{date} at {time}|{date} at {time}|{date}, {time}|{date}, {time}",
    era: 0,
    group: ",",
    point: ".",
    least: 1000,
    digits: "",
    money: "{c}{n}",
    debt: "-{c}{n}",
    symbols: "AUD=A$ BRL=R$ CAD=CA$ CNY=CN¥ EUR=€ GBP=£ HKD=HK$ ILS=₪ INR=₹ JPY=¥ KRW=₩ MXN=MX$ NZD=NZ$ PHP=₱ TWD=NT$ USD=$ VND=₫ XAF=FCFA XCD=EC$ XCG=Cg. XOF=F\\u{202f}CFA XPF=CFPF",
    now: "now",
    one_ago: "{0} second ago|{0} minute ago|{0} hour ago|{0} day ago|{0} week ago|{0} month ago|{0} year ago",
    ago: "{0} seconds ago|{0} minutes ago|{0} hours ago|{0} days ago|{0} weeks ago|{0} months ago|{0} years ago",
    in_one: "in {0} second|in {0} minute|in {0} hour|in {0} day|in {0} week|in {0} month|in {0} year",
    in_some: "in {0} seconds|in {0} minutes|in {0} hours|in {0} days|in {0} weeks|in {0} months|in {0} years",
  )
end

fn en_gb() Data do
  en_us() with (
    tag: "en-GB",
    short_months: "Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept|Oct|Nov|Dec",
    halves: "am|pm",
    dates: "{weekday}, {d} {month} {year}|{d} {month} {year}|{d} {mon} {year}|{0d}/{0m}/{year}",
    clock: "{0H}:{min}",
    symbols: "AUD=A$ BRL=R$ CAD=CA$ CNY=CN¥ EUR=€ GBP=£ HKD=HK$ ILS=₪ INR=₹ JPY=JP¥ KRW=₩ MXN=MX$ NZD=NZ$ PHP=₱ TWD=NT$ USD=US$ VND=₫ XAF=FCFA XCD=EC$ XCG=Cg. XOF=F\\u{202f}CFA XPF=CFPF",
  )
end

fn en_sg() Data do
  en_us() with (
    tag: "en-SG",
    short_months: "Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept|Oct|Nov|Dec",
    halves: "am|pm",
    dates: "{weekday}, {d} {month} {year}|{d} {month} {year}|{d} {mon} {year}|{d}/{m}/{yy}",
    symbols: "AUD=A$ BRL=R$ CAD=CA$ CNY=CN¥ EUR=€ GBP=£ HKD=HK$ ILS=₪ INR=₹ JPY=JP¥ KRW=₩ MXN=MX$ NZD=NZ$ PHP=₱ SGD=$ TWD=NT$ USD=US$ VND=₫ XAF=FCFA XCD=EC$ XCG=Cg. XOF=F\\u{202f}CFA XPF=CFPF",
  )
end

fn en_ph() Data do
  en_us() with (
    tag: "en-PH",
  )
end

fn id_id() Data do
  Data(
    tag: "id-ID",
    months: "Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember",
    short_months: "Jan|Feb|Mar|Apr|Mei|Jun|Jul|Agu|Sep|Okt|Nov|Des",
    weekdays: "Senin|Selasa|Rabu|Kamis|Jumat|Sabtu|Minggu",
    halves: "AM|PM",
    dates: "{weekday}, {0d} {month} {year}|{d} {month} {year}|{d} {mon} {year}|{d}/{m}/{yy}",
    clock: "{0H}.{min}",
    both: "{date} pukul {time}|{date} pukul {time}|{date} {time}|{date} {time}",
    era: 0,
    group: ".",
    point: ",",
    least: 1000,
    digits: "",
    money: "{c}{n}",
    debt: "-{c}{n}",
    symbols: "AUD=AU$ BRL=R$ CAD=CA$ CNY=CN¥ EUR=€ GBP=£ HKD=HK$ IDR=Rp ILS=₪ INR=Rs JPY=JP¥ KRW=₩ MXN=MX$ NZD=NZ$ THB=฿ TWD=NT$ USD=US$ VND=₫ XAF=FCFA XCD=EC$ XCG=Cg. XOF=F\\u{202f}CFA XPF=CFPF",
    now: "sekarang",
    one_ago: "{0} detik yang lalu|{0} menit yang lalu|{0} jam yang lalu|{0} hari yang lalu|{0} minggu yang lalu|{0} bulan yang lalu|{0} tahun yang lalu",
    ago: "{0} detik yang lalu|{0} menit yang lalu|{0} jam yang lalu|{0} hari yang lalu|{0} minggu yang lalu|{0} bulan yang lalu|{0} tahun yang lalu",
    in_one: "dalam {0} detik|dalam {0} menit|dalam {0} jam|dalam {0} hari|dalam {0} minggu|dalam {0} bulan|dalam {0} tahun",
    in_some: "dalam {0} detik|dalam {0} menit|dalam {0} jam|dalam {0} hari|dalam {0} minggu|dalam {0} bulan|dalam {0} tahun",
  )
end

fn ms_my() Data do
  Data(
    tag: "ms-MY",
    months: "Januari|Februari|Mac|April|Mei|Jun|Julai|Ogos|September|Oktober|November|Disember",
    short_months: "Jan|Feb|Mac|Apr|Mei|Jun|Jul|Ogo|Sep|Okt|Nov|Dis",
    weekdays: "Isnin|Selasa|Rabu|Khamis|Jumaat|Sabtu|Ahad",
    halves: "PG|PTG",
    dates: "{weekday}, {d} {month} {year}|{d} {month} {year}|{d} {mon} {year}|{d}/{0m}/{yy}",
    clock: "{h}:{min} {half}",
    both: "{date} pada {time}|{date} pada {time}|{date}, {time}|{date}, {time}",
    era: 0,
    group: ",",
    point: ".",
    least: 1000,
    digits: "",
    money: "{c}{n}",
    debt: "-{c}{n}",
    symbols: "AUD=A$ BRL=R$ CNY=CN¥ EUR=€ GBP=£ HKD=HK$ ILS=₪ INR=₹ JPY=JP¥ KRW=₩ MYR=RM NZD=NZ$ TWD=NT$ VND=₫ XAF=FCFA XCD=EC$ XCG=Cg. XOF=F\\u{202f}CFA XPF=CFPF",
    now: "sekarang",
    one_ago: "{0} saat lalu|{0} minit lalu|{0} jam lalu|{0} hari lalu|{0} minggu lalu|{0} bulan lalu|{0} tahun lalu",
    ago: "{0} saat lalu|{0} minit lalu|{0} jam lalu|{0} hari lalu|{0} minggu lalu|{0} bulan lalu|{0} tahun lalu",
    in_one: "dalam {0} saat|dalam {0} minit|dalam {0} jam|dalam {0} hari|dalam {0} minggu|dalam {0} bulan|dalam {0} tahun",
    in_some: "dalam {0} saat|dalam {0} minit|dalam {0} jam|dalam {0} hari|dalam {0} minggu|dalam {0} bulan|dalam {0} tahun",
  )
end

fn ms_bn() Data do
  ms_my() with (
    tag: "ms-BN",
    dates: "{0d} {month} {year}|{d} {month} {year}|{d} {mon} {year}|{d}/{0m}/{yy}",
    group: ".",
    point: ",",
    money: "{c}\\u{a0}{n}",
    debt: "-{c}\\u{a0}{n}",
    symbols: "AUD=A$ BND=$ BRL=R$ CNY=CN¥ EUR=€ GBP=£ HKD=HK$ ILS=₪ INR=₹ JPY=JP¥ KRW=₩ MYR=RM NZD=NZ$ TWD=NT$ VND=₫ XAF=FCFA XCD=EC$ XCG=Cg. XOF=F\\u{202f}CFA XPF=CFPF",
  )
end

fn fil_ph() Data do
  Data(
    tag: "fil-PH",
    months: "Enero|Pebrero|Marso|Abril|Mayo|Hunyo|Hulyo|Agosto|Setyembre|Oktubre|Nobyembre|Disyembre",
    short_months: "Ene|Peb|Mar|Abr|May|Hun|Hul|Ago|Set|Okt|Nob|Dis",
    weekdays: "Lunes|Martes|Miyerkules|Huwebes|Biyernes|Sabado|Linggo",
    halves: "AM|PM",
    dates: "{weekday}, {month} {d}, {year}|{month} {d}, {year}|{mon} {d}, {year}|{m}/{d}/{yy}",
    clock: "{h}:{min} {half}",
    both: "{date} nang {time}|{date} nang {time}|{date}, {time}|{date}, {time}",
    era: 0,
    group: ",",
    point: ".",
    least: 1000,
    digits: "",
    money: "{c}{n}",
    debt: "-{c}{n}",
    symbols: "AUD=A$ BRL=R$ CAD=CA$ CNY=CN¥ EUR=€ GBP=£ HKD=HK$ ILS=₪ INR=₹ JPY=¥ KRW=₩ MXN=MX$ NZD=NZ$ PHP=₱ THB=฿ TWD=NT$ USD=$ VND=₫ XAF=FCFA XCD=EC$ XCG=Cg. XOF=F\\u{202f}CFA XPF=CFPF",
    now: "ngayon",
    one_ago: "{0} segundo ang nakalipas|{0} minuto ang nakalipas|{0} oras ang nakalipas|{0} araw ang nakalipas|{0} linggo ang nakalipas|{0} buwan ang nakalipas|{0} taon ang nakalipas",
    ago: "{0} segundo ang nakalipas|{0} minuto ang nakalipas|{0} oras ang nakalipas|{0} araw ang nakalipas|{0} linggo ang nakalipas|{0} buwan ang nakalipas|{0} taon ang nakalipas",
    in_one: "sa {0} segundo|sa {0} minuto|sa {0} oras|sa {0} araw|sa {0} linggo|sa {0} buwan|sa {0} taon",
    in_some: "sa {0} segundo|sa {0} minuto|sa {0} oras|sa {0} araw|sa {0} linggo|sa {0} buwan|sa {0} taon",
  )
end

fn th_th() Data do
  Data(
    tag: "th-TH",
    months: "มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม",
    short_months: "ม.ค.|ก.พ.|มี.ค.|เม.ย.|พ.ค.|มิ.ย.|ก.ค.|ส.ค.|ก.ย.|ต.ค.|พ.ย.|ธ.ค.",
    weekdays: "วันจันทร์|วันอังคาร|วันพุธ|วันพฤหัสบดี|วันศุกร์|วันเสาร์|วันอาทิตย์",
    halves: "AM|PM",
    dates: "{weekday}ที่ {d} {month} พ.ศ. {year}|{d} {month} {year}|{d} {mon} {year}|{d}/{m}/{yy}",
    clock: "{0H}:{min} น.",
    both: "{date} เวลา {time}|{date} เวลา {time}|{date} {time}|{date} {time}",
    era: 543,
    group: ",",
    point: ".",
    least: 1000,
    digits: "",
    money: "{c}{n}",
    debt: "-{c}{n}",
    symbols: "AUD=AU$ BRL=R$ CAD=CA$ CNY=CN¥ EUR=€ GBP=£ HKD=HK$ ILS=₪ INR=₹ JPY=¥ KRW=₩ MXN=MX$ NZD=NZ$ THB=฿ TWD=NT$ USD=US$ VND=₫ XAF=FCFA XCD=EC$ XCG=Cg. XOF=F\\u{202f}CFA XPF=CFPF",
    now: "ขณะนี้",
    one_ago: "{0} วินาทีที่ผ่านมา|{0} นาทีที่ผ่านมา|{0} ชั่วโมงที่ผ่านมา|{0} วันที่ผ่านมา|{0} สัปดาห์ที่ผ่านมา|{0} เดือนที่ผ่านมา|{0} ปีที่แล้ว",
    ago: "{0} วินาทีที่ผ่านมา|{0} นาทีที่ผ่านมา|{0} ชั่วโมงที่ผ่านมา|{0} วันที่ผ่านมา|{0} สัปดาห์ที่ผ่านมา|{0} เดือนที่ผ่านมา|{0} ปีที่แล้ว",
    in_one: "ในอีก {0} วินาที|ในอีก {0} นาที|ในอีก {0} ชั่วโมง|ในอีก {0} วัน|ในอีก {0} สัปดาห์|ในอีก {0} เดือน|ในอีก {0} ปี",
    in_some: "ในอีก {0} วินาที|ในอีก {0} นาที|ในอีก {0} ชั่วโมง|ในอีก {0} วัน|ในอีก {0} สัปดาห์|ในอีก {0} เดือน|ในอีก {0} ปี",
  )
end

fn vi_vn() Data do
  Data(
    tag: "vi-VN",
    months: "tháng 1|tháng 2|tháng 3|tháng 4|tháng 5|tháng 6|tháng 7|tháng 8|tháng 9|tháng 10|tháng 11|tháng 12",
    short_months: "thg 1|thg 2|thg 3|thg 4|thg 5|thg 6|thg 7|thg 8|thg 9|thg 10|thg 11|thg 12",
    weekdays: "Thứ Hai|Thứ Ba|Thứ Tư|Thứ Năm|Thứ Sáu|Thứ Bảy|Chủ Nhật",
    halves: "SA|CH",
    dates: "{weekday}, {d} {month}, {year}|{d} {month}, {year}|{d} {mon}, {year}|{d}/{m}/{yy}",
    clock: "{0H}:{min}",
    both: "lúc {time} {date}|lúc {time} {date}|{time} {date}|{time} {date}",
    era: 0,
    group: ".",
    point: ",",
    least: 1000,
    digits: "",
    money: "{n}\\u{a0}{c}",
    debt: "-{n}\\u{a0}{c}",
    symbols: "AUD=AU$ BRL=R$ CAD=CA$ CNY=CN¥ EUR=€ GBP=£ HKD=HK$ ILS=₪ INR=₹ JPY=¥ KRW=₩ MXN=MX$ NZD=NZ$ THB=฿ TWD=NT$ USD=US$ VND=₫ XAF=FCFA XCD=EC$ XCG=Cg. XOF=F\\u{202f}CFA XPF=CFPF",
    now: "bây giờ",
    one_ago: "{0} giây trước|{0} phút trước|{0} giờ trước|{0} ngày trước|{0} tuần trước|{0} tháng trước|{0} năm trước",
    ago: "{0} giây trước|{0} phút trước|{0} giờ trước|{0} ngày trước|{0} tuần trước|{0} tháng trước|{0} năm trước",
    in_one: "sau {0} giây nữa|sau {0} phút nữa|sau {0} giờ nữa|sau {0} ngày nữa|sau {0} tuần nữa|sau {0} tháng nữa|sau {0} năm nữa",
    in_some: "sau {0} giây nữa|sau {0} phút nữa|sau {0} giờ nữa|sau {0} ngày nữa|sau {0} tuần nữa|sau {0} tháng nữa|sau {0} năm nữa",
  )
end

fn km_kh() Data do
  Data(
    tag: "km-KH",
    months: "មករា|កុម្ភៈ|មីនា|មេសា|ឧសភា|មិថុនា|កក្កដា|សីហា|កញ្ញា|តុលា|វិច្ឆិកា|ធ្នូ",
    short_months: "មករា|កុម្ភៈ|មីនា|មេសា|ឧសភា|មិថុនា|កក្កដា|សីហា|កញ្ញា|តុលា|វិច្ឆិកា|ធ្នូ",
    weekdays: "ច័ន្ទ|អង្គារ|ពុធ|ព្រហស្បតិ៍|សុក្រ|សៅរ៍|អាទិត្យ",
    halves: "AM|PM",
    dates: "{weekday} {d} {month} {year}|{d} {month} {year}|{d} {mon} {year}|{d}/{m}/{yy}",
    clock: "{h}:{min} {half}",
    both: "{date} នៅ\\u{200b}ម៉ោង {time}|{date} នៅ\\u{200b}ម៉ោង {time}|{date}, {time}|{date}, {time}",
    era: 0,
    group: ",",
    point: ".",
    least: 1000,
    digits: "",
    money: "{n}{c}",
    debt: "-{n}{c}",
    symbols: "AUD=A$ BRL=R$ CAD=CA$ CNY=CN¥ EUR=€ GBP=£ HKD=HK$ ILS=₪ INR=₹ JPY=JP¥ KHR=៛ KRW=₩ LSL=ឡូទី MXN=MX$ NZD=NZ$ THB=฿ TWD=NT$ USD=$ VND=₫ XAF=FCFA XCD=EC$ XCG=Cg. XOF=F\\u{202f}CFA XPF=CFPF",
    now: "ឥឡូវ",
    one_ago: "{0} វិនាទី\\u{200b}មុន|{0} នាទី\\u{200b}មុន|{0} ម៉ោង\\u{200b}មុន|{0} ថ្ងៃ\\u{200b}មុន|{0} សប្ដាហ៍\\u{200b}មុន|{0} ខែមុន|{0} ឆ្នាំ\\u{200b}មុន",
    ago: "{0} វិនាទី\\u{200b}មុន|{0} នាទី\\u{200b}មុន|{0} ម៉ោង\\u{200b}មុន|{0} ថ្ងៃ\\u{200b}មុន|{0} សប្ដាហ៍\\u{200b}មុន|{0} ខែមុន|{0} ឆ្នាំ\\u{200b}មុន",
    in_one: "{0} វិនាទីទៀត|{0} នាទីទៀត|ក្នុង\\u{200b}រយៈ\\u{200b}ពេល {0} ម៉ោង|{0} ថ្ងៃទៀត|{0} សប្ដាហ៍ទៀត|{0} ខែទៀត|{0} ឆ្នាំទៀត",
    in_some: "{0} វិនាទីទៀត|{0} នាទីទៀត|ក្នុង\\u{200b}រយៈ\\u{200b}ពេល {0} ម៉ោង|{0} ថ្ងៃទៀត|{0} សប្ដាហ៍ទៀត|{0} ខែទៀត|{0} ឆ្នាំទៀត",
  )
end

fn lo_la() Data do
  Data(
    tag: "lo-LA",
    months: "ມັງກອນ|ກຸມພາ|ມີນາ|ເມສາ|ພຶດສະພາ|ມິຖຸນາ|ກໍລະກົດ|ສິງຫາ|ກັນຍາ|ຕຸລາ|ພະຈິກ|ທັນວາ",
    short_months: "ມ.ກ.|ກ.ພ.|ມ.ນ.|ມ.ສ.|ພ.ພ.|ມິ.ຖ.|ກ.ລ.|ສ.ຫ.|ກ.ຍ.|ຕ.ລ.|ພ.ຈ.|ທ.ວ.",
    weekdays: "ວັນຈັນ|ວັນອັງຄານ|ວັນພຸດ|ວັນພະຫັດ|ວັນສຸກ|ວັນເສົາ|ວັນອາທິດ",
    halves: "ກ່ອນທ່ຽງ|ຫຼັງທ່ຽງ",
    dates: "{weekday}, {d} {month} {year}|{d} {month} {year}|{d} {mon} {year}|{d}/{m}/{year}",
    clock: "{H}:{min}",
    both: "{date}, {time}|{date}, {time}|{date}, {time}|{date}, {time}",
    era: 0,
    group: ".",
    point: ",",
    least: 1000,
    digits: "",
    money: "{c}{n}",
    debt: "{c}-{n}",
    symbols: "AUD=A$ BRL=R$ CAD=CA$ CNY=CN¥ EUR=€ GBP=£ HKD=HK$ ILS=₪ INR=₹ JPY=JP¥ KRW=₩ LAK=₭ MXN=MX$ NZD=NZ$ THB=฿ TWD=NT$ USD=US$ VND=₫ XAF=FCFA XCD=EC$ XCG=Cg. XOF=F\\u{202f}CFA XPF=CFPF",
    now: "ຕອນນີ້",
    one_ago: "{0} ວິນາທີກ່ອນ|{0} ນາທີກ່ອນ|{0} ຊົ່ວໂມງກ່ອນ|{0} ມື້ກ່ອນ|{0} ອາທິດກ່ອນ|{0} ເດືອນກ່ອນ|{0} ປີກ່ອນ",
    ago: "{0} ວິນາທີກ່ອນ|{0} ນາທີກ່ອນ|{0} ຊົ່ວໂມງກ່ອນ|{0} ມື້ກ່ອນ|{0} ອາທິດກ່ອນ|{0} ເດືອນກ່ອນ|{0} ປີກ່ອນ",
    in_one: "ໃນອີກ {0} ວິນາທີ|ໃນອີກ {0} ນາທີ|ໃນອີກ {0} ຊົ່ວໂມງ|ໃນອີກ {0} ມື້|ໃນອີກ {0} ອາທິດ|ໃນອີກ {0} ເດືອນ|ໃນອີກ {0} ປີ",
    in_some: "ໃນອີກ {0} ວິນາທີ|ໃນອີກ {0} ນາທີ|ໃນອີກ {0} ຊົ່ວໂມງ|ໃນອີກ {0} ມື້|ໃນອີກ {0} ອາທິດ|ໃນອີກ {0} ເດືອນ|ໃນອີກ {0} ປີ",
  )
end

fn my_mm() Data do
  Data(
    tag: "my-MM",
    months: "ဇန်နဝါရီ|ဖေဖော်ဝါရီ|မတ်|ဧပြီ|မေ|ဇွန်|ဇူလိုင်|ဩဂုတ်|စက်တင်ဘာ|အောက်တိုဘာ|နိုဝင်ဘာ|ဒီဇင်ဘာ",
    short_months: "ဇန်|ဖေ|မတ်|ဧ|မေ|ဇွန်|ဇူ|ဩ|စက်|အောက်|နို|ဒီ",
    weekdays: "တနင်္လာ|အင်္ဂါ|ဗုဒ္ဓဟူး|ကြာသပတေး|သောကြာ|စနေ|တနင်္ဂနွေ",
    halves: "နံနက်|ညနေ",
    dates: "{year} {month} {d}၊ {weekday}|{year} {month} {d}|{year} {mon} {d}|{d}/{m}/{yy}",
    clock: "{H}:{min}",
    both: "{date} {time}|{date} {time}|{date} {time}|{date} {time}",
    era: 0,
    group: ",",
    point: ".",
    least: 1000,
    digits: "၀၁၂၃၄၅၆၇၈၉",
    money: "{n}\\u{a0}{c}",
    debt: "-{n}\\u{a0}{c}",
    symbols: "ANG=NAf AUD=A$ AWG=Afl BRL=R$ CAD=CA$ CNY=CN¥ EUR=€ GBP=£ HKD=HK$ HTG=G ILS=₪ INR=₹ JPY=JP¥ KRW=₩ MMK=K MXN=MX$ NZD=NZ$ PAB=B/. PHP=₱ THB=฿ TTD=TT$ TWD=NT$ USD=US$ VND=₫ XAF=FCFA XCD=EC$ XCG=Cg. XOF=F\\u{202f}CFA XPF=CFPF",
    now: "ယခု",
    one_ago: "ပြီးခဲ့သည့် {0} စက္ကန့်|ပြီးခဲ့သည့် {0} မိနစ်|ပြီးခဲ့သည့် {0} နာရီ|ပြီးခဲ့သည့် {0} ရက်|ပြီးခဲ့သည့် {0} ပတ်|ပြီးခဲ့သည့် {0} လ|ပြီးခဲ့သည့် {0} နှစ်",
    ago: "ပြီးခဲ့သည့် {0} စက္ကန့်|ပြီးခဲ့သည့် {0} မိနစ်|ပြီးခဲ့သည့် {0} နာရီ|ပြီးခဲ့သည့် {0} ရက်|ပြီးခဲ့သည့် {0} ပတ်|ပြီးခဲ့သည့် {0} လ|ပြီးခဲ့သည့် {0} နှစ်",
    in_one: "{0} စက္ကန့်အတွင်း|{0} မိနစ်အတွင်း|{0} နာရီအတွင်း|{0} ရက်အတွင်း|{0} ပတ်အတွင်း|{0} လအတွင်း|{0} နှစ်အတွင်း",
    in_some: "{0} စက္ကန့်အတွင်း|{0} မိနစ်အတွင်း|{0} နာရီအတွင်း|{0} ရက်အတွင်း|{0} ပတ်အတွင်း|{0} လအတွင်း|{0} နှစ်အတွင်း",
  )
end

fn pt_tl() Data do
  Data(
    tag: "pt-TL",
    months: "janeiro|fevereiro|março|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro",
    short_months: "jan.|fev.|mar.|abr.|mai.|jun.|jul.|ago.|set.|out.|nov.|dez.",
    weekdays: "segunda-feira|terça-feira|quarta-feira|quinta-feira|sexta-feira|sábado|domingo",
    halves: "a.m.|p.m.",
    dates: "{weekday}, {d} de {month} de {year}|{d} de {month} de {year}|{0d}/{0m}/{year}|{0d}/{0m}/{yy}",
    clock: "{0H}:{min}",
    both: "{date} às {time}|{date} às {time}|{date}, {time}|{date}, {time}",
    era: 0,
    group: "\\u{a0}",
    point: ",",
    least: 10000,
    digits: "",
    money: "{n}\\u{a0}{c}",
    debt: "-{n}\\u{a0}{c}",
    symbols: "AUD=AU$ BRL=R$ CAD=CA$ CNY=CN¥ EUR=€ GBP=£ HKD=HK$ ILS=₪ INR=₹ JPY=JP¥ KRW=₩ MXN=MX$ NZD=NZ$ PTE=\\u{200b} THB=฿ TWD=NT$ USD=US$ VND=₫ XAF=FCFA XCD=EC$ XCG=Cg. XOF=F\\u{202f}CFA XPF=CFPF",
    now: "agora",
    one_ago: "há {0} segundo|há {0} minuto|há {0} hora|há {0} dia|há {0} semana|há {0} mês|há {0} ano",
    ago: "há {0} segundos|há {0} minutos|há {0} horas|há {0} dias|há {0} semanas|há {0} meses|há {0} anos",
    in_one: "dentro de {0} segundo|dentro de {0} minuto|dentro de {0} hora|dentro de {0} dia|dentro de {0} semana|dentro de {0} mês|dentro de {0} ano",
    in_some: "dentro de {0} segundos|dentro de {0} minutos|dentro de {0} horas|dentro de {0} dias|dentro de {0} semanas|dentro de {0} meses|dentro de {0} anos",
  )
end
`,

  log: `# Structured logging, for people and for other programs.
#
# \`\`\`eciton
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
# Logs go to standard error, as text or, with \`LOG_FORMAT=json\`, as one line of JSON for each
# message. \`LOG_LEVEL\` sets the minimum level: \`debug\`, \`info\` (the default), \`warn\` or
# \`error\`. With \`OTEL_EXPORTER_OTLP_ENDPOINT\` everything is also exported to an OpenTelemetry
# collector at that address.
#
# Keep the message constant, and pass everything variable as values.
# So a program can count and search the messages. The values are a map, or a struct if they have different
# types.

## Logs details for debugging. They are only visible with \`LOG_LEVEL=debug\`.
pub extern fn debug(message: String)
pub extern fn debug[A](message: String, values: A)

## Logs an expected event.
pub extern fn info(message: String)
pub extern fn info[A](message: String, values: A)

## Logs something unusual that does not stop the program.
pub extern fn warn(message: String)
pub extern fn warn[A](message: String, values: A)

## Logs a failure that somebody should look at.
pub extern fn error(message: String)
pub extern fn error[A](message: String, values: A)
`,

  mail: `# Sends mail over SMTP, through the mail server of any provider.
#
# \`\`\`eciton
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
# - Nothing is sent without TLS, and the certificate of the server is verified. Only a server on the same computer may
#   go without.
# - A line break in a name or a subject becomes a space, which prevents header injection.
# - Sending takes a moment and can fail, so do it in a background job, with the module \`jobs\`.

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
import urls

## A mail. An address is \`ada@example.com\`, or \`Ada Lovelace <ada@example.com>\` with a display name. Recipients in
## \`bcc\` are hidden from all others. With both \`text\` and \`html\`, the mail program of the reader picks one.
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

## A file attached to a mail. Without a \`kind\`, like \`application/pdf\`, the content type follows from its name.
pub struct Attachment do
  name: String
  data: Bytes
  kind: Option[String] = None
end

## The configuration of a mail server, created with \`mail.from_url\`. \`timeout\` is in milliseconds, for each reply, and
## \`certificates\` is a file with certificate authorities to trust instead of the usual ones.
pub struct MailServer do
  host: String
  port: Int = 587
  user: String = ""
  password: String = ""
  security: Security = StartTls
  certificates: Option[String] = None
  timeout: Int = 60_000
end

## The encryption of the connection. \`StartTls\` starts unencrypted and upgrades to TLS first, mostly at port 587. \`Tls\`
## encrypts from the start, at port 465. With \`Unprotected\`, anybody on the network can read the mails and the password.
pub type Security = StartTls | Tls | Unprotected

## Why a mail was not sent. \`Refused\` is permanent, for example because there is no such address, so do not retry.
## \`NotNow\` is temporary, so a retry can succeed.
pub type Unsent = Refused(reason: String) | NotNow(reason: String)

# A reply of the server: a status code, and the lines after it.
struct Reply do
  code: Int
  lines: List[String]
end

## Parses the URL of a mail server: \`smtp://user:password@mail.example.com:587\`, or with \`smtps://\` for TLS from the
## start. Special characters in the password are URL-encoded, as \`urls.encode\` does it. With
## \`smtp://localhost\` there is no TLS, as for a server that only displays mails during development.
pub fn from_url(url: String) Result[MailServer, String] do
  # The error message does not contain the password.
  wrong = "the address of a mail server looks like \`smtp://user:password@mail.example.com:587\`"
  parts = urls.parse(url) |> results.map_err(_ -> wrong)?
  is_tls = parts.scheme == "smtps"
  if not (is_tls or parts.scheme == "smtp") or not lists.contains(["", "/"], parts.path) or parts.query != [] or parts.host == "" do
    return Err(wrong)
  end
  security = match lists.contains(["localhost", "127.0.0.1", "::1"], parts.host) do
    _ when is_tls -> Tls
    true -> Unprotected
    false -> StartTls
  end
  port = parts.port |> options.unwrap_or(if is_tls do 465 else 587 end)
  Ok(MailServer(host: parts.host, port:, user: options.unwrap_or(parts.user, ""), password: options.unwrap_or(parts.password, ""), security:))
end

## Sends a mail. \`Ok\` means that the server has accepted it and is responsible for the delivery. If it refuses one of
## the recipients, nobody gets the mail.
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
  # The server has accepted the mail, so errors of \`QUIT\` do not matter.
  _ = write(connection, through, b"QUIT\\r\\n")
  Ok()
end

fn refused[A](result: Result[A, String]) Result[A, Unsent], do: results.map_err(result, reason -> Refused(reason))
fn not_now[A](result: Result[A, String]) Result[A, Unsent], do: results.map_err(result, reason -> NotNow(reason))

# Performs the handshake, and returns the extensions that the server supports.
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
    # A man in the middle could have removed it, so there is no fallback to an unencrypted connection.
    return Err(NotNow("#{through.host} does not offer TLS, and without it nothing is sent"))
  end
  ask(connection, through, "STARTTLS", 220)?
  secure(connection, through)?
  # The extensions announced before TLS are not trustworthy.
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
  # The replies of the server do not contain the password.
  if lists.contains(ways, "PLAIN") do
    ask(connection, through, "AUTH PLAIN #{base64("\\0#{through.user}\\0#{through.password}")}", 235)?
  elsif lists.contains(ways, "LOGIN") do
    ask(connection, through, "AUTH LOGIN", 334)?
    ask(connection, through, base64(through.user), 334)?
    ask(connection, through, base64(through.password), 235)?
  else
    return Err(NotNow("#{through.host} offers no way to log in that Eciton knows: PLAIN or LOGIN"))
  end
  Ok()
end

fn ask(connection: Address[OpenConnection], through: MailServer, line: String, wanted: Int) Result[Reply, Unsent] do
  write(connection, through, strings.bytes(line + "\\r\\n"))?
  hear(connection, through, strings.trim(line), wanted)
end

fn write(connection: Address[OpenConnection], through: MailServer, data: Bytes) Result[Void, Unsent] do
  # In pieces, as the timeout applies to each of them.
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
  # Not the whole line, as it can contain a secret.
  about = strings.split(line, " ")[0]
  what = match about do
    "MAIL" -> "the sender"
    "RCPT" -> regex.replace(line, r"^RCPT TO:<|>\\s*$", "")
    "DATA" or "." -> "the mail"
    "" -> "the connection"
    "EHLO" -> "the greeting"
    "STARTTLS" -> "TLS"
    _ -> "the log in"
  end
  reason = "#{through.host} refused #{what}: #{answer.code} #{lists.join(answer.lines, " ")}"
  # If the login is missing or wrong, the mail is not the reason.
  is_about_mail = lists.contains(["MAIL", "RCPT", "DATA", "."], about) and answer.code != 530
  Err(if is_about_mail and answer.code >= 500 do Refused(reason) else NotNow(reason) end)
end

# A reply ends with the first line that has no \`-\` after its status code.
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
    # Data that was not requested could come from a man in the middle, before TLS begins.
    Some(_) -> Err(NotNow("#{through.host} does not talk like a mail server"))
  end
end

## Encodes a mail as it is sent to the server, for example for an \`.eml\` file. Recipients in \`bcc\` are left out.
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
  # Everything is Base64, so no line is too long, and none can be mistaken for the end of the mail.
  "Content-Type: text/#{kind}; charset=utf-8\\r\\nContent-Transfer-Encoding: base64\\r\\n\\r\\n#{in_lines(strings.bytes(text))}"
end

fn several(kind: String, parts: List[String]) String do
  # In Base64, \`=\` only occurs at the end.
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
  # Old mail programs only support the first one.
  plain = regex.replace(name, r"[^ !\\x23-\\x5b\\x5d-\\x7e]", "_")
  names = "filename=\\"#{plain}\\"" + if plain == name do "" else ";\\r\\n filename*=UTF-8''#{urls.encode(name)}" end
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
  # Some of these headers contain addresses, which must not be split.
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

# Returns the contents of the last \`<...>\`, or the whole string.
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

# Encodes a string for a header, which only allows ASCII. Other characters go into encoded words of limited length.
fn encoded(text: String) String do
  text = clean(text)
  if is_plain(text) and strings.length(text) < 70 do
    return text
  end
  # Eleven characters have at most 44 bytes, and an encoded word may have 45.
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

  maps: `# Maps: immutable collections of key-value pairs, as hash tables that keep insertion order. \`put\` returns a new map.

## Creates a map from a list of key-value pairs.
##
## \`\`\`eciton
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

## Returns the number of entries, in constant time.
pub extern fn length[K, V](map: Map[K, V]) Int

## Returns \`true\` if \`map\` has no entries.
pub extern fn is_empty[K, V](map: Map[K, V]) Bool

## Returns the value for \`key\`, or \`None\` if the key does not exist. Takes constant time.
##
## \`\`\`eciton
## maps.get({"a": 1}, "b")  # => None
## \`\`\`
pub extern fn get[K, V](map: Map[K, V], key: K) Option[V]

## Returns \`map\` with \`value\` stored under \`key\`. An existing value is replaced.
##
## \`\`\`eciton
## maps.put({"a": 1}, "b", 2)  # => {"a": 1, "b": 2}
## \`\`\`
pub extern fn put[K, V](map: Map[K, V], key: K, value: V) Map[K, V]

## Returns \`map\` with the value for \`key\` replaced by the result of \`f\`, which gets the current value. If the
## key does not exist, \`first\` is stored.
##
## \`\`\`eciton
## {"tea": 1} |> maps.update("tea", 1, n -> n + 1)  # => {"tea": 2}
## {"tea": 1} |> maps.update("jam", 1, n -> n + 1)  # => {"tea": 1, "jam": 1}
## \`\`\`
pub fn update[K, V](map: Map[K, V], key: K, first: V, f: fn(V) V) Map[K, V] do
  match get(map, key) do
    # The first value is a placeholder meanwhile. So the old value is uniquely referenced, and a list or map in it
    # can be mutated in place.
    Some(value) -> put(put(map, key, first), key, f(value))
    None -> put(map, key, first)
  end
end

## Returns \`map\` without \`key\`.
##
## \`\`\`eciton
## maps.remove({"a": 1, "b": 2}, "a")  # => {"b": 2}
## \`\`\`
pub extern fn remove[K, V](map: Map[K, V], key: K) Map[K, V]

## Returns \`true\` if \`key\` exists in \`map\`. Takes constant time.
##
## \`\`\`eciton
## maps.has_key({"a": 1}, "a")  # => true
## \`\`\`
pub extern fn has_key[K, V](map: Map[K, V], key: K) Bool

## Returns all keys, in insertion order.
##
## \`\`\`eciton
## maps.keys({"a": 1, "b": 2})  # => ["a", "b"]
## \`\`\`
pub extern fn keys[K, V](map: Map[K, V]) List[K]

## Returns all values, in insertion order.
##
## \`\`\`eciton
## maps.values({"a": 1, "b": 2})  # => [1, 2]
## \`\`\`
pub extern fn values[K, V](map: Map[K, V]) List[V]

## Returns all entries as key-value tuples, in insertion order. \`maps.from\` is the inverse.
##
## \`\`\`eciton
## maps.entries({"a": 1, "b": 2})  # => [("a", 1), ("b", 2)]
## \`\`\`
pub fn entries[K, V](map: Map[K, V]) List[(K, V)], do: lists.zip(keys(map), values(map))

## Merges two maps. If a key is in both, the value of \`other\` wins.
##
## \`\`\`eciton
## maps.merge({"port": 80, "size": 1}, {"port": 8080})  # => {"port": 8080, "size": 1}
## \`\`\`
pub fn merge[K, V](map: Map[K, V], other: Map[K, V]) Map[K, V], do: add_from(entries(other), 0, map)

## Merges two maps. If a key is in both, \`f\` gets the value of \`map\` and that of \`other\`, and returns the one to store.
##
## \`\`\`eciton
## maps.merge({"tea": 1, "jam": 2}, {"tea": 5}, (a, b) -> a + b)  # => {"tea": 6, "jam": 2}
## \`\`\`
pub fn merge[K, V](map: Map[K, V], other: Map[K, V], f: fn(V, V) V) Map[K, V] do
  lists.reduce(entries(other), map, (all, (key, value)) -> update(all, key, value, old -> f(old, value)))
end

## Applies \`f\` to every value. The keys stay the same.
##
## \`\`\`eciton
## maps.map_values({"tea": 3, "jam": 5}, n -> n * 2)  # => {"tea": 6, "jam": 10}
## \`\`\`
pub fn map_values[K, V, W](map: Map[K, V], f: fn(V) W) Map[K, W], do: from(lists.zip(keys(map), lists.map(values(map), f)))

## Returns the entries for which \`f\` returns \`true\`. It is called with the key and the value.
##
## \`\`\`eciton
## maps.filter({"tea": 3, "jam": 0}, (_, n) -> n > 0)  # => {"tea": 3}
## \`\`\`
pub fn filter[K, V](map: Map[K, V], f: fn(K, V) Bool) Map[K, V] do
  from(lists.filter(entries(map), (key, value) -> f(key, value)))
end
`,

  math: `# Mathematical functions: conversion, rounding, comparison, powers and logarithms, trigonometry, and the bits of
# integers.
#
# \`\`\`eciton
# area = math.PI * math.pow(2.5, 2)
# math.format(area, 2)  # => "19.63"
# \`\`\`
#
# Arithmetic that is not defined, like \`math.sqrt(-1.0)\`, gives \`nan\`, and what is too large for a \`Float\` gives \`inf\`. For \`Int\` and
# \`Decimal\` both do not exist, and there it is a crash.

## The ratio of the circumference of a circle to its diameter.
pub PI = 3.141592653589793

## The base of the natural logarithm.
pub E = 2.718281828459045

## Converts a number to a \`Float\`.
##
## \`\`\`eciton
## math.to_float(3)  # => 3.0
## \`\`\`
pub extern fn to_float[A: Num](number: A) Float

## Converts a number to an \`Int\`, and truncates the fractional part.
##
## \`\`\`eciton
## math.to_int(2.7)  # => 2
## \`\`\`
pub extern fn to_int[A: Num](number: A) Int

## Rounds to the nearest integer. Halves are rounded up.
##
## \`\`\`eciton
## math.round(2.7)  # => 3
## \`\`\`
pub extern fn round[A: Num](number: A) Int

## Rounds to so many decimals, from 0 to 1000. Halves are rounded up. A \`Float\` is rounded by the digits that \`io.print\`
## shows, and for display \`math.format\` is better, as it keeps the zeros at the end.
##
## \`\`\`eciton
## math.round(2.675, 2)             # => 2.68
## math.round(Decimal("19.995"), 2)  # => 20.00
## \`\`\`
pub extern fn round[A: Num](number: A, decimals: Int) A

## Rounds down to an integer.
##
## \`\`\`eciton
## math.floor(-2.5)  # => -3
## \`\`\`
pub extern fn floor[A: Num](number: A) Int

## Rounds up to an integer.
##
## \`\`\`eciton
## math.ceil(2.1)  # => 3
## \`\`\`
pub extern fn ceil[A: Num](number: A) Int

## Returns the square root.
##
## \`\`\`eciton
## math.sqrt(9.0)  # => 3.0
## \`\`\`
pub extern fn sqrt(number: Float) Float

## Returns the absolute value.
##
## \`\`\`eciton
## math.abs(-3)  # => 3
## \`\`\`
pub extern fn abs[A: Num](number: A) A

## Returns the smaller of two values.
##
## \`\`\`eciton
## math.min(3, 5)  # => 3
## \`\`\`
pub extern fn min[A: Ord](a: A, b: A) A

## Returns the larger of two values.
##
## \`\`\`eciton
## math.max(3, 5)  # => 5
## \`\`\`
pub extern fn max[A: Ord](a: A, b: A) A

## Limits a number to the range from \`low\` to \`high\`, inclusive.
##
## \`\`\`eciton
## math.clamp(12, 0, 10)  # => 10
## \`\`\`
pub fn clamp[A: Ord](number: A, low: A, high: A) A do
  if low > high do
    panic("math.clamp needs a range, and #{low} is more than #{high}")
  end
  max(low, min(number, high))
end

## Returns the modulus, which has the sign of \`by\`. So it stays in the range from 0 to \`by\`, also for a negative
## \`number\`, unlike the remainder \`number % by\`.
##
## \`\`\`eciton
## math.mod(-1, 7)  # => 6
## -1 % 7           # => -1
## \`\`\`
pub fn mod[A: Num + Ord](number: A, by: A) A do
  rest = number % by
  zero = rest - rest
  if rest != zero and (rest < zero) != (by < zero) do
    rest + by
  else
    rest
  end
end

## Raises a number to a power. An \`Int\` or a \`Decimal\` takes an integer as exponent and the result is exact. A \`Float\`
## takes any exponent. The result of a \`Decimal\` has at most 10,000 digits.
##
## \`\`\`eciton
## math.pow(2, 10)             # => 1024
## math.pow(2.0, 0.5)          # => 1.4142135623730951
## math.pow(Decimal("1.05"), 2)  # => 1.1025
## \`\`\`
pub extern fn pow[A: Num](number: A, exponent: A) A

## Returns \`E\` raised to the power of \`number\`, the inverse of \`math.log\`.
pub extern fn exp(number: Float) Float

## Returns the natural logarithm.
##
## \`\`\`eciton
## math.log(math.E)  # => 1.0
## \`\`\`
pub extern fn log(number: Float) Float

## Returns the logarithm to base 2.
##
## \`\`\`eciton
## math.log2(1024.0)  # => 10.0
## \`\`\`
pub extern fn log2(number: Float) Float

## Returns the logarithm to base 10.
##
## \`\`\`eciton
## math.log10(1000.0)  # => 3.0
## \`\`\`
pub extern fn log10(number: Float) Float

## Returns the sine of an angle in radians.
##
## \`\`\`eciton
## math.sin(math.PI / 2)  # => 1.0
## \`\`\`
pub extern fn sin(angle: Float) Float

## Returns the cosine of an angle in radians.
pub extern fn cos(angle: Float) Float

## Returns the tangent of an angle in radians.
pub extern fn tan(angle: Float) Float

## Returns the angle in radians with this sine, from \`-PI / 2\` to \`PI / 2\`.
pub extern fn asin(number: Float) Float

## Returns the angle in radians with this cosine, from 0 to \`PI\`.
pub extern fn acos(number: Float) Float

## Returns the angle in radians with this tangent, from \`-PI / 2\` to \`PI / 2\`.
pub extern fn atan(number: Float) Float

## Returns the angle in radians from the x-axis to the point \`(x, y)\`, from \`-PI\` to \`PI\`. Note the order: \`y\`
## comes first, as in other languages.
##
## \`\`\`eciton
## math.atan2(1.0, -1.0) / math.PI  # => 0.75
## \`\`\`
pub extern fn atan2(y: Float, x: Float) Float

## Returns \`true\` if a number is \`nan\`, which is not equal to anything, not even to itself.
##
## \`\`\`eciton
## math.sqrt(-1.0) |> math.is_nan  # => true
## \`\`\`
pub fn is_nan(number: Float) Bool, do: number != number

## Formats a number with exactly so many decimals, from 0 to 1000. It is rounded like \`math.round\`.
##
## \`\`\`eciton
## math.format(3, 2)       # => "3.00"
## math.format(0.1267, 2)  # => "0.13"
## \`\`\`
pub extern fn format[A: Num](number: A, decimals: Int) String

## The same with \`group\` between groups of three digits, and \`point\` before the decimals.
##
## \`\`\`eciton
## math.format(1234567.891, 2, ",", ".")  # => "1,234,567.89"
## math.format(1500000, 0, ".", ",")      # => "1.500.000"
## \`\`\`
pub fn format[A: Num](number: A, decimals: Int, group: String, point: String) String do
  text = format(number, decimals)
  whole, part = strings.split_once(text, ".") |> options.unwrap_or((text, ""))
  # \`nan\` and \`inf\` are shorter than a group.
  sign, digits = if strings.starts_with(whole, "-") do ("-", strings.slice(whole, 1, strings.length(whole))) else ("", whole) end
  count = strings.length(digits)
  first = mod(count, 3)
  groups = strings.chars(strings.slice(digits, first, count)) |> lists.chunk(3) |> lists.map(three -> lists.join(three, ""))
  all = if first == 0 do groups else [strings.slice(digits, 0, first) | groups] end
  sign + lists.join(all, group) + (if part == "" do "" else point + part end)
end

## Writes an integer in another base, from 2 to 36, with small letters. \`strings.parse_int(text, base)\` is the inverse.
##
## \`\`\`eciton
## math.to_base(255, 16)  # => "ff"
## math.to_base(-5, 2)    # => "-101"
## \`\`\`
pub fn to_base(number: Int, base: Int) String do
  if base < 2 or base > 36 do
    panic("a base goes from 2 to 36, and not to #{base}")
  end
  if number < 0 do "-" + in_base(number, base, "") else in_base(number, base, "") end
end

# The rest of a negative number is negative too. To change the sign first would be too much for the smallest Int.
fn in_base(number: Int, base: Int, done: String) String do
  at = abs(number % base)
  all = strings.slice("0123456789abcdefghijklmnopqrstuvwxyz", at, at + 1) + done
  if number / base == 0 do all else in_base(number / base, base, all) end
end

## Returns the bits that are 1 in both integers.
##
## \`\`\`eciton
## math.bit_and(0b1100, 0b1010) |> math.to_base(2)  # => "1000"
## \`\`\`
pub extern fn bit_and[A: Num](a: A, b: A) A

## Returns the bits that are 1 in at least one of two integers.
##
## \`\`\`eciton
## math.bit_or(0b1100, 0b1010) |> math.to_base(2)  # => "1110"
## \`\`\`
pub extern fn bit_or[A: Num](a: A, b: A) A

## Returns the bits that are 1 in exactly one of two integers.
##
## \`\`\`eciton
## math.bit_xor(0b1100, 0b1010) |> math.to_base(2)  # => "110"
## \`\`\`
pub extern fn bit_xor[A: Num](a: A, b: A) A

## Inverts all bits of an integer.
##
## \`\`\`eciton
## math.bit_not(U8(0b1100))  # => 243
## \`\`\`
pub extern fn bit_not[A: Num](number: A) A

## Shifts the bits of an integer to the left. Bits that leave its width are lost, which is no overflow.
##
## \`\`\`eciton
## math.shift_left(1, 10)    # => 1024
## math.shift_left(U8(255), 4)  # => 240
## \`\`\`
pub extern fn shift_left[A: Num](number: A, by: Int) A

## Shifts the bits of an integer to the right. A negative number stays negative.
##
## \`\`\`eciton
## math.shift_right(1024, 3)  # => 128
## math.shift_right(-8, 1)    # => -4
## \`\`\`
pub extern fn shift_right[A: Num](number: A, by: Int) A

## Returns the number of bits that are 1.
##
## \`\`\`eciton
## math.bit_count(0b1011)  # => 3
## \`\`\`
pub extern fn bit_count[A: Num](number: A) Int
`,

  metrics: `# Metrics of a running program: counters for events, gauges for current values, and histograms for
# distributions, like durations.
#
# \`\`\`eciton
# metrics.count("orders")
# metrics.count("orders.items", 3, {"shop": "berlin"})
# metrics.gauge("temperature", 21.5)
# metrics.record("order.price", 12.5)
# \`\`\`
#
# Eciton itself records actors, messages, crashes, memory, and requests to and from other servers.
# With \`OTEL_EXPORTER_OTLP_ENDPOINT\` all metrics are exported to an OpenTelemetry collector once a
# minute, and \`metrics.text\` returns them for Prometheus.
#
# The last argument, a map or a struct, has the labels. Each combination of labels is a time series that takes memory,
# so keep their number low: use the kind of an order, and never its id. After 2,000 combinations, all others
# are counted together.

## Increments a counter by one.
pub fn count(name: String), do: add(no_labels(), name, 1)

## Increments a counter by \`amount\`. A counter never decreases.
pub fn count(name: String, amount: Int), do: add(no_labels(), name, amount)

## Increments a counter with labels, like \`{"kind": "new"}\`.
pub fn count[A](name: String, amount: Int, labels: A), do: add(labels, name, amount)

## Sets a gauge to its current value, which can go up and down.
pub fn gauge(name: String, value: Float), do: set(no_labels(), name, value)

## Sets a gauge with labels.
pub fn gauge[A](name: String, value: Float, labels: A), do: set(labels, name, value)

## Records a value in a histogram, which shows the distribution: how many values were
## up to 0.1, 0.2, 0.5, 1 and so on, from 0.001 to 10,000.
pub fn record(name: String, value: Float), do: keep(no_labels(), name, value)

## Records a value in a histogram with labels.
pub fn record[A](name: String, value: Float, labels: A), do: keep(labels, name, value)

## Calls a function, and records its duration in seconds.
pub fn time[A](name: String, work: fn() A) A, do: time(name, no_labels(), work)

## Calls a function, and records its duration in seconds, with labels.
pub fn time[A, B](name: String, labels: B, work: fn() A) A do
  start = clock()
  defer keep(labels, name, clock() - start)
  work()
end

## Returns all metrics in the text format of Prometheus. The program itself decides on the route, and on who may
## access it: \`fn route(Request(path: ["metrics"], ..)), do: http.text(metrics.text())\`.
pub extern fn text() String

extern fn add[A](labels: A, name: String, amount: Int)
extern fn set[A](labels: A, name: String, value: Float)
extern fn keep[A](labels: A, name: String, value: Float)
extern fn clock() Float

fn no_labels() Map[String, String], do: {}
`,

  openapi: `# Describes an HTTP API as OpenAPI 3.1, for people and for client generators. Every operation has
# examples, from which the schema is derived: the fields, their types, their rules from \`validations\`, and
# their \`##\` comments.
#
# \`\`\`eciton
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
# \`openapi.check\` sends the examples of every operation to the route, and reports where a response differs. So
# a test keeps the description correct.

import bytes
import http
import json
import lists
import maps
import options
import regex
import results
import strings
import urls

## The description of an API. \`servers\` are the URLs where it runs, and \`about\` is a description in Markdown.
pub struct Api do
  name: String
  version: String
  operations: List[Operation]
  about: String = ""
  servers: List[String] = []
  login: Option[Login] = None
end

## The authentication scheme: \`authorization: Bearer ...\`, or a secret in a cookie or a header with
## this name.
pub type Login = Bearer | InCookie(name: String) | InHeader(name: String)

## An operation of the API: a method and a path. \`does\` is a summary, and \`about\` a longer description. In the path,
## \`{id}\` is a parameter. The first of the answers is the expected response to the examples. Operations with the same
## \`group\` are listed together. An operation that \`is_open\` needs no authentication.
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

## A path parameter, a query parameter or a header. \`openapi.in_path\`, \`openapi.in_query\` and
## \`openapi.in_header\` create one.
pub struct Parameter do
  place: String
  name: String
  means: String
  example: Json
  schema: Json
end

## The body of a request, from \`openapi.takes_json\` or \`openapi.takes_form\`.
pub struct Body do
  kind: String
  text: String
  example: Json
  schema: Json
end

## A response: a status, its meaning, and the body.
pub struct Answer do
  status: Int
  means: String
  kind: String
  example: Json = Null
  schema: Json = Object({})
  fits: fn(String) Bool = _ -> true
end

# Returns the JSON schema of a type, with the types that it refers to.
extern fn schema[A](example: A) String

fn schema_of[A](example: A) Json, do: json.parse(schema(example)) |> results.unwrap

## Creates a path parameter: \`openapi.in_path("id", 7, "the number of the tea")\` for \`/teas/{id}\`.
pub fn in_path[A](name: String, example: A, means: String) Parameter do
  Parameter(place: "path", name:, means:, example: json.from(example), schema: schema_of(example))
end

## Creates a query parameter, which is optional.
pub fn in_query[A](name: String, example: A, means: String) Parameter do
  Parameter(place: "query", name:, means:, example: json.from(example), schema: schema_of(example))
end

## Creates a parameter for a request header, which is optional.
pub fn in_header[A](name: String, example: A, means: String) Parameter do
  Parameter(place: "header", name:, means:, example: json.from(example), schema: schema_of(example))
end

## Describes a request body in JSON, by an example.
pub fn takes_json[A](example: A) Option[Body] do
  Some(Body(kind: "application/json", text: json.write(example), example: json.from(example), schema: schema_of(example)))
end

## Describes the body of an HTML form, by an example.
pub fn takes_form[A](example: A) Option[Body] do
  fields = match json.from(example) do
    Object(fields) -> maps.entries(fields) |> lists.flat_map((name, value) -> match value do
      Null or Flag(false) -> []
      Flag(true) -> [(name, "on")]
      Array(items) -> lists.map(items, item -> (name, plain(item)))
      other -> [(name, plain(other))]
    end)
    _ -> []
  end
  text = urls.encode_query(fields)
  Some(Body(kind: "application/x-www-form-urlencoded", text:, example: json.from(example), schema: schema_of(example)))
end

## Describes a response in JSON, by an example: \`openapi.gives_json(200, "the user", ADA)\`.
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

## Describes a response in plain text.
pub fn gives_text(status: Int, means: String) Answer, do: gives_other(status, means, "text/plain")

## Describes a response with an HTML page.
pub fn gives_html(status: Int, means: String) Answer, do: gives_other(status, means, "text/html")

## Describes a response of any other content type, like \`image/png\`.
pub fn gives_other(status: Int, means: String, kind: String) Answer do
  Answer(status:, means:, kind:, schema: Object({"type": Text("string")}))
end

## Describes a response without a meaningful body, like a 204, or a 404 from \`http.status\`.
pub fn gives_nothing(status: Int, means: String) Answer, do: Answer(status:, means:, kind: "")

# Returns \`true\` if a JSON string can be decoded into the type of the example, and has exactly the same fields.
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

## Returns the OpenAPI document as JSON, for \`http.json\`.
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

## Calls the route for every operation, one after the other, with the examples of its parameters and its body. Each
## response has to match the first of its answers: the status, the content type, and in JSON exactly the fields of the
## example. Mismatches are returned as messages, so a test is \`assert.equal(openapi.check(API, route), [])\`. Test data
## for the examples has to exist before, like a user with that id, or a function around the route that logs in.
##
## Operations that the route supports but the description lacks are not detected, because only the route knows them.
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
  path = lists.reduce(pairs("path"), one.path, (path, (name, value)) -> strings.replace(path, "{#{name}}", urls.encode(value)))
  headers = maps.from([("host", "localhost")] + lists.map(pairs("header"), (name, value) -> (strings.lower(name), value)))
  kind = one.takes |> options.map(body -> body.kind) |> options.unwrap_or("")
  text = one.takes |> options.map(body -> body.text) |> options.unwrap_or("")
  http.Request(
    method: one.method,
    path: strings.split(path, "/") |> lists.filter(part -> part != "") |> lists.map(urls.decode),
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
    # The default content type of a server.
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

  options: `# Optional values: \`Some(value)\` or \`None\`. \`?\` returns early from a function with \`None\`.

## Returns \`true\` if \`option\` is \`Some\`.
##
## \`\`\`eciton
## options.is_some(Some(1))  # => true
## \`\`\`
pub fn is_some[A](option: Option[A]) Bool
pub fn is_some(Some(_)), do: true
pub fn is_some(None), do: false

## Returns \`true\` if \`option\` is \`None\`.
pub fn is_none[A](option: Option[A]) Bool
pub fn is_none(Some(_)), do: false
pub fn is_none(None), do: true

## Returns the value in \`Some\`. Crashes on \`None\`.
pub fn unwrap[A](option: Option[A]) A
pub fn unwrap(Some(value)), do: value
pub fn unwrap(None), do: panic("called unwrap on None")

## Returns the value in \`Some\`, or the default \`other\` on \`None\`.
##
## \`\`\`eciton
## options.unwrap_or(None, 3)  # => 3
## \`\`\`
pub fn unwrap_or[A](option: Option[A], other: A) A
pub fn unwrap_or(Some(value), _), do: value
pub fn unwrap_or(None, other), do: other

## Converts an \`Option\` to a \`Result\`: \`Some(value)\` to \`Ok(value)\`, and \`None\` to \`Err(error)\`.
##
## \`\`\`eciton
## strings.parse_int("x") |> options.ok_or("no number")  # => Err("no number")
## \`\`\`
pub fn ok_or[A, B](option: Option[A], error: B) Result[A, B]
pub fn ok_or(Some(value), _), do: Ok(value)
pub fn ok_or(None, error), do: Err(error)

## Applies \`f\` to the value in \`Some\`. \`None\` stays \`None\`.
##
## \`\`\`eciton
## Some(3) |> options.map(n -> n * 2)  # => Some(6)
## \`\`\`
pub fn map[A, B](option: Option[A], f: fn(A) B) Option[B]
pub fn map(Some(value), f), do: Some(f(value))
pub fn map(None, _), do: None

## Applies \`f\`, which returns an \`Option\` itself, to the value in \`Some\`. \`None\` stays \`None\`.
##
## \`\`\`eciton
## Some("3") |> options.then(strings.parse_int)  # => Some(3)
## \`\`\`
pub fn then[A, B](option: Option[A], f: fn(A) Option[B]) Option[B]
pub fn then(Some(value), f), do: f(value)
pub fn then(None, _), do: None

## Returns \`Some\` with all values, or \`None\` if at least one item is \`None\`.
##
## \`\`\`eciton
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

  paths: `# File paths as strings: their parts, and how they fit together. These functions only look at the text of a path
# and not at the disk, so they work for files that do not exist, and know nothing of symbolic links. A path
# has \`/\` between its parts, and one that starts with \`/\` is absolute.
#
# \`\`\`eciton
# "/srv/films" |> paths.join("alien.mp4")          # => "/srv/films/alien.mp4"
# "/srv/films/alien.mp4" |> paths.with_extension("txt") |> paths.name  # => "alien.txt"
# \`\`\`

import lists
import options
import regex
import strings
import system

## Joins two paths and normalizes the result. An absolute second path is appended too. For a path that comes
## from outside there is \`join_inside\`.
##
## \`\`\`eciton
## paths.join("films/new", "../old/a.mp4")  # => "films/old/a.mp4"
## \`\`\`
pub fn join(path: String, other: String) String do
  if path == "" do
    normalize(other)
  else
    normalize("#{path}/#{other}")
  end
end

## Joins a folder and a path that comes from outside, like the name of an upload. An absolute path, or one that
## leads out of the folder with \`..\`, is an \`Err\`. A symbolic link in the folder can still lead out: see \`files.resolve\`.
##
## \`\`\`eciton
## paths.join_inside("/srv/films", "new/a.mp4")   # => Ok("/srv/films/new/a.mp4")
## paths.join_inside("/srv/films", "../keys.pem") # => Err("../keys.pem leads out of the folder")
## \`\`\`
pub fn join_inside(folder: String, path: String) Result[String, String] do
  plain = normalize(path)
  if strings.contains(path, "\\0") do
    Err("a path cannot contain a zero byte")
  elsif is_absolute(path) do
    Err("#{path} is an absolute path")
  elsif leads_out(plain) do
    Err("#{path} leads out of the folder")
  else
    Ok(join(folder, plain))
  end
end

## Returns the path without \`.\`, \`..\` and \`/\` that it does not need. The empty path becomes \`.\`.
##
## \`\`\`eciton
## paths.normalize("a//b/./../c/")  # => "a/c"
## \`\`\`
pub fn normalize(path: String) String do
  is_rooted = is_absolute(path)
  text = strings.split(path, "/") |> lists.reduce([], (kept, part) -> add(kept, part, is_rooted)) |> lists.join("/")
  if is_rooted do
    "/" + text
  elsif text == "" do
    "."
  else
    text
  end
end

fn add(kept: List[String], part: String, is_rooted: Bool) List[String]
fn add(kept, "" or ".", _), do: kept
fn add(kept, "..", is_rooted) do
  match lists.last(kept) do
    Some(last) when last != ".." -> lists.take(kept, lists.length(kept) - 1)
    _ when is_rooted -> kept
    _ -> lists.append(kept, "..")
  end
end

fn add(kept, part, _), do: lists.append(kept, part)

## Returns the folder that contains the path. The parent of \`/\` is \`/\`.
##
## \`\`\`eciton
## paths.parent("films/a.mp4")  # => "films"
## paths.parent("a.mp4")        # => "."
## \`\`\`
pub fn parent(path: String) String, do: join(path, "..")

## Returns the last part of the path, or the empty string if there is none, as for \`/\`.
##
## \`\`\`eciton
## paths.name("films/a.mp4")  # => "a.mp4"
## \`\`\`
pub fn name(path: String) String do
  strings.split(path, "/") |> lists.filter(part -> part != "") |> lists.last |> options.unwrap_or("")
end

## Returns the name without its extension.
##
## \`\`\`eciton
## paths.stem("films/a.tar.gz")  # => "a.tar"
## \`\`\`
pub fn stem(path: String) String do
  match extension(path) do
    "" -> name(path)
    ending -> strings.slice(name(path), 0, strings.length(name(path)) - strings.length(ending) - 1)
  end
end

## Returns what follows the last dot of the name, or the empty string if there is no extension. The dot at the
## start of a hidden file is none.
##
## \`\`\`eciton
## paths.extension("films/a.mp4")  # => "mp4"
## paths.extension(".bashrc")      # => ""
## \`\`\`
pub fn extension(path: String) String do
  match strings.split(name(path), ".") |> lists.reverse do
    [_] or [_, ""] -> ""
    [ending | _] -> ending
    [] -> ""
  end
end

## Replaces the extension of the path, or adds one. An empty \`ending\` removes it. A path without a name, like \`/\` or
## \`..\`, stays as it is.
##
## \`\`\`eciton
## paths.with_extension("films/a.mp4", "srt")  # => "films/a.srt"
## \`\`\`
pub fn with_extension(path: String, ending: String) String do
  match name(path) do
    "" or "." or ".." -> path
    _ -> parent(path) |> join(if ending == "" do stem(path) else "#{stem(path)}.#{ending}" end)
  end
end

## Returns \`true\` if the path starts with \`/\`.
pub fn is_absolute(path: String) Bool, do: strings.starts_with(path, "/")

## Returns the path as an absolute one, starting from the current folder of the program.
pub fn absolute(path: String) String do
  if is_absolute(path) do normalize(path) else join(system.current_folder(), path) end
end

## Returns the path as seen from a folder, or \`None\` if that cannot be said: if only one of the two is absolute, or
## if \`folder\` starts with \`..\`.
##
## \`\`\`eciton
## paths.relative("/srv/films/a.mp4", "/srv")   # => Some("films/a.mp4")
## paths.relative("/srv/a.mp4", "/srv/films")   # => Some("../a.mp4")
## \`\`\`
pub fn relative(path: String, folder: String) Option[String] do
  if is_absolute(path) != is_absolute(folder) do
    return None
  end
  below(parts(path), parts(folder))
end

fn parts(path: String) List[String] do
  normalize(path) |> strings.split("/") |> lists.filter(part -> part != "" and part != ".")
end

fn below(path: List[String], folder: List[String]) Option[String]
fn below([a | path], [b | folder]) when a == b, do: below(path, folder)
fn below(path, folder) do
  if lists.contains(folder, "..") do
    None
  else
    Some(normalize(lists.join(lists.map(folder, _ -> "..") + path, "/")))
  end
end

## Returns \`true\` if the path is the folder or something in it. The disk is not asked, so links are not followed.
##
## \`\`\`eciton
## paths.is_inside("/srv/films/../keys.pem", "/srv/films")  # => false
## \`\`\`
pub fn is_inside(path: String, folder: String) Bool do
  match relative(path, folder) do
    Some(found) -> not leads_out(found)
    None -> false
  end
end

fn leads_out(plain: String) Bool, do: plain == ".." or strings.starts_with(plain, "../")

## Returns \`true\` if the whole path matches a pattern, as in a shell: \`*\` is any part of a name, \`?\` one character,
## \`[a-z]\` one of several, \`[!a-z]\` any other, \`{jpg,png}\` one of these texts, and \`**\` any number of folders. A
## backslash takes the special meaning away. Hidden names, which start with a dot, need a dot in the pattern too.
##
## \`\`\`eciton
## paths.matches("src/rt/heap.rs", "src/**/*.rs")   # => true
## paths.matches("src/rt/heap.rs", "src/*.{rs,py}") # => false
## \`\`\`
pub fn matches(path: String, pattern: String) Bool do
  if is_absolute(path) != is_absolute(pattern) do
    return false
  end
  fits(parts(path), lists.map(parts(pattern), in_regex), 0, 0, None)
end

## Returns \`true\` if a single name matches a pattern without \`/\`.
pub fn matches_name(name: String, pattern: String) Bool, do: fits_name(name, in_regex(pattern))

# After a \`**\` it is tried at each later place. Only the last one has to be: it can skip whatever one before it can.
fn fits(names: List[String], patterns: List[String], n: Int, p: Int, last: Option[(Int, Int)]) Bool do
  match (lists.get(names, n), lists.get(patterns, p), last) do
    (_, Some("**"), _) -> fits(names, patterns, n, p + 1, Some((n, p + 1)))
    (None, None, _) -> true
    (Some(name), Some(pattern), _) when fits_name(name, pattern) -> fits(names, patterns, n + 1, p + 1, last)
    (Some(_), _, Some((from, after))) when not is_hidden(names[from]) -> fits(names, patterns, from + 1, after, Some((from + 1, after)))
    _ -> false
  end
end

fn is_hidden(name: String) Bool, do: strings.starts_with(name, ".")

fn fits_name(name: String, pattern: String) Bool do
  (not is_hidden(name) or strings.starts_with(pattern, r"\\.")) and regex.matches(name, pattern)
end

fn in_regex(pattern: String) String
fn in_regex("**"), do: "**"
fn in_regex(pattern), do: translate(strings.chars(pattern), false, "")

fn translate(letters: List[String], in_braces: Bool, done: String) String
fn translate([], _, done), do: done
fn translate(["\\\\", letter | rest], in_braces, done), do: translate(rest, in_braces, done + regex.escape(letter))
fn translate(["*" | rest], in_braces, done), do: translate(rest, in_braces, done + r"[^/]*")
fn translate(["?" | rest], in_braces, done), do: translate(rest, in_braces, done + r"[^/]")
fn translate(["{" | rest], false, done) when lists.contains(rest, "}"), do: translate(rest, true, done + "(?:")
fn translate(["," | rest], true, done), do: translate(rest, true, done + "|")
fn translate(["}" | rest], true, done), do: translate(rest, false, done + ")")
fn translate(["[", "!" | rest], in_braces, done) when lists.contains(rest, "]"), do: one_of(rest, in_braces, done + "[^/")
fn translate(["[" | rest], in_braces, done) when lists.contains(rest, "]"), do: one_of(rest, in_braces, done + "[")
fn translate([letter | rest], in_braces, done), do: translate(rest, in_braces, done + regex.escape(letter))

fn one_of(letters: List[String], in_braces: Bool, done: String) String
fn one_of(["]" | rest], in_braces, done), do: translate(rest, in_braces, done + "]")
fn one_of(["-" | rest], in_braces, done), do: one_of(rest, in_braces, done + "-")
fn one_of([letter | rest], in_braces, done), do: one_of(rest, in_braces, done + regex.escape(letter))
fn one_of([], _, done), do: done
`,

  processes: `# Runs other programs. The arguments are a list and no shell reads them, so a file name with spaces, quotes or \`;\` in it is
# only a file name.
#
# \`\`\`eciton
# processes.output("echo", ["two words"])  # => Ok("two words")
# \`\`\`
#
# \`processes.output\` is for what a program writes, \`processes.run\` also returns the exit code, and \`processes.start\` sends
# the output to an actor while the program still runs. A program ends along with the actor that waits for it or
# receives its output, however that ends, and so does everything that it started in the background.

import actors
import bytes
import lists
import results
import strings
import tasks
import time

## What to run, and how.
pub struct Command do
  ## A name that is looked up in the variable \`PATH\`, or a path with a \`/\`.
  program: String
  args: List[String] = []
  ## Its current folder. The default is that of this program.
  folder: Option[String] = None
  ## Environment variables, in addition to those of this program.
  variables: Map[String, String] = {}
  ## If this is \`false\`, it only gets \`variables\`. Without a \`PATH\` in there, \`program\` is best a path.
  inherits: Bool = true
  ## What it reads from its standard input.
  input: Bytes = b""
  ## With \`processes.start\`, keeps the standard input open for \`call Input on process\`.
  takes_input: Bool = false
  ## The timeout in milliseconds, after which it is killed. The default is none.
  timeout: Option[Int] = None
  ## The limit for each of the two outputs in bytes, for \`processes.run\` and \`processes.output\`.
  most: Int = 100_000_000
end

## The outcome of a program that has ended.
pub struct Finished do
  ## The exit code: 0 means success. If a signal ended it, this is 128 plus the number of the signal.
  code: Int
  ## What it wrote to its standard output.
  output: Bytes
  ## What it wrote to its standard error.
  errors: Bytes
end

## Runs a program to its end, and returns its output and its exit code. An \`Err\` means that it could not be started, took
## longer than its timeout, or wrote too much. An exit code other than 0 is no \`Err\`.
##
## \`\`\`eciton
## done = processes.run("sh", ["-c", "echo hello; exit 3"])?
## done.code    # => 3
## done.output  # => b"hello\\n"
## \`\`\`
pub fn run(program: String, args: List[String]) Result[Finished, String], do: run(Command(program:, args:))

## Runs a command, with a folder, variables, input or a timeout.
##
## \`\`\`eciton
## sort = processes.Command(program: "sort", input: b"b\\na\\n", timeout: Some(60_000))
## processes.run(sort)?.output  # => b"a\\nb\\n"
## \`\`\`
pub fn run(command: Command) Result[Finished, String] do
  collector = spawn Collector(command, opener())
  match start(command with (timeout: None, takes_input: false), _ -> collector) do
    Ok(_) -> call Outcome on collector within time.infinity
    Err(why) -> do
      cast Close on collector
      Err(why)
    end
  end
end

## Runs a program and returns its standard output as a string, without whitespace at the end. An exit code other than 0 is
## an \`Err\` with what it wrote to its standard error.
##
## \`\`\`eciton
## processes.output("sh", ["-c", "echo no >&2; exit 1"])  # => Err("sh ended with exit code 1: no")
## \`\`\`
pub fn output(program: String, args: List[String]) Result[String, String], do: output(Command(program:, args:))

## Runs a command and returns its output as a string.
pub fn output(command: Command) Result[String, String] do
  done = run(command)?
  if done.code == 0 do
    text = strings.from_bytes(done.output) |> results.map_err(why -> "the output of #{command.program}: #{why}")?
    return Ok(strings.trim_end(text))
  end
  errors = strings.from_bytes(done.errors) |> results.unwrap_or("") |> strings.trim
  # The reason mostly stands at the end.
  length = strings.length(errors)
  said = if length > 2000 do "…" + strings.slice(errors, length - 2000, length) else errors end
  Err("#{command.program} ended with exit code #{done.code}#{if said == "" do "" else ": " + said end}")
end

## Runs a program that uses the terminal of this one, like an editor, and returns its exit code. It reads the same
## standard input, and its output appears at once. Ctrl-C reaches both programs. Of a \`Command\`, \`input\`, \`timeout\`
## and \`most\` do not apply.
pub fn attach(program: String, args: List[String]) Result[Int, String], do: attach(Command(program:, args:))
pub extern fn attach(command: Command) Result[Int, String]

## The program has an actor for each process that it starts, which implements this protocol to receive its output.
pub protocol Receiver do
  ## Bytes from its standard output, in pieces of any size.
  on Output(data: Bytes)
  ## Bytes from its standard error.
  on Errors(data: Bytes)
  ## It has ended, with this exit code. This is the last message.
  on Exit(code: Int)
end

## Starts a program and returns its actor. \`start\` returns the actor that receives the output. If that one ends, the program
## is killed. While it is still handling a message, nothing more is read, so a program that writes too fast has to
## wait.
##
## \`\`\`eciton
## actor Prints do
##   on Output(data: Bytes), do: io.print(bytes.length(data))
##   on Errors(_: Bytes), do: None
##   on Exit(code: Int) do
##     io.print("exit code", code)
##     stop
##   end
## end
##
## fn main() do
##   build = processes.Command(program: "make", folder: Some("site"))
##   match processes.start(build, _ -> spawn Prints()) do
##     Ok(process) -> cast Stop(5_000) on process after 60_000
##     Err(why) -> io.print(why)
##   end
## end
## \`\`\`
pub fn start(command: Command, start: fn(Address[Process]) Address[Receiver]) Result[Address[Process], String] do
  number = launch(command)?
  process = spawn Process(Handle(number:), command, start)
  # Until here it would have ended with the caller. It may be over by now, so nobody asks the actor for anything.
  hand_over(number)
  Ok(process)
end

# Private to this module, so only this module can start a Process.
struct Handle do
  number: Int
end

type Heard =
  | FromOutput(data: Bytes)
  | FromErrors(data: Bytes)
  | Ended(code: Int)

extern fn launch(command: Command) Result[Int, String]
extern fn hand_over(number: Int)
extern fn own(number: Int)
extern fn next_heard(number: Int) Option[Heard]
extern fn signal(number: Int, signal: Int)
extern fn id(number: Int) Int
extern fn take_input(number: Int) Int
extern fn push(handle: Int, data: Bytes) Result[Void, String]
# Like \`monitor\`, but if the owner is gone already, \`Down\` comes at once instead of a crash.
extern fn watch(owner: Address)
extern fn with_receipt()
extern fn opener() Address

## A running program. It ends after \`Exit\` was sent.
pub actor Process(handle: Handle, command: Command, start: fn(Address[Process]) Address[Receiver]) do
  state owner: Address[Receiver] = begin(handle.number, command, start, self)
  state input: Option[Address[Input]] = None

  ## Returns the process ID.
  on Id Int, do: id(handle.number)

  ## Returns the actor for the standard input of the program. The command needs \`takes_input: true\`.
  on Input Address[Input] do
    found = options_or(input, () -> spawn Input(handle, command.input, self))
    reply found with (input: Some(found))
  end

  ## Asks the program to end, with the signal SIGTERM. If it still runs after \`patience\` milliseconds, it is killed.
  on Stop(patience: Int) do
    signal(handle.number, 15)
    cast Kill on self after patience
  end

  ## Ends the program at once, with the signal SIGKILL.
  on Kill, do: signal(handle.number, 9)

  ## Sends a signal to the program and everything that it started, like 1 for SIGHUP.
  on Signal(number: Int), do: signal(handle.number, number)

  # There may be something to read, it may have ended, or the owner has processed the last message.
  on Ready() do
    match next_heard(handle.number) do
      Some(FromOutput(data)) -> do
        with_receipt()
        cast Output(data) on owner
      end
      Some(FromErrors(data)) -> do
        with_receipt()
        cast Errors(data) on owner
      end
      Some(Ended(code)) -> do
        cast Exit(code) on owner
        stop
      end
      None -> None
    end
  end

  on Down(_, _), do: stop
end

fn options_or[A](option: Option[A], other: fn() A) A
fn options_or(Some(value), _), do: value
fn options_or(None, other), do: other()

fn begin(number: Int, command: Command, start: fn(Address[Process]) Address[Receiver], process: Address[Process]) Address[Receiver] do
  own(number)
  owner = start(process)
  watch(owner)
  if command.input != b"" and not command.takes_input do
    # It belongs to this actor, so it ends along with it, even if nobody ever reads that.
    tasks.async(() -> give(take_input(number), command.input))
  end
  match command.timeout do
    Some(limit) -> cast Kill on process after limit
    None -> None
  end
  cast Ready() on process
  owner
end

# The program can have ended before anybody took its input.
fn give(handle: Int, data: Bytes) Result[Void, String], do: if handle < 0 do Err("the program has ended") else push(handle, data) end

## The standard input of a running program.
pub actor Input(handle: Handle, first: Bytes, process: Address[Process]) do
  state number: Int = take_input(handle.number)

  on Start do
    watch(process)
    # A program that does not want its input is no error here: whoever writes more hears it.
    _ = give(number, first)
  end

  ## Writes bytes. When the reply comes, the program has read them, or the operating system keeps them for it. If it
  ## reads more slowly, the caller waits. After its end this is an \`Err\`.
  on Write(data: Bytes) Result[Void, String], do: give(number, data)

  ## Closes the input, so the program reads its end.
  on Close, do: stop

  on Down(_, _), do: stop
end

# What \`run\` waits for. When it ends, so does the program.
actor Collector(command: Command, owner: Address) do
  state output: List[Bytes] = []
  state errors: List[Bytes] = []
  state sizes: (Int, Int) = (0, 0)
  state outcome: Option[Result[Finished, String]] = None
  state caller: Option[Caller[Result[Finished, String]]] = None

  on Start do
    watch(owner)
    match command.timeout do
      Some(limit) -> cast End(Err("#{command.program} took longer than #{limit} ms")) on self after limit
      None -> None
    end
  end

  on Outcome Result[Finished, String] from who do
    match outcome do
      Some(found) -> do
        actors.reply(who, found)
        stop
      end
      None -> next with (caller: Some(who))
    end
  end

  on Output(data: Bytes) do
    size = sizes[0] + bytes.length(data)
    if size > command.most do
      cast End(Err("#{command.program} wrote more than #{command.most} bytes")) on self
    else
      next with (output: lists.append(output, data), sizes: (size, sizes[1]))
    end
  end

  on Errors(data: Bytes) do
    size = sizes[1] + bytes.length(data)
    if size > command.most do
      cast End(Err("#{command.program} wrote more than #{command.most} bytes to its standard error")) on self
    else
      next with (errors: lists.append(errors, data), sizes: (sizes[0], size))
    end
  end

  on Exit(code: Int), do: cast End(Ok(Finished(code:, output: bytes.join(output), errors: bytes.join(errors)))) on self

  # Whatever comes first counts.
  on End(found: Result[Finished, String]) do
    match (caller, outcome) do
      (Some(who), _) -> do
        actors.reply(who, found)
        stop
      end
      (None, None) -> next with (outcome: Some(found))
      _ -> None
    end
  end

  on Close, do: stop
  on Down(_, _), do: stop
end
`,

  queues: `# Priority queues: immutable collections that return the item with the smallest priority first, as a binary heap. For what is
# due next, for the shortest path, or for the best of many.
#
# \`\`\`eciton
# queue = queues.new() |> queues.put(5, "sweep") |> queues.put(1, "open the shop") |> queues.put(5, "count the cups")
# queues.first(queue)                      # => Some("open the shop")
# queues.to_list(queue)                    # => ["open the shop", "sweep", "count the cups"]
# \`\`\`
#
# Priorities are numbers, strings or tuples of them. For the largest one first, use the negative number. A queue without
# priorities needs no module: append to a list, and take \`[first | rest]\` from it.

import lists
import math
import options

## A queue of items of the type \`A\`, with priorities of the type \`P\`.
pub struct PriorityQueue[P, A] do
  # A binary heap: the item at \`i\` comes before those at \`2 * i + 1\` and \`2 * i + 2\`. Of equal priorities the smaller number goes first.
  heap: List[(P, Int, A)] = []
  added: Int = 0
end

## Returns an empty queue.
pub fn new[P, A]() PriorityQueue[P, A], do: PriorityQueue()

## Returns the number of items, in constant time.
pub fn length[P, A](queue: PriorityQueue[P, A]) Int, do: lists.length(queue.heap)

## Returns \`true\` if \`queue\` has no items.
pub fn is_empty[P, A](queue: PriorityQueue[P, A]) Bool, do: queue.heap == []

## Returns \`queue\` with \`item\` in it, in logarithmic time. Items with the same priority keep the order in which they were added.
pub fn put[P: Ord, A](queue: PriorityQueue[P, A], priority: P, item: A) PriorityQueue[P, A]
pub fn put(PriorityQueue(heap:, added:), priority, item) do
  entry = (priority, added, item)
  PriorityQueue(heap: up(lists.append(heap, entry), lists.length(heap), entry), added: added + 1)
end

## Returns the item with the smallest priority, or \`None\` if \`queue\` is empty. Takes constant time.
pub fn first[P, A](queue: PriorityQueue[P, A]) Option[A], do: lists.first(queue.heap) |> options.map(entry -> entry[2])

## Returns the smallest priority, or \`None\` if \`queue\` is empty.
pub fn first_priority[P, A](queue: PriorityQueue[P, A]) Option[P], do: lists.first(queue.heap) |> options.map(entry -> entry[0])

## Removes the item with the smallest priority, in logarithmic time. Returns it and the rest of the queue, or \`None\` if it is empty.
##
## \`\`\`eciton
## match queues.new() |> queues.put(2, "b") |> queues.put(1, "a") |> queues.pop do
##   Some((item, rest)) -> io.print(item, queues.length(rest))      # => a 1
##   None -> io.print("empty")
## end
## \`\`\`
pub fn pop[P: Ord, A](queue: PriorityQueue[P, A]) Option[(A, PriorityQueue[P, A])]
pub fn pop(PriorityQueue(heap:, added:)) do
  _, _, item = lists.first(heap)?
  last = heap[lists.length(heap) - 1]
  rest = lists.take(heap, lists.length(heap) - 1)
  Some((item, PriorityQueue(heap: if rest == [] do rest else down(rest, 0, last) end, added:)))
end

## Returns all items, in the order in which \`queues.pop\` would return them.
pub fn to_list[P: Ord, A](queue: PriorityQueue[P, A]) List[A] do
  queue.heap |> lists.sort_by((priority, number, _) -> (priority, number)) |> lists.map((_, _, item) -> item)
end

fn is_before[P: Ord, A](a: (P, Int, A), b: (P, Int, A)) Bool, do: a[0] < b[0] or not (b[0] < a[0]) and a[1] < b[1]

# Moves an entry from \`i\` towards the start, past all that come after it.
fn up[P: Ord, A](heap: List[(P, Int, A)], i: Int, entry: (P, Int, A)) List[(P, Int, A)] do
  above = (i - 1) / 2
  if i > 0 and is_before(entry, heap[above]) do
    up(lists.put(heap, i, heap[above]), above, entry)
  else
    lists.put(heap, i, entry)
  end
end

# Moves an entry from \`i\` towards the end, past all that come before it.
fn down[P: Ord, A](heap: List[(P, Int, A)], i: Int, entry: (P, Int, A)) List[(P, Int, A)] do
  left = 2 * i + 1
  if left >= lists.length(heap) do
    return lists.put(heap, i, entry)
  end
  right = math.min(left + 1, lists.length(heap) - 1)
  below = if is_before(heap[right], heap[left]) do right else left end
  if is_before(heap[below], entry) do
    down(lists.put(heap, i, heap[below]), below, entry)
  else
    lists.put(heap, i, entry)
  end
end
`,

  random: `# Random values. They come from the operating system and are cryptographically secure, so they are suitable for
# passwords and tokens too. Only those that begin with \`next_\` can be repeated, from a \`seed\`.

import crypto
import lists
import math
import strings

## Returns a random integer between \`from\` and \`to\`, inclusive: \`random.int(1, 6)\`.
pub extern fn int(from: Int, to: Int) Int

## Returns a random number from 0.0 up to 1.0, exclusive.
pub extern fn float() Float

## Returns \`length\` random bytes: \`random.bytes(16) |> bytes.to_hex\` creates a token.
pub extern fn bytes(length: Int) Bytes

## Returns a random item of \`list\`, or \`None\` if it is empty.
pub fn pick[A](list: List[A]) Option[A] do
  if lists.is_empty(list) do
    None
  else
    lists.get(list, int(0, lists.length(list) - 1))
  end
end

## Returns the items of \`list\` in random order.
pub fn shuffle[A](list: List[A]) List[A] do
  list
    |> lists.map(item -> (float(), item))
    |> lists.sort_by(placed -> placed[0])
    |> lists.map(placed -> placed[1])
end

## The state of a generator whose values can be repeated: the same seed always gives the same ones, on every machine and in
## every version. It is for tests, games and simulations, and not for secrets, because who sees some values can work out the
## next ones.
##
## \`\`\`eciton
## start = random.seed(42)
## dice, later = random.next_int(start, 1, 6)
## #| assert.equal(random.next_int(random.seed(42), 1, 6)[0], dice)
## coin, _ = random.next_int(later, 0, 1)
## #| assert.is_true(coin < 2)
## \`\`\`
pub struct Seed do
  a: Int
  b: Int
  c: Int
  d: Int
end

## Returns the start of a generator. Every number gives other values.
pub fn seed(number: Int) Seed do
  match strings.bytes("#{number}") |> crypto.sha256 do
    <<a: U32, b: U32, c: U32, d: U32 | _>> -> Seed(a: math.to_int(a), b: math.to_int(b), c: math.to_int(c), d: math.to_int(d))
    _ -> panic("a hash has 32 bytes")
  end
end

FULL = 4_294_967_295

fn turn(n: Int, by: Int) Int, do: math.bit_and(math.shift_left(n, by), FULL) + math.shift_right(n, 32 - by)

# 32 bits, with xoshiro128++ of Blackman and Vigna.
fn step(seed: Seed) (Int, Seed) do
  Seed(a:, b:, c:, d:) = seed
  sum = math.bit_and(turn(math.bit_and(a + d, FULL), 7) + a, FULL)
  moved = math.bit_and(math.shift_left(b, 9), FULL)
  c = math.bit_xor(c, a)
  d = math.bit_xor(d, b)
  (sum, Seed(a: math.bit_xor(a, d), b: math.bit_xor(b, c), c: math.bit_xor(c, moved), d: turn(d, 11)))
end

fn two(seed: Seed) (Int, Int, Seed) do
  one, later = step(seed)
  other, later = step(later)
  (one, other, later)
end

MOST = 4_611_686_018_427_387_904

## Returns an integer between \`from\` and \`to\`, inclusive, and the seed for the next value.
##
## \`\`\`eciton
## random.next_int(random.seed(1), 1, 100)[0]  # => 40
## \`\`\`
pub fn next_int(seed: Seed, from: Int, to: Int) (Int, Seed) do
  if from > to do
    panic("there is no number from #{from} to #{to}")
  end
  below(seed, from, to - from + 1)
end

fn below(seed: Seed, from: Int, size: Int) (Int, Seed) do
  if size > MOST do
    panic("there can be at most #{MOST} numbers to choose from")
  end
  one, other, later = two(seed)
  number = math.shift_right(one, 1) * 2_147_483_648 + math.shift_right(other, 1)
  # The last ones would make the small numbers a bit more likely.
  if number >= MOST - MOST % size do below(later, from, size) else (from + number % size, later) end
end

## Returns a number from 0.0 up to 1.0, exclusive, and the seed for the next value.
pub fn next_float(seed: Seed) (Float, Seed) do
  one, other, later = two(seed)
  (math.to_float(math.shift_right(one, 5) * 67_108_864 + math.shift_right(other, 6)) / 9_007_199_254_740_992.0, later)
end

## Returns the items of \`list\` in another order, and the seed for the next value.
pub fn next_shuffle[A](seed: Seed, list: List[A]) (List[A], Seed) do
  lists.reduce(lists.reverse(1..lists.length(list) - 1), (list, seed), (so_far, last) -> do
    list, seed = so_far
    at, seed = next_int(seed, 0, last)
    item = list[at]
    (lists.put(list, at, list[last]) |> lists.put(last, item), seed)
  end)
end
`,

  reflection: `# Reflection: inspects the types of a program at runtime: their fields, their annotations, and
# their documentation comments. For libraries that work with any type.
#
# \`\`\`eciton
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
# A type is passed by its name. A function that takes a type has a parameter \`Type[A]\`. A single field is
# written \`User.name\`, and is a \`FieldOf[User, String]\`.

import json

# Private to this module, so it always refers to an existing part of the program.
newtype Place = Int

## A field of a type. \`kind\` is its type as written in source code, like \`Option[Int]\`. \`default\`
## is its default value as a string, unless that is computed each time.
pub struct Field do
  place: Place
  name: String
  kind: String
  default: Option[String]
  docs: String
end

## A typed reference to a field of the struct \`A\` with values of type \`B\`: \`User.age\`, or \`users.User.age\` with a module.
## A field that is an \`Option[Int]\` is a \`FieldOf[User, Int]\` too, and \`kind\` says that it is optional. So a
## library can take a field and a value for it, and a type mismatch is a compile-time
## error.
##
## \`\`\`eciton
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
## \`reflection.note\` accepts it like a \`Field\`.
pub struct FieldOf[A, B] do
  place: Place
  name: String
  kind: String
  default: Option[String]
  docs: String
end

## A variant of a type. A struct has one.
pub struct Variant do
  place: Place
  name: String
  docs: String
  fields: List[Field]
end

## Returns the name of a type, as written in source code.
pub extern fn name[A](of: Type[A]) String

## Returns the \`##\` documentation comment of a type.
pub extern fn docs[A](of: Type[A]) String

## Returns the fields of a struct, in declaration order. For a type with several variants, use \`variants\`.
pub extern fn fields[A](of: Type[A]) List[Field]

## Returns the variants of a type, in declaration order.
pub extern fn variants[A](of: Type[A]) List[Variant]

## Returns the arguments of an annotation on a field, a variant or a type: \`reflection.note(field, Column)\`.
## With one parameter it is that value, and with several a tuple of them, so this one returns an
## \`Option[(String, Int)]\` for \`annotation Column(name: String, width: Int)\`. It is \`None\` if
## the annotation is missing.
pub extern fn note[A, B](of: A, annotation: B) Option[Void]

## Creates a value from a map of its fields, and checks their types, as \`json.read\` does. The
## names are those in the source code, and not those of \`@json.Name\`.
pub extern fn build[A](of: Type[A], fields: Map[String, Json]) Result[A, String]
`,

  regex: `# Regular expressions. A pattern is written as \`r"..."\`, where a
# backslash needs no escaping. A literal pattern is checked at compile time.
#
# \`\`\`eciton
# regex.contains("order 66", r"\\d+")                  # => true
# regex.replace("2026-12-24", r"(\\d+)-(\\d+)-(\\d+)", "$3.$2.$1")  # => "24.12.2026"
# \`\`\`
#
# | Pattern | Matches |
# | --- | --- |
# | \`abc\` | these characters |
# | \`.\` | any character except a line break |
# | \`[a-z_]\`, \`[^a-z]\` | a character class, and a negated one |
# | \`\\d\` \`\\w\` \`\\s\` | an ASCII digit, an ASCII letter, digit or \`_\`, and whitespace. \`\\D\` \`\\W\` \`\\S\` are all others |
# | \`\\p{L}\` \`\\p{Lu}\` \`\\p{Ll}\` \`\\p{N}\` | Unicode classes: letters, upper case, lower case and numbers of any language |
# | \`a*\` \`a+\` \`a?\` \`a{2,5}\` | quantifiers: zero or more, one or more, zero or one, from 2 to 5 |
# | \`a*?\` | a lazy quantifier: as few as possible, and so for the others |
# | \`a\\|b\` | alternation: one or the other |
# | \`(a)\`, \`(?<name>a)\`, \`(?:a)\` | a capturing group, a named group, and a non-capturing group |
# | \`^\` \`$\` \`\\b\` | the start and the end of the string, and a word boundary |
# | \`(?i)\` \`(?m)\` \`(?s)\` | flags: ignore case, \`^\` and \`$\` match at line breaks, \`.\` matches line breaks too |
#
# Matching takes linear time in the length of the string, whatever the pattern, so there is no catastrophic backtracking
# (ReDoS). Backreferences like \`\\1\` and lookahead like \`(?=...)\` would need more, and do not exist. An invalid
# pattern is a crash, so validate one from user input with \`regex.check\` first.

import lists
import strings

## A match. \`groups\` are the captures, in the order of their \`(\`, and \`None\` if
## a group did not take part in the match. Named groups that did are in \`names\` too.
pub struct Match do
  text: String
  groups: List[Option[String]] = []
  names: Map[String, String] = {}
end

## Returns \`true\` if \`pattern\` matches the whole string.
##
## \`\`\`eciton
## regex.matches("ada_1", r"\\w+")  # => true
## regex.matches("ada 1", r"\\w+")  # => false
## \`\`\`
pub extern fn matches(text: String, pattern: String) Bool

## Returns \`true\` if \`pattern\` matches anywhere in the string.
pub extern fn contains(text: String, pattern: String) Bool

## Returns the first match, or \`None\` if there is none.
##
## \`\`\`eciton
## month = match regex.find("on 2026-12-24", r"(\\d+)-(\\d+)") do
##   Some(regex.Match(groups: [Some(year), Some(month)], ..)) -> "#{month}/#{year}"
##   _ -> "no date"
## end
## month  # => "12/2026"
## \`\`\`
pub extern fn find(text: String, pattern: String) Option[Match]

## Returns all matches that do not overlap, from left to right.
##
## \`\`\`eciton
## regex.find_all("1 and 22", r"\\d+") |> lists.map(m -> m.text)  # => ["1", "22"]
## \`\`\`
pub extern fn find_all(text: String, pattern: String) List[Match]

## Replaces every match with \`by\`, in which \`$1\` is the first group,
## \`\${name}\` a named group, \`$0\` the whole match, and \`$$\` a literal dollar sign.
pub extern fn replace(text: String, pattern: String, by: String) String

extern fn parts(text: String, pattern: String) (List[(String, Match)], String)

## Replaces every match with the string that \`f\` returns for it.
##
## \`\`\`eciton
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

## Splits a string at every match.
##
## \`\`\`eciton
## regex.split("a, b;c", r"[,;]\\s*")  # => ["a", "b", "c"]
## \`\`\`
pub extern fn split(text: String, pattern: String) List[String]

## Escapes a string, so that it matches literally inside of a pattern: \`"^" + regex.escape(name)\`.
pub extern fn escape(text: String) String

## Checks if a string is a valid pattern. An \`Err\` says what is wrong with it, and where.
##
## \`\`\`eciton
## regex.check("a(b")  # => Err("\`a(b\` is no pattern, at character 2: this group has no \`)\`")
## \`\`\`
pub extern fn check(text: String) Result[Void, String]
`,

  results: `# Error handling with \`Ok(value)\` or \`Err(error)\`. \`?\` propagates the error: it returns early from a function.

## Returns \`true\` if \`result\` is \`Ok\`.
##
## \`\`\`eciton
## json.parse("[1]") |> results.is_ok  # => true
## \`\`\`
pub fn is_ok[A, B](result: Result[A, B]) Bool
pub fn is_ok(Ok(_)), do: true
pub fn is_ok(Err(_)), do: false

## Returns \`true\` if \`result\` is \`Err\`.
pub fn is_err[A, B](result: Result[A, B]) Bool
pub fn is_err(Ok(_)), do: false
pub fn is_err(Err(_)), do: true

## Returns the value in \`Ok\`. Crashes on \`Err\`.
pub fn unwrap[A, B](result: Result[A, B]) A
pub fn unwrap(Ok(value)), do: value
pub fn unwrap(other), do: panic("called unwrap on #{other}")

## Returns the value in \`Ok\`, or the default \`other\` on \`Err\`.
##
## \`\`\`eciton
## files.read("not there") |> results.unwrap_or("")  # => ""
## \`\`\`
pub fn unwrap_or[A, B](result: Result[A, B], other: A) A
pub fn unwrap_or(Ok(value), _), do: value
pub fn unwrap_or(Err(_), other), do: other

## Returns the error in \`Err\`. Crashes on \`Ok\`.
pub fn unwrap_err[A, B](result: Result[A, B]) B
pub fn unwrap_err(Err(error)), do: error
pub fn unwrap_err(other), do: panic("called unwrap_err on #{other}")

## Applies \`f\` to the value in \`Ok\`. An \`Err\` stays as it is.
##
## \`\`\`eciton
## strings.from_bytes(b"tea") |> results.map(strings.upper)  # => Ok("TEA")
## \`\`\`
pub fn map[A, B, V](result: Result[A, B], f: fn(A) V) Result[V, B]
pub fn map(Ok(value), f), do: Ok(f(value))
pub fn map(Err(error), _), do: Err(error)

## Applies \`f\`, which returns a \`Result\` itself, to the value in \`Ok\`. The first \`Err\` is the result.
##
## \`\`\`eciton
## strings.from_bytes(b"/home") |> results.then(files.read) |> results.is_ok  # => false
## \`\`\`
pub fn then[A, B, V](result: Result[A, B], f: fn(A) Result[V, B]) Result[V, B]
pub fn then(Ok(value), f), do: f(value)
pub fn then(Err(error), _), do: Err(error)

## Converts a \`Result\` to an \`Option\`: \`Ok(value)\` to \`Some(value)\`, and \`Err\` to \`None\`. The error is lost.
##
## \`\`\`eciton
## files.read("not there") |> results.ok  # => None
## \`\`\`
pub fn ok[A, B](result: Result[A, B]) Option[A]
pub fn ok(Ok(value)), do: Some(value)
pub fn ok(Err(_)), do: None

## Applies \`f\` to the error in \`Err\`, for example to convert its type. An \`Ok\` stays as it is.
##
## \`\`\`eciton
## files.read("not there") |> results.map_err(why -> strings.length(why) > 0)  # => Err(true)
## \`\`\`
pub fn map_err[A, B, V](result: Result[A, B], f: fn(B) V) Result[A, V]
pub fn map_err(Ok(value), _), do: Ok(value)
pub fn map_err(Err(error), f), do: Err(f(error))

## Returns \`Ok\` with all values, or the first \`Err\`.
pub fn all[A, B](list: List[Result[A, B]]) Result[List[A], B], do: gather(list, 0, [])

fn gather[A, B](list: List[Result[A, B]], at: Int, found: List[A]) Result[List[A], B] do
  match lists.get(list, at) do
    Some(one) -> gather(list, at + 1, lists.append(found, one?))
    None -> Ok(found)
  end
end
`,

  sessions: `# Sessions for logged-in users. The browser stores a token in a cookie, and a database the data of the session: the user,
# a cart, anything that can be serialized as JSON.
#
# \`\`\`eciton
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
# - Tokens cannot be guessed, and every login creates a new one, which prevents session
#   fixation.
# - The database only has a hash of the token: a leaked database does not let anybody log in.
# - The cookie is only sent over TLS, scripts cannot read it, and other sites cannot send forms with it. For the rest
#   there is \`http.same_origin\`.
# - The server enforces the expiry of a session, also if somebody kept the cookie.

import bytes
import crypto
import http
import json
import kv
import lists
import maps
import options
import strings

## The sessions of a program, each with data of type \`A\`. \`lifetime\` is in milliseconds and counts from the login, and
## \`cookie\` is the name of the cookie. With the prefix \`__Host-\`, no other host of the same domain can set
## it, but then some browsers do not accept it from \`http://localhost\`.
pub struct Sessions[A] do
  store: Store[String, A]
  lifetime: Int = 2_592_000_000
  cookie: String = "session"
end

## Opens the sessions with this name in a database. They expire after 30 days, and \`with\` changes that:
## \`sessions.open(db, "sessions")? with (lifetime: 3_600_000)\`.
pub fn open[A](db: Address[Database], name: String) Result[Sessions[A], String] do
  Ok(Sessions(store: kv.store(db, name)?))
end

## Returns the data of the session that \`request\` belongs to, or \`None\` without a valid session.
pub fn find[A](all: Sessions[A], request: Request) Result[Option[A], String] do
  match maps.get(http.cookies(request), all.cookie) do
    Some(token) -> kv.get(all.store, hashed(token))
    None -> Ok(None)
  end
end

## Starts a session, and returns the cookie for \`http.with_cookie\`. An existing session of the browser ends.
pub fn start[A](all: Sessions[A], request: Request, value: A) Result[Cookie, String] do
  end_of(all, request)?
  token = crypto.token()
  kv.put_for(all.store, hashed(token), value, all.lifetime)?
  Ok(http.Cookie(name: all.cookie, value: token, lifetime: Some(all.lifetime)))
end

## Updates the data of a session, if there is one, and returns the new value. The expiry does not change.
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

## Ends the session of \`request\`, and returns the cookie that deletes the one in the browser.
pub fn finish[A](all: Sessions[A], request: Request) Result[Cookie, String] do
  end_of(all, request)?
  Ok(http.Cookie(name: all.cookie, value: "", lifetime: Some(0)))
end

## Ends all sessions for which \`is_meant\` returns \`true\`: \`sessions.finish_all(all, user -> user == 7)\`.
## Use it for example when a user changes their password. It checks every session, in linear time.
## Sessions whose data does not fit \`A\` any more end too, as nobody can tell whose they are.
pub fn finish_all[A](all: Sessions[A], is_meant: fn(A) Bool) Result[Void, String] do
  # One by one, as a single session that an older version of the program wrote would otherwise keep all of them.
  plain: Store[String, Json] = kv.Store(db: all.store.db, name: all.store.name)
  for (key, value) in kv.list(plain)? do
    data: Result[A, String] = json.read(json.write(value))
    is_over = match data do
      Ok(data) -> is_meant(data)
      Err(_) -> true
    end
    if is_over do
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

  sets: `# Sets: immutable collections of distinct items, in insertion order. Lookup, adding and removing take constant time.
#
# \`\`\`eciton
# seen = sets.from(["tea", "jam", "tea"])
# sets.length(seen)              # => 2
# sets.contains(seen, "jam")     # => true
# \`\`\`
#
# Two sets are equal if they have the same items, in any order. To iterate, or to use the functions of \`lists\`, convert with
# \`sets.to_list\`. Do that for JSON too, as a set would become an object.

import lists
import maps

## A set of items of one type.
pub newtype Set[A] = Map[A, Bool]

## Creates a set from a list. Duplicates are dropped.
##
## \`\`\`eciton
## sets.from([2, 1, 2]) |> sets.to_list  # => [2, 1]
## \`\`\`
pub fn from[A](list: List[A]) Set[A], do: lists.reduce(list, Set({}), put)

## Returns the items as a list, in insertion order.
pub fn to_list[A](set: Set[A]) List[A], do: maps.keys(set.value)

## Returns the number of items, in constant time.
pub fn length[A](set: Set[A]) Int, do: maps.length(set.value)

## Returns \`true\` if \`set\` has no items.
pub fn is_empty[A](set: Set[A]) Bool, do: maps.is_empty(set.value)

## Returns \`true\` if \`item\` is in \`set\`. Takes constant time.
pub fn contains[A](set: Set[A], item: A) Bool, do: maps.has_key(set.value, item)

## Returns \`set\` with \`item\` in it.
##
## \`\`\`eciton
## sets.from([1]) |> sets.put(2) |> sets.to_list  # => [1, 2]
## \`\`\`
pub fn put[A](set: Set[A], item: A) Set[A], do: Set(maps.put(set.value, item, true))

## Returns \`set\` without \`item\`.
##
## \`\`\`eciton
## sets.from([1, 2]) |> sets.remove(1) |> sets.to_list  # => [2]
## \`\`\`
pub fn remove[A](set: Set[A], item: A) Set[A], do: Set(maps.remove(set.value, item))

## Returns the items that are in at least one of the sets.
##
## \`\`\`eciton
## sets.union(sets.from([1, 2]), sets.from([2, 3])) |> sets.to_list  # => [1, 2, 3]
## \`\`\`
pub fn union[A](set: Set[A], other: Set[A]) Set[A], do: Set(maps.merge(set.value, other.value))

## Returns the items that are in both sets.
##
## \`\`\`eciton
## sets.intersection(sets.from([1, 2]), sets.from([2, 3])) |> sets.to_list  # => [2]
## \`\`\`
pub fn intersection[A](set: Set[A], other: Set[A]) Set[A], do: filter(set, item -> contains(other, item))

## Returns the items of \`set\` that are not in \`other\`.
##
## \`\`\`eciton
## sets.difference(sets.from([1, 2]), sets.from([2, 3])) |> sets.to_list  # => [1]
## \`\`\`
pub fn difference[A](set: Set[A], other: Set[A]) Set[A], do: filter(set, item -> not contains(other, item))

## Returns the items for which \`f\` returns \`true\`.
pub fn filter[A](set: Set[A], f: fn(A) Bool) Set[A], do: from(lists.filter(to_list(set), f))

## Returns \`true\` if every item of \`set\` is in \`other\`.
##
## \`\`\`eciton
## sets.from(["read"]) |> sets.is_subset(sets.from(["read", "write"]))  # => true
## \`\`\`
pub fn is_subset[A](set: Set[A], other: Set[A]) Bool, do: lists.all(to_list(set), item -> contains(other, item))
`,

  sqlite: `# SQLite databases: a whole database in one file, with nothing to install.
#
# \`\`\`eciton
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
# Never put values into the SQL string. Pass them as parameters of the statement, which prevents SQL
# injection. A tuple or a list fills every \`?\` in order, one value fills the only one, and a
# struct or a map fills named parameters, like \`:name\`.
#
# A row is converted to a struct by its column names, to a tuple by their order, and with
# one column, to that value. NULL is \`None\`, a Bool is 0 or 1, and a Decimal is stored as a string.
# Columns called \`0.id\`, \`0.name\` and \`1.id\` are the fields of the structs in a tuple, and with
# \`1?.id\` the second one is \`None\` if all of its columns are NULL.
#
# A database is an actor that only forwards statements. A separate process executes them,
# with a pool of connections: one for writing, and a few for reading concurrently. The statements of one actor
# are executed in order, so it always reads its own writes.

## Sets the name of a field or a variant in tables, if it differs there:
## \`@sqlite.Name("created_at")\` is written before it.
pub annotation Name(value: String)

# Private to this module, so every Database has been opened.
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

## An open database, for every actor that has its address. It is closed along with the actor
## that opened it.
pub actor Database(door: Door, owner: Address) do
  state number: Int = enter(door.number, owner)

  ## Executes statements that return no rows, one or several separated by \`;\`, and returns the number of
  ## rows they changed.
  on Run(sql: String) Result[Int, String] do
    turn = line_up(number)
    delegate run(turn, sql)
  end

  ## Executes a statement with parameters, and returns the number of rows it changed.
  on Run[A](sql: String, values: A) Result[Int, String] do
    turn = line_up(number)
    delegate run(turn, sql, values)
  end

  ## Returns all rows of a query, each as an \`A\`. Statements with \`returning\` return rows too.
  on Query[A](sql: String) Result[List[A], String] do
    turn = line_up(number)
    delegate query(turn, sql)
  end

  ## Returns all rows of a query with parameters, each as an \`A\`.
  on Query[A, B](sql: String, values: B) Result[List[A], String] do
    turn = line_up(number)
    delegate query(turn, sql, values)
  end

  ## Returns the first row of a query, or \`None\` if there is none.
  on First[A](sql: String) Result[Option[A], String] do
    turn = line_up(number)
    delegate first(turn, sql)
  end

  ## Returns the first row of a query with parameters, or \`None\` if there is none.
  on First[A, B](sql: String, values: B) Result[Option[A], String] do
    turn = line_up(number)
    delegate first(turn, sql, values)
  end

  ## Closes the database, after all messages that were sent before. Afterwards every statement returns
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

  # Used by \`kv.watch\`: returns whether something that it watches has changed.
  on NextNews(watch: Int, limit: Int) Result[Bool, String], do: delegate next_news(number, watch, limit)

  on Leave(), do: stop
  on Down(_, _), do: stop
end

fn enter(number: Int, owner: Address) Int do
  own(number)
  monitor owner
  number
end

## Opens a database, and creates the file if it does not exist. \`:memory:\` is an in-memory database without a file.
pub fn open(path: String) Result[Address[Database], String] do
  number = connect(path)?
  Ok(spawn Database(Door(number:), opener()))
end

## Returns \`true\` if this error of a statement says that a \`unique\` or \`primary key\` constraint does not allow the value,
## because another row has it already. It is for the error as it was returned, without anything added to it.
##
## \`\`\`eciton
## #| import results
## #| import sqlite
## fn add(db: Address[Database], email: String) Result[Void, String] do
##   match call Run("insert into users (email) values (?)", [email]) on db do
##     Ok(_) -> Ok()
##     Err(why) when sqlite.is_conflict(why) -> Err("#{email} has an account already")
##     Err(why) -> Err(why)
##   end
## end
## \`\`\`
pub extern fn is_conflict(error: String) Bool

## Returns \`true\` if this error of a statement says that others kept the database busy for too long: a transaction of this
## program, or another program with the same file. Nothing was changed, so the same can be tried again later. In a
## transaction, that means all of it.
pub extern fn is_busy(error: String) Bool

## Runs a function in a transaction, so its changes are atomic. If it returns an
## \`Ok\`, they are committed. If it returns an \`Err\` or crashes, they are rolled back. Only the
## statements sent to the address that the function gets are part of the transaction. Meanwhile others can read, and
## their writes wait. Transactions can be nested, and an inner one can be rolled back on its own.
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

  strings: `# Strings: immutable text in UTF-8. Every function returns a new string. A character is a Unicode code point,
# and indices count characters from 0.

## Converts any value to a string.
##
## \`\`\`eciton
## strings.from(3) + "!"  # => "3!"
## \`\`\`
pub extern fn from[A](value: A) String

## Returns the number of characters, in linear time.
##
## \`\`\`eciton
## strings.length("Zoë")  # => 3
## \`\`\`
pub extern fn length(text: String) Int

## Returns \`true\` if \`text\` is the empty string.
pub extern fn is_empty(text: String) Bool

## Returns \`true\` if \`part\` is a substring of \`text\`.
##
## \`\`\`eciton
## strings.contains("teapot", "pot")  # => true
## \`\`\`
pub extern fn contains(text: String, part: String) Bool

## Returns \`true\` if \`text\` starts with the prefix \`start\`.
##
## \`\`\`eciton
## strings.starts_with("teapot", "tea")  # => true
## \`\`\`
pub extern fn starts_with(text: String, start: String) Bool

## Returns \`true\` if \`text\` ends with the suffix \`part\`.
##
## \`\`\`eciton
## strings.ends_with("teapot", "pot")  # => true
## \`\`\`
pub extern fn ends_with(text: String, part: String) Bool

## Returns the index of the first occurrence of \`part\`, or \`None\` if there is none.
##
## \`\`\`eciton
## strings.find("teapot", "pot")  # => Some(3)
## \`\`\`
pub extern fn find(text: String, part: String) Option[Int]

## Returns the index of the last occurrence of \`part\`, or \`None\` if there is none.
##
## \`\`\`eciton
## strings.find_last("a/b/c", "/")  # => Some(3)
## \`\`\`
pub extern fn find_last(text: String, part: String) Option[Int]

## Returns the number of occurrences of \`part\` that do not overlap.
##
## \`\`\`eciton
## strings.count("banana", "an")  # => 2
## \`\`\`
pub fn count(text: String, part: String) Int do
  if is_empty(part) do length(text) + 1 else lists.length(split(text, part)) - 1 end
end

## Returns the substring from the index \`from\` up to \`to\`, exclusive. Indices out of bounds are
## clamped. It counts characters from the start each time, so to iterate over all characters,
## use \`chars\`.
##
## \`\`\`eciton
## strings.slice("teapot", 1, 4)  # => "eap"
## \`\`\`
pub extern fn slice(text: String, from: Int, to: Int) String

## Splits \`text\` at the first occurrence of \`separator\`, or returns \`None\` if there is none.
##
## \`\`\`eciton
## strings.split_once("path=a=b", "=")  # => Some(("path", "a=b"))
## \`\`\`
pub fn split_once(text: String, separator: String) Option[(String, String)] do
  at = find(text, separator)?
  Some((slice(text, 0, at), slice(text, at + length(separator), length(text))))
end

## Splits \`text\` at the last occurrence of \`separator\`, or returns \`None\` if there is none.
##
## \`\`\`eciton
## strings.split_last("backup.tar.gz", ".")  # => Some(("backup.tar", "gz"))
## \`\`\`
pub fn split_last(text: String, separator: String) Option[(String, String)] do
  at = find_last(text, separator)?
  Some((slice(text, 0, at), slice(text, at + length(separator), length(text))))
end

## Splits \`text\` at every occurrence of \`separator\`.
##
## \`\`\`eciton
## strings.split("a,b", ",")  # => ["a", "b"]
## \`\`\`
pub extern fn split(text: String, separator: String) List[String]

## Splits \`text\` into lines, at \`\\n\` or \`\\r\\n\`. A trailing line break adds no empty line.
##
## \`\`\`eciton
## strings.lines("tea\\r\\njam\\n")  # => ["tea", "jam"]
## \`\`\`
pub extern fn lines(text: String) List[String]

## Splits \`text\` at whitespace, however much of it there is. No word is empty.
##
## \`\`\`eciton
## strings.words("  green   tea\\n")  # => ["green", "tea"]
## \`\`\`
pub extern fn words(text: String) List[String]

## Removes leading and trailing whitespace.
##
## \`\`\`eciton
## strings.trim("  tea ")  # => "tea"
## \`\`\`
pub extern fn trim(text: String) String

## Removes leading whitespace.
##
## \`\`\`eciton
## strings.trim_start("  tea ")  # => "tea "
## \`\`\`
pub extern fn trim_start(text: String) String

## Removes trailing whitespace.
##
## \`\`\`eciton
## strings.trim_end("  tea ")  # => "  tea"
## \`\`\`
pub extern fn trim_end(text: String) String

## Removes \`start\` if \`text\` starts with it.
##
## \`\`\`eciton
## strings.trim_prefix("v1.2", "v")  # => "1.2"
## \`\`\`
pub fn trim_prefix(text: String, start: String) String do
  if starts_with(text, start) do slice(text, length(start), length(text)) else text end
end

## Removes \`part\` if \`text\` ends with it.
##
## \`\`\`eciton
## strings.trim_suffix("notes.txt", ".txt")  # => "notes"
## \`\`\`
pub fn trim_suffix(text: String, part: String) String do
  if ends_with(text, part) do slice(text, 0, length(text) - length(part)) else text end
end

## Pads \`text\` at the start with \`by\` until it has \`width\` characters. A longer string is not
## truncated.
##
## \`\`\`eciton
## strings.pad_start("7", 3, "0")  # => "007"
## \`\`\`
pub extern fn pad_start(text: String, width: Int, by: String) String

## Pads \`text\` at the end with \`by\` until it has \`width\` characters.
##
## \`\`\`eciton
## strings.pad_end("tea", 6, ".") + "3"  # => "tea...3"
## \`\`\`
pub extern fn pad_end(text: String, width: Int, by: String) String

## Repeats \`text\` as often as \`times\` says. A result of more than 4 GB is a crash.
##
## \`\`\`eciton
## strings.repeat("ab", 3)  # => "ababab"
## \`\`\`
pub extern fn repeat(text: String, times: Int) String

## Replaces every occurrence of \`old\` with \`by\`.
##
## \`\`\`eciton
## strings.replace("a-b-c", "-", "+")  # => "a+b+c"
## \`\`\`
pub extern fn replace(text: String, old: String, by: String) String

## Replaces the first occurrence of \`old\` with \`by\`.
##
## \`\`\`eciton
## strings.replace_first("a-b-c", "-", "+")  # => "a+b-c"
## \`\`\`
pub fn replace_first(text: String, old: String, by: String) String do
  match split_once(text, old) do
    Some((before, rest)) -> before + by + rest
    None -> text
  end
end

## Converts \`text\` to upper case.
##
## \`\`\`eciton
## strings.upper("tea")  # => "TEA"
## \`\`\`
pub extern fn upper(text: String) String

## Converts \`text\` to lower case.
pub extern fn lower(text: String) String

## Converts the first character to upper case. The others stay as they are.
##
## \`\`\`eciton
## strings.capitalize("green tea")  # => "Green tea"
## \`\`\`
pub fn capitalize(text: String) String, do: upper(slice(text, 0, 1)) + slice(text, 1, length(text))

## Truncates \`text\` to at most \`width\` characters. The last one is \`…\` if something is missing.
##
## \`\`\`eciton
## strings.truncate("chamomile", 6)  # => "chamo…"
## \`\`\`
pub fn truncate(text: String, width: Int) String do
  if length(text) <= width do
    text
  else
    slice(text, 0, width - 1) + (if width > 0 do "…" else "" end)
  end
end

## Returns how many columns \`text\` takes in a terminal. Chinese characters and emoji take two, and an accent none, so
## \`length\` would make a table crooked.
##
## \`\`\`eciton
## strings.width("お茶")  # => 4
## strings.width("tea")   # => 3
## \`\`\`
pub extern fn width(text: String) Int

## Returns the longest start of \`text\` that fits into so many columns of a terminal. No character is cut in half.
##
## \`\`\`eciton
## strings.take_width("お茶です", 5)  # => "お茶"
## \`\`\`
pub extern fn take_width(text: String, columns: Int) String

## Writes characters that can be encoded in several ways in one of them (the form NFC of Unicode). An \`é\` can be one
## character, or an \`e\` with an accent behind it, and files from macOS often have the second. They look the same, but \`==\`
## says that they differ. So normalize names before you compare or store them.
##
## \`\`\`eciton
## strings.normalize("e\\u{301}") == "é"  # => true
## \`\`\`
pub extern fn normalize(text: String) String

## Wraps \`text\` at whitespace into lines of at most \`width\` characters. A longer word gets a line of its own. Line breaks in
## \`text\` stay.
##
## \`\`\`eciton
## strings.wrap("two cups of green tea", 11)  # => "two cups of\\ngreen tea"
## \`\`\`
pub fn wrap(text: String, width: Int) String do
  lines(text) |> lists.flat_map(line -> filled(words(line), width, 0, 0, "", [])) |> lists.join("\\n")
end

fn filled(all: List[String], width: Int, i: Int, used: Int, line: String, done: List[String]) List[String] do
  if i == lists.length(all) do
    return lists.append(done, line)
  end
  size = length(all[i])
  if i == 0 do
    filled(all, width, 1, size, all[0], done)
  elsif used + 1 + size <= width do
    filled(all, width, i + 1, used + 1 + size, line + " " + all[i], done)
  else
    filled(all, width, i + 1, size, all[i], lists.append(done, line))
  end
end

## Puts \`by\` in front of every line that is not empty.
##
## \`\`\`eciton
## strings.indent("a:\\nb", "  ")  # => "  a:\\n  b"
## \`\`\`
pub fn indent(text: String, by: String) String do
  split(text, "\\n") |> lists.map(line -> if line == "" do "" else by + line end) |> lists.join("\\n")
end

## Returns the edit distance (Levenshtein): how many characters have to be inserted, deleted or replaced to turn one
## string into the other. Good for "did you mean" messages. It takes time in proportion to the product of both lengths.
##
## \`\`\`eciton
## strings.distance("kitten", "sitting")  # => 3
## \`\`\`
pub fn distance(text: String, other: String) Int do
  b = chars(other)
  # \`row\` has the distances from the first characters of \`text\` to every start of \`other\`.
  row = lists.reduce(chars(text), 0..lists.length(b), (row, char) -> next_row(b, char, row, 0, [row[0] + 1]))
  row[lists.length(b)]
end

fn next_row(b: List[String], char: String, row: List[Int], i: Int, done: List[Int]) List[Int] do
  if i == lists.length(b) do
    return done
  end
  replaced = if b[i] == char do row[i] else row[i] + 1 end
  best = math.min(replaced, math.min(row[i + 1], done[i]) + 1)
  next_row(b, char, row, i + 1, lists.append(done, best))
end

## Parses an integer. Returns \`None\` if \`text\` is not one, or on overflow of \`Int\`.
##
## \`\`\`eciton
## strings.parse_int("42")  # => Some(42)
## \`\`\`
pub extern fn parse_int(text: String) Option[Int]

## Parses an integer in another base, from 2 to 36. \`math.to_base\` is the inverse.
##
## \`\`\`eciton
## strings.parse_int("ff", 16)  # => Some(255)
## \`\`\`
pub extern fn parse_int(text: String, base: Int) Option[Int]

## Parses a floating-point number like \`3\`, \`-0.5\` or \`1e6\`. Returns \`None\` if \`text\` is not one, or on overflow.
##
## \`\`\`eciton
## strings.parse_float("2.50")  # => Some(2.5)
## \`\`\`
pub extern fn parse_float(text: String) Option[Float]

## Parses an exact decimal number like \`3\` or \`-0.50\`. Returns \`None\` if \`text\` is not one. \`Decimal(text)\` is
## for string constants of the program itself, and crashes if they are invalid.
##
## \`\`\`eciton
## strings.parse_decimal("0.10")  # => Some(0.10)
## \`\`\`
pub extern fn parse_decimal(text: String) Option[Decimal]

## Returns the characters of \`text\` as a list of strings.
##
## \`\`\`eciton
## strings.chars("Zoë")  # => ["Z", "o", "ë"]
## \`\`\`
pub extern fn chars(text: String) List[String]

## Returns the numbers of the characters in Unicode.
##
## \`\`\`eciton
## strings.code_points("Aë")  # => [65, 235]
## \`\`\`
pub extern fn code_points(text: String) List[Int]

## Makes a string of characters given by their numbers in Unicode, or returns \`None\` if one of them is no character.
##
## \`\`\`eciton
## strings.from_code_points([84, 101, 97])  # => Some("Tea")
## \`\`\`
pub extern fn from_code_points(numbers: List[Int]) Option[String]

## Returns the UTF-8 encoding of \`text\`.
##
## \`\`\`eciton
## strings.bytes("ë") |> bytes.length  # => 2
## \`\`\`
pub extern fn bytes(text: String) Bytes

## Decodes UTF-8. An \`Err\` says at which position \`data\` is invalid.
pub extern fn from_bytes(data: Bytes) Result[String, String]
`,

  system: `# What a program finds around it: command-line arguments, environment variables, and the machine it runs on. The module
# \`processes\` runs other programs.

## Returns the command-line arguments: \`["add", "milk"]\` for
## \`eciton run notes.etn add milk\`.
pub extern fn args() List[String]

## Returns the value of an environment variable, like \`PORT\`, or \`None\` if it is not set.
pub extern fn env(name: String) Option[String]

## Returns all environment variables. They cannot be changed, but \`processes.Command\` sets some for another program.
pub extern fn environment() Map[String, String]

## Returns the current folder of the program, where relative paths start. It is the one in which the program was
## started, and never changes.
pub extern fn current_folder() String

## Returns the name of this machine in the network.
pub extern fn host_name() String

## Returns the number of processor cores that the program may use. A container can have fewer than the machine.
pub extern fn cores() Int

## Returns the process ID of this program.
pub extern fn process_id() Int

## Ends the whole program at once, whatever its actors are doing. The exit code 0 means success, and
## 1 to 255 an error. Pending \`defer\` expressions do not run.
pub extern fn exit(code: Int)
`,

  tables: `# Shared in-memory tables, which many actors read concurrently without sending messages. A map belongs to one actor,
# and others have to ask it. A table is accessible to all actors that have a reference to it.
#
# \`\`\`eciton
# rates: Table[String, Float] = tables.new()
# tables.put(rates, "USD", 16_500.0)
# tables.get(rates, "USD")               # => Some(16500.0)
# \`\`\`
#
# A \`View\` is read-only, so it is clear who writes: mostly one actor. A table is
# there as long as any actor has a reference to it, also after the one that created it has ended. It is only
# in memory: persistent data belongs in a database.
#
# Every single call is atomic. Between two calls others can change the table, so to update a value
# depending on the previous one, use one actor, or \`tables.add\`.

## A mutable key-value table, shared by many actors. \`tables.new\` creates one, and all
## actors with a reference see the same entries.
pub struct Table[K, V] do
end

## A read-only view of a table. A \`Table\` is accepted wherever a \`View\` is expected.
pub struct View[K, V] do
end

## Creates an empty table.
pub extern fn new[K, V]() Table[K, V]

## Returns a read-only view of the same table.
pub fn view[K, V](table: Table[K, V]) View[K, V], do: table

## Returns a copy of the value for \`key\`, or \`None\` if the key does not exist. Copying a large value takes time.
pub extern fn get[K, V](table: View[K, V], key: K) Option[V]

## Returns \`true\` if \`key\` exists.
pub extern fn has_key[K, V](table: View[K, V], key: K) Bool

## Returns the number of entries.
pub extern fn length[K, V](table: View[K, V]) Int

## Stores \`value\` under \`key\`. An existing value is replaced.
pub extern fn put[K, V](table: Table[K, V], key: K, value: V)

## Removes \`key\` and its value, if it exists.
pub extern fn remove[K, V](table: Table[K, V], key: K)

## Adds \`amount\` to a number atomically, and returns the sum. A key that does not
## exist counts as 0.
pub extern fn add[K, V: Num](table: Table[K, V], key: K, amount: V) V
`,

  tasks: `# Concurrent work: a task runs a function in its own actor and returns its result.
# \`tasks.async\` starts it, and \`tasks.await\` waits for the result.

import lists
import math
import random
import time

# Private to this module, so every task has been started.
struct Number do
  number: Int
end

## A running computation with a result of type \`A\` (a future). Only the actor that started it can
## await it, and only once. When that actor ends, the task ends too.
pub struct Task[A] do
  started: Number
end

extern fn start(work: fn() Void) Int
extern fn done[A](value: A)

## Runs a function concurrently in its own actor, and returns at once.
pub fn async[A](work: fn() A) Task[A], do: Task(started: Number(number: start(() -> done(work()))))

## Waits for the result of a task. If it crashed, or on a timeout, this is an \`Err\` that says
## why. \`limit\` is the timeout in milliseconds, by default 5 seconds. After a timeout the task can be
## awaited again.
pub extern fn await[A](task: Task[A]) Result[A, String]
pub extern fn await[A](task: Task[A], limit: Int) Result[A, String]

## Applies a function to every item concurrently, and returns the results in the
## order of the items, or the \`Err\` of the first one that crashed. There is no
## timeout.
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

## Runs a function until it returns an \`Ok\`, at most \`attempts\` times, and returns the last \`Err\` otherwise. It waits in
## between, for about 1, 2, 4 seconds and so on, up to 30. Each wait is up to half shorter by chance, so that many who
## failed together do not come back together. A crash is not caught.
##
## \`\`\`eciton
## fn rates() Result[String, String] do
##   answer = http.get("https://example.com/rates")?
##   # Another attempt does not help against a 404, so only errors of the server are an \`Err\`.
##   if answer.status >= 500 do Err("status #{answer.status}") else strings.from_bytes(answer.body) end
## end
##
## fn main(), do: io.print(tasks.retry(4, rates))
## \`\`\`
##
## Only repeat what may happen twice: if a payment timed out, it can still have been made. For work that has to survive a
## restart of the program, there is the module \`jobs\`.
pub fn retry[A, E](attempts: Int, work: fn() Result[A, E]) Result[A, E], do: retry(attempts, 1000, work)

## The same with another first wait, in milliseconds.
##
## \`\`\`eciton
## tasks.retry(3, 1, () -> Err("closed"))  # => Err("closed")
## \`\`\`
pub fn retry[A, E](attempts: Int, wait: Int, work: fn() Result[A, E]) Result[A, E] do
  if attempts < 1 do
    panic("there has to be at least one attempt, and not #{attempts}")
  end
  match work() do
    Err(_) when attempts > 1 -> do
      time.sleep(random.int((wait + 1) / 2, wait))
      retry(attempts - 1, math.max(wait, math.min(wait * 2, LONGEST_WAIT)), work)
    end
    result -> result
  end
end

LONGEST_WAIT = 30_000
`,

  tcp: `# TCP connections, as a client and as a server, with bytes in both directions.

import bytes
import results
import strings

## The program has an actor for each connection, which implements this protocol to receive data.
## Bytes arrive in pieces of any size, so a line can be split across two of them, and so can a character.
pub protocol Connection do
  on Received(data: Bytes)
end

# Private to this module, so only this module can start a Socket.
struct Handle do
  number: Int
end

extern fn bind(port: Int) Int
extern fn bind_at(address: String, port: Int) Int
extern fn bind_unix(path: String) Int
extern fn accept(handle: Int) Option[Int]
extern fn show(handle: Int, chain: String, key: String)
extern fn welcome(handle: Int)
extern fn say_end(handle: Int)
extern fn dial(host: String, port: Int) Result[Int, String]
extern fn dial_unix(path: String) Result[Int, String]
extern fn own(handle: Int)
extern fn await(handle: Int)
extern fn let_go(handle: Int)

## Sets the maximum number of open incoming connections of this program: in total, and per client IP
## address. Above it, new connections are closed at once. It is the same limit as \`http.limit_connections\`.
pub extern fn limit_connections(all: Int, from_one: Int)

extern fn port_of(handle: Int) Int
extern fn peer(handle: Int) String
extern fn read(handle: Int, owner: Address) Option[Bytes]
extern fn write(handle: Int, data: Bytes, owner: Address)
# Like \`monitor\`, but if the owner is gone already, \`Down\` comes at once instead of a crash.
extern fn watch(owner: Address)
extern fn with_receipt()
extern fn tell_end(owner: Address)
extern fn leave(owner: Address)
extern fn leave_because(owner: Address, reason: String)
extern fn opener() Address
extern fn pull_forever(handle: Int) Result[Option[Bytes], String]
extern fn pull(handle: Int, limit: Int) Result[Option[Bytes], String]
extern fn pull_line(handle: Int, limit: Int) Result[Option[String], String]
extern fn push(handle: Int, data: Bytes) Result[Void, String]
extern fn is_quiet(handle: Int) Bool
extern fn secure(handle: Int, host: String, certificates: String) Result[Void, String]

## Listens on a port and accepts connections. Each one gets a Socket and an actor of the program,
## which \`start\` returns for it. Port 0 picks any free port, and \`Port()\` returns it.
pub actor Listener(port: Int, start: fn(Address[Socket]) Address[Connection]) do
  state handle: Handle = listen(port)
  state is_open: Bool = true

  ## Returns the port on which it listens.
  on Port() Int, do: port_of(handle.number)

  ## Stops accepting connections. Open ones continue.
  on Close() do
    stop
  end

  on Ready() do
    if is_open do
      take(handle.number, start, 64)
    end
  end

  # The actors of the program know best how to close their connections.
  on Shutdown() do
    let_go(handle.number)
    next with (is_open: false)
  end
end

## Listens at one address of this machine only: \`127.0.0.1\` for programs on the same machine, or that of one network.
pub actor ListenerAt(address: String, port: Int, start: fn(Address[Socket]) Address[Connection]) do
  state handle: Handle = listen_with(bind_at(address, port))
  state is_open: Bool = true

  ## Returns the port on which it listens.
  on Port() Int, do: port_of(handle.number)

  ## Stops accepting connections. Open ones continue.
  on Close() do
    stop
  end

  on Ready() do
    if is_open do
      take(handle.number, start, 64)
    end
  end

  # The actors of the program know best how to close their connections.
  on Shutdown() do
    let_go(handle.number)
    next with (is_open: false)
  end
end

## Listens on a Unix socket: a path in the file system, for programs on the same machine. Whoever may write to that file can
## connect, so \`files.set_mode\` and the permissions of its folder decide who can. The file is deleted when the
## listener ends. One that a crashed program left behind is replaced.
pub actor UnixListener(path: String, start: fn(Address[Socket]) Address[Connection]) do
  state handle: Handle = listen_with(bind_unix(path))
  state is_open: Bool = true

  ## Returns the path. When the reply comes, others can connect.
  on Path() String, do: path

  ## Stops accepting connections. Open ones continue.
  on Close() do
    stop
  end

  on Ready() do
    if is_open do
      take(handle.number, start, 64)
    end
  end

  # The actors of the program know best how to close their connections.
  on Shutdown() do
    let_go(handle.number)
    next with (is_open: false)
  end
end

## The same as \`Listener\`, over TLS 1.2 and 1.3. \`start\` is only called after the TLS handshake, which has a
## timeout of 10 seconds. If a file of the certificate is missing or invalid, it crashes with the reason.
pub actor TlsListener(port: Int, start: fn(Address[Socket]) Address[Connection], certificate: Certificate) do
  state handle: Handle = listen(port, certificate)
  state is_open: Bool = true

  ## Returns the port on which it listens.
  on Port() Int, do: port_of(handle.number)

  ## Stops accepting connections. Open ones continue.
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

## A TLS certificate: two files in PEM format. \`chain\` is the certificate, followed by the
## intermediate certificates up to a trusted certificate authority. \`key\` is the private key.
## When the files are replaced, new connections use the new ones, so no restart is needed.
pub struct Certificate do
  chain: String
  key: String
end

## A TCP connection. It ends when the other side closes it, or when the actor of the
## program ends. That actor ends along with it, unless it handles \`on Down(who, reason)\`:
## then it is notified, and has to \`stop\` by itself. The reason is "normal" if
## there was no error.
pub actor Socket(handle: Handle, start: fn(Address[Socket]) Address[Connection]) do
  state owner: Address[Connection] = begin(handle.number, start, self)
  # Until then it stays, so whoever connects can hear that it is there.
  state is_known: Bool = false
  state is_over: Bool = false

  on Begin() do
    if is_over do
      cast Drain on self
    else
      await(handle.number)
    end
    next with (is_known: true)
  end

  on Drain() do
    say_end(handle.number)
    leave(owner)
  end

  ## Sends bytes. If the other side reads more slowly, the sender has to wait (backpressure).
  on Send(data: Bytes), do: write(handle.number, data, owner)

  ## Closes the connection, after all messages that were sent before.
  on Close() do
    say_end(handle.number)
    leave(owner)
  end

  ## Returns the address of the other side, like \`127.0.0.1:50312\`.
  on Peer() String, do: peer(handle.number)

  # There may be data to read, or the owner has processed the last message.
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
    if is_known do
      say_end(handle.number)
      leave(owner)
    end
    next with (is_over: true)
  end
end

## A connection where both sides send lines, as in many protocols. It stands between a \`Socket\` and an actor of the program,
## which receives whole lines:
##
## \`\`\`eciton
## actor Greets(lines: Address[LineSocket]) do
##   on Line(text: String), do: cast Send("hello #{text}") on lines
## end
##
## fn main() do
##   spawn Listener(7000, socket -> spawn LineSocket(socket, lines -> spawn Greets(lines)))
##   time.sleep(time.infinity)
## end
## \`\`\`
##
## If one of the three ends, so do the others, unless the actor of the program handles \`on Down(who, reason)\`, as with
## \`Socket\`. The connection also ends after a line of more than 64 KB, or one that is not valid UTF-8, and \`reason\` says
## so. A last line without a line break is never received, as nobody can know whether it is complete.
pub actor LineSocket(socket: Address[Socket], start: fn(Address[LineSocket]) Address[LineReceiver]) do
  state owner: Address[LineReceiver] = begin_lines(start, self)
  # What came of the next line.
  state rest: Bytes = b""

  ## Sends a line and a line break, \`\\\\n\`. For protocols that need \`\\\\r\\\\n\`, \`text\` ends with \`\\\\r\`.
  on Send(text: String), do: cast Send(strings.bytes(text + "\\n")) on socket

  ## Closes the connection, after all messages that were sent before.
  on Close() do
    cast Close on socket
    leave(owner)
  end

  ## Returns the address of the other side, like \`127.0.0.1:50312\`.
  on Peer() String, do: call Peer on socket

  # The socket hears when this is done, and so waits as long as the owner has no room for more lines.
  on Received(data: Bytes) do
    match take_lines(rest + data, owner) do
      Ok(rest) -> next with (rest: rest)
      Err(why) -> do
        cast Close on socket
        leave_because(owner, why)
      end
    end
  end

  on Down(who, reason) do
    if who == socket and reason == "normal" and rest != b"" do
      leave_because(owner, "the connection ended in the middle of a line")
    end
    leave_because(owner, reason)
  end
end

## What the actor behind a \`LineSocket\` implements.
pub protocol LineReceiver do
  ## A line without its line break, which is \`\\\\n\` or \`\\\\r\\\\n\`.
  on Line(text: String)
end

MOST_LINE = 65_536

fn take_lines(data: Bytes, owner: Address[LineReceiver]) Result[Bytes, String] do
  match bytes.find(data, b"\\n") do
    Some(at) when at <= MOST_LINE -> do
      line = strings.from_bytes(without_return(bytes.slice(data, 0, at))) |> results.map_err(_ -> "a line is no text in UTF-8")?
      cast Line(line) on owner
      take_lines(bytes.slice(data, at + 1, bytes.length(data)), owner)
    end
    None when bytes.length(data) <= MOST_LINE -> Ok(data)
    _ -> Err("a line is longer than #{MOST_LINE} bytes")
  end
end

fn without_return(line: Bytes) Bytes do
  last = bytes.length(line) - 1
  if bytes.at(line, last) == Some(13) do bytes.slice(line, 0, last) else line end
end

fn begin_lines(start: fn(Address[LineSocket]) Address[LineReceiver], lines: Address[LineSocket]) Address[LineReceiver] do
  owner = start(lines)
  watch(owner)
  tell_end(owner)
  owner
end

## Connects to a port of a host. When this function returns, the server
## that \`start\` returns is running. After a timeout of 10 seconds it is an \`Err\`.
pub fn connect(host: String, port: Int, start: fn(Address[Socket]) Address[Connection]) Result[Address[Socket], String] do
  Ok(connected(dial(host, port)?, start))
end

## Connects to the Unix socket at a path, like \`connect\`.
pub fn connect_unix(path: String, start: fn(Address[Socket]) Address[Connection]) Result[Address[Socket], String] do
  Ok(connected(dial_unix(path)?, start))
end

fn connected(number: Int, start: fn(Address[Socket]) Address[Connection]) Address[Socket] do
  socket = spawn Socket(Handle(number:), start)
  # The reply comes as soon as the actor of the program is running.
  call Begin on socket
  socket
end

## A connection that is read on demand, like an open file: for request-response protocols, where one side asks and
## the other answers. It is closed along with the actor that opened it.
##
## \`\`\`eciton
## #| import tcp
## #| fn work() Result[Void, String] do
## connection = tcp.open("example.com", 7)?
## call Write(b"hello") on connection?
## answer = call Read on connection?      # Some(b"hello"), and None at the end
## #|   io.print(answer)
## #|   Ok()
## #| end
## \`\`\`
pub actor OpenConnection(handle: Handle, owner: Address) do
  state number: Int = hold(handle.number, owner)

  ## Reads the next bytes, in pieces of any size. It waits without a limit, so the caller sets a
  ## timeout. Returns \`None\` at the end of the stream.
  on Read() Result[Option[Bytes], String], do: pull_forever(number)

  ## Reads the next bytes, or returns an \`Err\` if none arrive within a timeout in milliseconds.
  on Read(limit: Int) Result[Option[Bytes], String], do: pull(number, limit)

  ## Reads the next line, without its line break, or returns an \`Err\` if it does not come within a timeout in
  ## milliseconds. Returns \`None\` at the end of the stream. A line of more than 64 KB, one that is not valid UTF-8, and an end
  ## in the middle of a line are an \`Err\`.
  on ReadLine(limit: Int) Result[Option[String], String], do: pull_line(number, limit)

  ## Sends bytes. When the reply comes, they are on their way.
  on Write(data: Bytes) Result[Void, String], do: push(number, data)

  ## Upgrades the connection to TLS, for protocols that start unencrypted (STARTTLS). The certificate of the
  ## other side has to be valid for \`host\`. After an \`Err\` the connection cannot be used any more.
  on Secure(host: String) Result[Void, String], do: secure(number, host, "")

  ## The same, but trusts only the certificates in a file.
  on Secure(host: String, certificates: String) Result[Void, String], do: secure(number, host, certificates)

  ## Returns \`true\` if the connection is still open, and has no unread data. So an idle connection
  ## can be reused, as in a pool.
  on IsQuiet() Bool, do: is_quiet(number)

  ## Returns the address of the other side, like \`127.0.0.1:50312\`.
  on Peer() String, do: peer(number)

  ## Closes the connection, after all messages that were sent before.
  on Close(), do: stop
  on Down(_, _), do: stop
end

## Connects to a port of a host, for reading on demand. After a timeout of
## 10 seconds it is an \`Err\`.
pub fn open(host: String, port: Int) Result[Address[OpenConnection], String] do
  number = dial(host, port)?
  Ok(spawn OpenConnection(Handle(number:), opener()))
end

## Connects to the Unix socket at a path, for reading on demand.
pub fn open_unix(path: String) Result[Address[OpenConnection], String] do
  number = dial_unix(path)?
  Ok(spawn OpenConnection(Handle(number:), opener()))
end

fn hold(number: Int, owner: Address) Int do
  own(number)
  watch(owner)
  number
end

fn listen(port: Int) Handle, do: listen_with(bind(port))

fn listen_with(number: Int) Handle do
  own(number)
  await(number)
  Handle(number:)
end

fn listen(port: Int, certificate: Certificate) Handle do
  handle = listen(port)
  show(handle.number, certificate.chain, certificate.key)
  handle
end

# Returns after a number of connections, so the Listener can process its messages too.
fn take(listener: Int, start: fn(Address[Socket]) Address[Connection], most: Int)
fn take(listener, _, 0), do: await(listener)
fn take(listener, start, most) do
  match accept(listener) do
    Some(number) -> do
      cast Begin on (spawn Socket(Handle(number:), start))
      take(listener, start, most - 1)
    end
    None -> await(listener)
  end
end

fn begin(number: Int, start: fn(Address[Socket]) Address[Connection], socket: Address[Socket]) Address[Connection] do
  own(number)
  welcome(number)
  owner = start(socket)
  watch(owner)
  tell_end(owner)
  owner
end
`,

  terminal: `# The terminal of the program, for apps that react to every key, like an editor or a menu. For a program that only
# prints and asks for a line, \`io\` is enough.
#
# \`\`\`eciton
# actor Menu(terminal: Address[Terminal]) do
#   on Key(key: Key) do
#     match key do
#       ArrowUp -> io.write("up\\n")
#       Char(text) -> io.write("#{text}\\n")
#       # Nothing happens by itself, so an app has to end when somebody presses Ctrl-C.
#       Ctrl("c") -> cast Close on terminal
#       _ -> None
#     end
#   end
#   on Pasted(text: String), do: io.write(text)
#   on Mouse(_: Mouse), do: None
#   on Resized(_: Size), do: None
# end
#
# fn main() do
#   match terminal.run(terminal -> spawn Menu(terminal)) do
#     Ok(_) -> io.print("bye")
#     Err(why) -> io.print(why)
#   end
# end
# \`\`\`
#
# Write with \`io.write\`, and move the cursor and set colours with the escape sequences of terminals. \`strings.width\` says
# how many columns a text takes. However the program ends, the terminal is as it was before.

import actors
import bytes
import lists
import strings
import time

## The size of the window, in characters.
pub struct Size do
  rows: Int
  columns: Int
end

## A key. With Shift, Ctrl or Alt, arrows and the other keys without a letter are the same as without.
pub type Key =
  ## One character, also a space, as the keyboard makes it: with Shift it is \`A\`.
  | Char(text: String)
  ## A letter with Ctrl, in lower case. Terminals send the same for Ctrl-I and Tab, Ctrl-M and Enter, and Ctrl-H and Backspace.
  | Ctrl(letter: String)
  ## A character with Alt.
  | Alt(text: String)
  | Enter
  | Tab
  ## Tab with Shift.
  | BackTab
  | Backspace
  | Escape
  | ArrowUp
  | ArrowDown
  | ArrowLeft
  | ArrowRight
  | Home
  | End
  | PageUp
  | PageDown
  | Insert
  | Delete
  ## \`Function(1)\` is F1.
  | Function(number: Int)
  ## Only with \`releases: true\`: the key is not pressed any more. A character is the one without Shift, Ctrl or Alt.
  | Released(key: Key)

## What happened with the mouse, and where. Rows and columns count from 0.
pub struct Mouse do
  kind: MouseKind
  row: Int
  column: Int
  ## The button of \`Press\` and \`Release\`. With \`Move\`, the one that is down, or \`NoButton\`.
  button: MouseButton = NoButton
end

## A button of the mouse.
pub type MouseButton =
  | LeftButton
  | MiddleButton
  | RightButton
  | NoButton

## What the mouse did.
pub type MouseKind =
  | Press
  | Release
  | ScrollUp
  | ScrollDown
  ## Only with \`mouse_moves: true\`.
  | Move

## The program has an actor for the terminal, which implements this protocol.
pub protocol Receiver do
  on Key(key: Key)
  ## Somebody pasted a text. Its keys do not come one by one.
  on Pasted(text: String)
  ## Only with \`mouse: true\`.
  on Mouse(mouse: Mouse)
  on Resized(size: Size)
end

## How to use the terminal.
pub struct Settings do
  ## Whether the app has a screen of its own, which is empty at first. What was there before comes back at the end.
  full_screen: Bool = false
  ## Whether clicks come to the app. Then nobody can select text with the mouse as usual.
  mouse: Bool = false
  ## Whether the app also gets a \`Move\` for each character that the mouse passes. This includes \`mouse\`.
  mouse_moves: Bool = false
  ## Whether the app also gets \`Released(key)\`, as for a game. It needs a terminal with the keyboard protocol of kitty, like
  ## kitty, foot, Ghostty and WezTerm. All others never send one.
  releases: Bool = false
end

## Returns whether somebody sits in front of this program: input and output are a terminal, and no file or pipe.
pub fn is_terminal() Bool, do: is_there()

extern fn is_there() Bool

## Returns the size of the window, or \`None\` if the output is no terminal.
pub extern fn size() Option[Size]

## Asks for a password or a key, and shows nothing of what is typed. If the input is no terminal, it is the next line.
pub fn read_secret(question: String) Result[String, String], do: read_hidden(question)

# Asks only when nothing is shown any more, as somebody may type at once.
extern fn read_hidden(question: String) Result[String, String]
extern fn take(full_screen: Bool, mouse: Int, releases: Bool) Result[(Int, Int), String]
# Gives back what this actor took, and nothing if that was nothing.
extern fn release()
extern fn read(keys: Int) Option[Bytes]
extern fn is_resized(bell: Int) Bool
extern fn await(handle: Int)
# Like \`monitor\`, but if the owner is gone already, \`Down\` comes at once instead of a crash.
extern fn watch(owner: Address)

## Does the same as \`open\`, and waits until the app has ended. Most programs do that in \`main\`. If the app crashed, this is an
## \`Err\` that says why, as the log went to a screen that is gone.
pub fn run(start: fn(Address[Terminal]) Address[Receiver]) Result[Void, String], do: run(Settings(), start)

## The same with settings: \`terminal.run(terminal.Settings(full_screen: true), start)\`.
pub fn run(settings: Settings, start: fn(Address[Terminal]) Address[Receiver]) Result[Void, String] do
  terminal = spawn Terminal(settings, start)
  call Run on terminal within time.infinity
end

## Takes the terminal, so every key arrives at once. \`start\` returns the actor of the program that receives them. If one
## of the two ends, so does the other. An \`Err\` means that there is no terminal, or another actor has it.
pub fn open(start: fn(Address[Terminal]) Address[Receiver]) Result[Address[Terminal], String], do: open(Settings(), start)

## The same with settings: \`terminal.open(terminal.Settings(full_screen: true), start)\`.
pub fn open(settings: Settings, start: fn(Address[Terminal]) Address[Receiver]) Result[Address[Terminal], String] do
  terminal = spawn Terminal(settings, start)
  call Begin on terminal?
  Ok(terminal)
end

# After an Escape alone, the rest of a longer key would be there within this time.
PATIENCE = 30

## The terminal, as returned by \`open\`.
pub actor Terminal(settings: Settings, start: fn(Address[Terminal]) Address[Receiver]) do
  state handles: Option[(Int, Int)] = None
  state owner: Option[Address[Receiver]] = None
  # The beginning of a key, whose end is still on its way.
  state rest: Bytes = b""
  state count: Int = 0
  state waiting: Option[Caller[Result[Void, String]]] = None

  # One message for both, as the app can be gone before another one arrives.
  on Run Result[Void, String] from caller do
    match begin(self, settings, start) do
      Ok((handles, app)) -> next with (handles: Some(handles), owner: Some(app), waiting: Some(caller))
      Err(why) -> Err(why)
    end
  end

  on Begin Result[Void, String] do
    match begin(self, settings, start) do
      Ok((handles, app)) -> reply Ok() with (handles: Some(handles), owner: Some(app))
      Err(why) -> Err(why)
    end
  end

  ## Gives the terminal back, after all messages that were sent before.
  on Close() do
    finish(waiting, Ok())
    stop
  end

  # Something was typed, or the window has another size.
  on Ready() do
    match (handles, owner) do
      (Some((keys, bell)), Some(owner)) -> do
        if is_resized(bell) do
          match size() do
            Some(size) -> cast Resized(size) on owner
            None -> None
          end
        end
        await(bell)
        match read(keys) do
          # The window is gone.
          Some(b"") -> cast Close on self
          Some(data) -> do
            left = tell(owner, decode(rest + data, false))
            await(keys)
            if left != b"" do
              cast Settle(count + 1) on self after PATIENCE
            end
            next with (rest: left, count: count + 1)
          end
          None -> await(keys)
        end
      end
      _ -> None
    end
  end

  on Settle(number: Int) do
    match owner do
      Some(owner) when number == count and not bytes.starts_with(rest, b"\\x1b[200~") -> do
        _ = tell(owner, decode(rest, true))
        next with (rest: b"")
      end
      _ -> None
    end
  end

  on Down(_, reason) do
    answer = if reason == "normal" do Ok() else Err("the app crashed: #{reason}") end
    finish(waiting, answer)
    stop
  end
end

fn begin(terminal: Address[Terminal], settings: Settings, start: fn(Address[Terminal]) Address[Receiver]) Result[((Int, Int), Address[Receiver]), String] do
  mouse = if settings.mouse_moves do 2 elsif settings.mouse do 1 else 0 end
  match take(settings.full_screen, mouse, settings.releases) do
    Ok((keys, bell)) -> do
      app = start(terminal)
      watch(app)
      await(keys)
      await(bell)
      Ok(((keys, bell), app))
    end
    Err(why) -> do
      cast Close on terminal
      Err(why)
    end
  end
end

# The terminal is as before when somebody hears that the app has ended, so what they print stays there.
fn finish(waiting: Option[Caller[Result[Void, String]]], answer: Result[Void, String]) do
  release()
  match waiting do
    Some(caller) -> actors.reply(caller, answer)
    None -> None
  end
end

# What came, in one type, so it stays in order.
type Event =
  | Typed(key: Key)
  | Gave(text: String)
  | Moved(mouse: Mouse)

fn tell(owner: Address[Receiver], found: (List[Event], Bytes)) Bytes do
  events, left = found
  for event in events do
    match event do
      Typed(key) -> cast Key(key) on owner
      Gave(text) -> cast Pasted(text) on owner
      Moved(mouse) -> cast Mouse(mouse) on owner
    end
  end
  left
end

# The keys, and the bytes at the end that are only the beginning of one. If \`is_all\`, nothing more comes.
fn decode(data: Bytes, is_all: Bool) (List[Event], Bytes), do: decode(data, is_all, [])

fn decode(data: Bytes, is_all: Bool, done: List[Event]) (List[Event], Bytes) do
  match data do
    b"" -> (done, b"")
    <<0x1b: U8, 0x5b: U8 | rest>> -> do
      if bytes.starts_with(rest, b"200~") do
        text = bytes.slice(rest, 4, bytes.length(rest))
        return match bytes.find(text, b"\\x1b[201~") do
          Some(at) -> decode(bytes.slice(text, at + 6, bytes.length(text)), is_all, lists.append(done, Gave(pasted(bytes.slice(text, 0, at)))))
          None -> (done, data)
        end
      end
      match sequence(rest, 0) do
        Some(size) -> decode(bytes.slice(rest, size, bytes.length(rest)), is_all, done + special(bytes.slice(rest, 0, size)))
        # Nothing that a terminal sends is that long.
        None -> if is_all and rest == b"" do (lists.append(done, Typed(Alt("["))), b"") elsif is_all or bytes.length(rest) > 40 do (done, b"") else (done, data) end
      end
    end
    # Some terminals send the arrows like this, and F1 to F4.
    <<0x1b: U8, 0x4f: U8, name: U8 | rest>> -> decode(rest, is_all, done + named(name))
    <<0x1b: U8>> -> if is_all do (lists.append(done, Typed(Escape)), b"") else (done, data) end
    <<0x1b: U8, 0x1b: U8 | rest>> -> decode(<<0x1b: U8, rest: Bytes>>, is_all, lists.append(done, Typed(Escape)))
    <<0x1b: U8, 0x4f: U8>> when not is_all -> (done, data)
    <<0x1b: U8 | rest>> -> match letter(rest) do
      Some((text, after)) -> decode(after, is_all, lists.append(done, Typed(if is_plain(text) do Alt(text) else Escape end)))
      None -> if is_all do (done, b"") else (done, data) end
    end
    _ -> match letter(data) do
      Some((text, after)) -> decode(after, is_all, done + typed(text))
      None -> if is_all do (done, b"") else (done, data) end
    end
  end
end

fn pasted(data: Bytes) String do
  # A terminal sends line breaks like the key Enter.
  text = match strings.from_bytes(data) do
    Ok(text) -> text
    Err(_) -> ""
  end
  strings.replace(text, "\\r\\n", "\\n") |> strings.replace("\\r", "\\n")
end

# The first character, and the bytes after it. It can still be on its way.
fn letter(data: Bytes) Option[(String, Bytes)] do
  size = match bytes.at(data, 0) do
    Some(first) when first >= 0xf0 -> 4
    Some(first) when first >= 0xe0 -> 3
    Some(first) when first >= 0xc0 -> 2
    Some(_) -> 1
    None -> return None
  end
  if bytes.length(data) < size do
    return None
  end
  match strings.from_bytes(bytes.slice(data, 0, size)) do
    Ok(text) -> Some((text, bytes.slice(data, size, bytes.length(data))))
    # Not UTF-8, so nobody knows what it was.
    Err(_) -> Some(("", bytes.slice(data, 1, bytes.length(data))))
  end
end

fn is_plain(text: String) Bool, do: text != "" and not lists.any(strings.code_points(text), code -> code < 32 or code == 127)

fn typed(text: String) List[Event] do
  match text do
    "" -> []
    "\\r" or "\\n" -> [Typed(Enter)]
    "\\t" -> [Typed(Tab)]
    "\\u{7f}" or "\\u{8}" -> [Typed(Backspace)]
    _ -> do
      code = strings.code_points(text)[0]
      if code >= 32 do
        [Typed(Char(text))]
      elsif code >= 1 and code <= 26 do
        [Typed(Ctrl(strings.slice("abcdefghijklmnopqrstuvwxyz", code - 1, code)))]
      else
        []
      end
    end
  end
end

# The length of a sequence after \`ESC [\`, up to the letter that ends it.
fn sequence(data: Bytes, at: Int) Option[Int] do
  byte = bytes.at(data, at)?
  if byte >= 0x40 and byte <= 0x7e do Some(at + 1) else sequence(data, at + 1) end
end

fn special(data: Bytes) List[Event] do
  last = bytes.length(data) - 1
  text = match strings.from_bytes(bytes.slice(data, 0, last)) do
    Ok(text) -> text
    Err(_) -> return []
  end
  parts = strings.trim_prefix(text, "<") |> strings.split(";") |> lists.map(part -> strings.split(part, ":") |> lists.filter_map(strings.parse_int))
  numbers = lists.filter_map(parts, lists.first)
  # The protocol of kitty says after the modifiers whether the key went up.
  is_up = match parts do
    [_, [_, 3] | _] -> true
    _ -> false
  end
  found = key(parts, numbers, bytes.at(data, last))
  if is_up and bytes.at(data, last) != Some(0x4d) and bytes.at(data, last) != Some(0x6d) do
    lists.map(found, event -> match event do
      Typed(key) -> Typed(Released(key))
      _ -> event
    end)
  else
    found
  end
end

fn key(parts: List[List[Int]], numbers: List[Int], last: Option[Int]) List[Event] do
  match (last, numbers) do
    (Some(0x4d), [button, column, row]) -> mouse(button, row, column, Press)
    (Some(0x6d), [button, column, row]) -> mouse(button, row, column, Release)
    (Some(0x75), _) -> unicode(parts)
    (Some(0x5a), _) -> [Typed(BackTab)]
    (Some(0x7e), [number | _]) -> numbered(number)
    (Some(name), _) -> named(U8(name))
    (None, _) -> []
  end
end

fn mouse(button: Int, row: Int, column: Int, kind: MouseKind) List[Event] do
  match button do
    64 -> [Moved(Mouse(kind: ScrollUp, row: row - 1, column: column - 1))]
    65 -> [Moved(Mouse(kind: ScrollDown, row: row - 1, column: column - 1))]
    0 or 1 or 2 -> [Moved(Mouse(kind:, row: row - 1, column: column - 1, button: button_of(button)))]
    32 or 33 or 34 or 35 -> [Moved(Mouse(kind: Move, row: row - 1, column: column - 1, button: button_of(button - 32)))]
    _ -> []
  end
end

fn button_of(number: Int) MouseButton do
  match number do
    0 -> LeftButton
    1 -> MiddleButton
    2 -> RightButton
    _ -> NoButton
  end
end

# \`code ; modifiers : what happened ; text\`, as in the protocol of kitty.
fn unicode(parts: List[List[Int]]) List[Event] do
  code = match parts do
    [[code | _] | _] -> code
    _ -> return []
  end
  modifiers, is_up = match parts do
    [_, [all, 3] | _] -> (all - 1, true)
    [_, [all | _] | _] -> (all - 1, false)
    _ -> (0, false)
  end
  has_shift = modifiers % 2 == 1
  has_alt = modifiers / 2 % 2 == 1
  has_ctrl = modifiers / 4 % 2 == 1
  match code do
    13 or 57414 -> [Typed(Enter)]
    9 -> [Typed(if has_shift and not is_up do BackTab else Tab end)]
    127 -> [Typed(Backspace)]
    27 -> [Typed(Escape)]
    _ -> do
      # Shift and the like alone, and keys without a letter.
      text = match parts do
        [_, _, [_ | _] as codes | _] when not has_ctrl -> strings.from_code_points(codes)
        _ when code >= 32 and (code < 57344 or code > 63743) -> strings.from_code_points([code])
        _ -> None
      end
      match text do
        Some(text) when has_ctrl and not is_up -> [Typed(Ctrl(text))]
        Some(text) when has_alt and not is_up -> [Typed(Alt(text))]
        Some(text) -> [Typed(Char(text))]
        None -> []
      end
    end
  end
end

fn named(name: U8) List[Event] do
  match name do
    0x41 -> [Typed(ArrowUp)]
    0x42 -> [Typed(ArrowDown)]
    0x43 -> [Typed(ArrowRight)]
    0x44 -> [Typed(ArrowLeft)]
    0x46 -> [Typed(End)]
    0x48 -> [Typed(Home)]
    0x50 -> [Typed(Function(1))]
    0x51 -> [Typed(Function(2))]
    0x52 -> [Typed(Function(3))]
    0x53 -> [Typed(Function(4))]
    _ -> []
  end
end

fn numbered(number: Int) List[Event] do
  match number do
    1 -> [Typed(Home)]
    2 -> [Typed(Insert)]
    3 -> [Typed(Delete)]
    4 -> [Typed(End)]
    5 -> [Typed(PageUp)]
    6 -> [Typed(PageDown)]
    7 -> [Typed(Home)]
    8 -> [Typed(End)]
    _ -> do
      # The numbers of the keys F1 to F12 have gaps.
      match lists.find_index([11, 12, 13, 14, 15, 17, 18, 19, 20, 21, 23, 24], code -> code == number) do
        Some(at) -> [Typed(Function(at + 1))]
        None -> []
      end
    end
  end
end
`,

  time: `# Clocks, dates, time zones and sleeping. All durations are in milliseconds, and a moment is a Unix timestamp: the
# milliseconds since 1970. It is the same everywhere, and only a date depends on the time zone. Without
# a \`Zone\` dates are in UTC.

import lists
import maps
import math
import options
import strings

# \`infinity\`, a timeout that never expires, is here as well. No type can be written for
# it, so the checker knows it by name.

## A calendar date with a time of day. Months and days start at 1.
pub struct Date do
  year: Int
  month: Int = 1
  day: Int = 1
  hour: Int = 0
  minute: Int = 0
  second: Int = 0
  millisecond: Int = 0
end

## Suspends the current actor for \`ms\` milliseconds, or forever with \`time.infinity\`.
pub extern fn sleep(ms: Int)

## Returns the current Unix timestamp in milliseconds. The clock can be set, so measure durations with \`time.ticks\`.
pub extern fn now() Int

## Returns the milliseconds of a monotonic clock, which never goes back. Only the difference of two values has a meaning.
pub extern fn ticks() Int

## Pauses the clock of a test, so it never has to wait: time stands still while an actor runs, and as soon as all of them
## wait, it jumps to the next timer. This crashes outside of tests.
##
## \`\`\`eciton
## #| import assert
## #| import time
## test "an hour takes no time" do
##   time.pause()
##   start = time.now()
##   time.sleep(3_600_000)
##   assert.equal(time.now() - start, 3_600_000)
## end
## \`\`\`
##
## - This applies to \`time.sleep\`, \`cast ... after\`, timeouts, \`time.now\` and \`time.ticks\`, and to all that is built on
##   them, like \`cron\`, \`jobs\` and the values in \`kv\` that expire. The clock of a database itself is still that of the system.
## - While something from outside can still come, time passes as usual: there is a file, a database or another
##   program at work, or a connection or a port is open. So a \`call\` does not time out only because a query takes a while.
## - Call it first in a test. The next test begins with the usual clock again.
pub extern fn pause()

## Converts a timestamp to a date in UTC.
pub extern fn date(moment: Int) Date

## Converts a date in UTC to a timestamp. Fields out of range overflow into the next one, so the 32nd of January is
## the first of February: \`date with (day: date.day + 30)\` is 30 days later.
##
## \`\`\`eciton
## time.moment(time.Date(year: 1970, day: 2))  # => 86400000
## \`\`\`
pub extern fn moment(date: Date) Int

## Returns the day of the week, from 1 for Monday to 7 for Sunday.
##
## \`\`\`eciton
## time.weekday(0)  # => 4
## \`\`\`
pub extern fn weekday(moment: Int) Int

## Formats a timestamp as ISO 8601 in UTC: \`2026-12-24T07:27:35.599Z\`.
##
## \`\`\`eciton
## time.to_iso(0)  # => "1970-01-01T00:00:00.000Z"
## \`\`\`
pub extern fn to_iso(moment: Int) String

## Parses an ISO 8601 string like \`2026-12-24\` or \`2026-12-24T07:27:35+07:00\`, or returns \`None\` if it is
## invalid. Without an offset it is UTC.
##
## \`\`\`eciton
## time.parse_iso("1970-01-02")  # => Some(86400000)
## \`\`\`
pub extern fn parse_iso(text: String) Option[Int]

## A time zone, with its past and future changes of the clocks. \`time.zone\` returns one.
pub struct Zone do
  name: String
end

## Returns the time zone with a name like \`Asia/Jakarta\` or \`UTC\`, or an \`Err\` if it is unknown. The time zone database
## comes from the system, and in a small container the package \`tzdata\` may be missing.
##
## \`\`\`eciton
## time.zone("Asia/Jakarta")  # => Ok(Zone(name: "Asia/Jakarta"))
## time.zone("WIB")           # => Err("there is no time zone \`WIB\`. They are called like \`Asia/Jakarta\`")
## \`\`\`
pub extern fn zone(name: String) Result[Zone, String]

## Returns the time zone of this computer, or that of the variable \`TZ\`. If neither is set, it is UTC.
pub fn local_zone() Zone, do: Zone(name: local_name())

extern fn local_name() String
extern fn in_zone(shown: Int, zone: Zone) Int
extern fn iso_in_zone(moment: Int, zone: Zone) String

## Returns the offset of a time zone from UTC at a moment, in milliseconds.
##
## \`\`\`eciton
## time.offset(0, results.unwrap(time.zone("Asia/Tokyo"))) / 3_600_000  # => 9
## \`\`\`
pub extern fn offset(moment: Int, zone: Zone) Int

## Converts a timestamp to the local date and time in a zone.
pub fn date(moment: Int, zone: Zone) Date, do: date(moment + offset(moment, zone))

## Converts a local date and time in a zone to a timestamp. When clocks are set back, some times occur twice, and
## the first one is used. When they are set forward, some times are skipped, and then the result is as much later.
##
## \`\`\`eciton
## berlin = results.unwrap(time.zone("Europe/Berlin"))
## time.moment(time.Date(year: 2026, month: 7, day: 1, hour: 12), berlin) |> time.to_iso  # => "2026-07-01T10:00:00.000Z"
## \`\`\`
pub fn moment(date: Date, zone: Zone) Int, do: in_zone(moment(date), zone)

## Returns the day of the week in a zone, from 1 for Monday to 7 for Sunday.
pub fn weekday(moment: Int, zone: Zone) Int, do: weekday(moment + offset(moment, zone))

## Formats a timestamp as ISO 8601, with the local time and the offset of a zone.
##
## \`\`\`eciton
## time.to_iso(0, results.unwrap(time.zone("Asia/Tokyo")))  # => "1970-01-01T09:00:00.000+09:00"
## \`\`\`
pub fn to_iso(moment: Int, zone: Zone) String, do: iso_in_zone(moment, zone)

## Formats a timestamp in UTC by a pattern. For people, the module \`locales\` writes dates as they are used to.
##
## | In the pattern | Stands for |
## | --- | --- |
## | \`yyyy\`, \`yy\` | the year: \`2026\`, \`26\` |
## | \`MM\`, \`M\` | the month: \`07\`, \`7\` |
## | \`MMMM\`, \`MMM\` | its name: \`July\`, \`Jul\` |
## | \`dd\`, \`d\` | the day: \`05\`, \`5\` |
## | \`EEEE\`, \`EEE\` | the day of the week: \`Sunday\`, \`Sun\` |
## | \`HH\`, \`H\` | the hour from 0 to 23 |
## | \`hh\`, \`h\`, and \`a\` | the hour from 1 to 12, and \`AM\` or \`PM\` |
## | \`mm\`, \`ss\`, \`SSS\` | minutes, seconds and milliseconds |
## | \`XXX\` | the offset from UTC: \`+07:00\` or \`Z\` |
## | \`'at'\` | exactly this text. \`''\` is one quote |
##
## Everything that is no letter stands for itself. These are the patterns of Unicode, as in Java and Swift, so a year is
## \`yyyy\` and not \`YYYY\`. An unknown letter crashes.
##
## \`\`\`eciton
## time.format(0, "dd/MM/yyyy HH:mm")       # => "01/01/1970 00:00"
## time.format(0, "EEE, d MMM yyyy 'UTC'")  # => "Thu, 1 Jan 1970 UTC"
## \`\`\`
pub fn format(moment: Int, pattern: String) String, do: formatted(moment, date(moment), 0, pattern, [])

## The same with the local time of a zone.
##
## \`\`\`eciton
## time.format(0, "yyyy-MM-dd HH:mm XXX", results.unwrap(time.zone("Asia/Jakarta")))  # => "1970-01-01 07:00 +07:00"
## \`\`\`
pub fn format(moment: Int, pattern: String, zone: Zone) String, do: format(moment, pattern, zone, [])

## The same with the names of the months in another language, for \`MMMM\` and \`MMM\`. \`locales.months\` returns them.
pub fn format(moment: Int, pattern: String, zone: Zone, months: List[String]) String do
  formatted(moment, date(moment, zone), offset(moment, zone), pattern, months)
end

fn formatted(moment: Int, date: Date, ahead: Int, pattern: String, months: List[String]) String do
  day = weekday(moment + ahead) - 1
  parts_of(pattern)
    |> lists.map(part -> match part do
      Plain(text) -> text
      Field("yyyy") -> strings.pad_start("#{date.year}", 4, "0")
      Field("yy") -> two(math.mod(date.year, 100))
      Field("MMMM") -> if months == [] do MONTHS[date.month - 1] else months[date.month - 1] end
      Field("MMM") -> if months == [] do strings.slice(MONTHS[date.month - 1], 0, 3) else months[date.month - 1] end
      Field("MM") -> two(date.month)
      Field("M") -> "#{date.month}"
      Field("dd") -> two(date.day)
      Field("d") -> "#{date.day}"
      Field("EEEE") -> DAYS[day]
      Field("EEE") -> strings.slice(DAYS[day], 0, 3)
      Field("HH") -> two(date.hour)
      Field("H") -> "#{date.hour}"
      Field("hh") -> two((date.hour + 11) % 12 + 1)
      Field("h") -> "#{(date.hour + 11) % 12 + 1}"
      Field("a") -> if date.hour < 12 do "AM" else "PM" end
      Field("mm") -> two(date.minute)
      Field("ss") -> two(date.second)
      Field("SSS") -> strings.pad_start("#{date.millisecond}", 3, "0")
      Field(_) -> if ahead == 0 do "Z" else "#{if ahead < 0 do "-" else "+" end}#{two(math.abs(ahead) / 3_600_000)}:#{two(math.abs(ahead) / 60_000 % 60)}" end
    end)
    |> lists.join("")
end

## Parses a date and time in UTC by a pattern, as in \`format\`, and returns the timestamp. What the pattern does not have is
## the first possible: the 1st, or midnight. \`yy\` is a year from 1970 to 2069. Upper and lower case are the same in
## names. An \`Err\` says what is wrong, and a date that does not exist is wrong too.
##
## \`\`\`eciton
## time.parse("31/12/2026", "dd/MM/yyyy") |> results.map(time.to_iso)  # => Ok("2026-12-31T00:00:00.000Z")
## time.parse("31/02/2026", "dd/MM/yyyy")                              # => Err("\`31/02/2026\` is no date that exists")
## time.parse("2026", "dd/MM/yyyy")                                    # => Err("\`2026\` is not written like \`dd/MM/yyyy\`")
## \`\`\`
pub fn parse(text: String, pattern: String) Result[Int, String], do: parsed(text, pattern, None, [])

## The same for the local time in a zone. With \`XXX\` in the pattern, the offset in the text counts.
pub fn parse(text: String, pattern: String, zone: Zone) Result[Int, String], do: parsed(text, pattern, Some(zone), [])

## The same with the names of the months in another language, for \`MMMM\` and \`MMM\`. With \`locales.months\` and
## \`locales.short_months\`, both kinds can be there.
##
## \`\`\`eciton
## jakarta = results.unwrap(time.zone("Asia/Jakarta"))
## time.parse("17 Agustus 2026", "d MMMM yyyy", jakarta, locales.months(locales.Locale(tag: "id-ID"))) |> results.map(time.to_iso)  # => Ok("2026-08-16T17:00:00.000Z")
## \`\`\`
pub fn parse(text: String, pattern: String, zone: Zone, months: List[String]) Result[Int, String], do: parsed(text, pattern, Some(zone), months)

fn parsed(text: String, pattern: String, zone: Option[Zone], months: List[String]) Result[Int, String] do
  other = "\`#{strings.truncate(text, 40)}\` is not written like \`#{pattern}\`"
  found = read_parts(parts_of(pattern), text, if months == [] do MONTHS else months end, {}) |> options.ok_or(other)?
  get = (name, otherwise) -> options.unwrap_or(maps.get(found, name), otherwise)
  hour = match maps.get(found, "h") do
    Some(hour) when hour < 1 or hour > 12 -> return Err("\`#{strings.truncate(text, 40)}\` has no hour from 1 to 12")
    Some(hour) -> hour % 12 + get("a", 0) * 12
    None -> get("H", 0)
  end
  written = Date(year: get("y", 1970), month: get("M", 1), day: get("d", 1), hour:, minute: get("m", 0), second: get("s", 0), millisecond: get("S", 0))
  shown = moment(written)
  # Fields that are too large would go over into the next one.
  if date(shown) != written or get("E", weekday(shown)) != weekday(shown) do
    return Err("\`#{strings.truncate(text, 40)}\` is no date that exists")
  end
  Ok(match (maps.get(found, "X"), zone) do
    (Some(ahead), _) -> shown - ahead
    (None, Some(zone)) -> moment(written, zone)
    (None, None) -> shown
  end)
end

fn read_parts(parts: List[Part], text: String, months: List[String], found: Map[String, Int]) Option[Map[String, Int]] do
  match parts do
    [] -> if text == "" do Some(found) else None end
    [Plain(plain) | rest] -> if strings.starts_with(text, plain) do read_parts(rest, strings.trim_prefix(text, plain), months, found) else None end
    [Field(field) | rest] -> do
      number, left = read_field(field, text, months)?
      name = strings.slice(field, 0, 1)
      if options.unwrap_or(maps.get(found, name), number) != number do
        return None
      end
      read_parts(rest, left, months, maps.put(found, name, number))
    end
  end
end

fn read_field(field: String, text: String, months: List[String]) Option[(Int, String)] do
  match field do
    "yyyy" -> digits(text, 4, 4)
    "yy" -> options.map(digits(text, 2, 2), (year, rest) -> (if year < 70 do 2000 + year else 1900 + year end, rest))
    "SSS" -> digits(text, 3, 3)
    "MMMM" -> name_in(text, months)
    "MMM" -> name_in(text, if months == MONTHS do lists.map(MONTHS, m -> strings.slice(m, 0, 3)) else months end)
    "EEEE" -> name_in(text, DAYS)
    "EEE" -> name_in(text, lists.map(DAYS, day -> strings.slice(day, 0, 3)))
    "a" -> options.map(name_in(text, ["AM", "PM"]), (at, rest) -> (at - 1, rest))
    "XXX" -> ahead_in(text)
    "M" or "d" or "H" or "h" -> digits(text, 1, 2)
    _ -> digits(text, 2, 2)
  end
end

fn digits(text: String, least: Int, most: Int) Option[(Int, String)] do
  count = strings.slice(text, 0, most) |> strings.chars |> lists.take_while(char -> strings.contains("0123456789", char)) |> lists.length
  if count < least do
    return None
  end
  strings.parse_int(strings.slice(text, 0, count)) |> options.map(n -> (n, strings.slice(text, count, strings.length(text))))
end

# Which of the names the text begins with, from 1. The longest one that fits is meant.
fn name_in(text: String, names: List[String]) Option[(Int, String)] do
  lists.enumerate(names)
    |> lists.filter((_, name) -> name != "" and strings.lower(strings.slice(text, 0, strings.length(name))) == strings.lower(name))
    |> lists.max_by((_, name) -> strings.length(name))
    |> options.map((at, name) -> (at + 1, strings.slice(text, strings.length(name), strings.length(text))))
end

fn ahead_in(text: String) Option[(Int, String)] do
  if strings.starts_with(text, "Z") do
    return Some((0, strings.trim_prefix(text, "Z")))
  end
  sign = match strings.slice(text, 0, 1) do
    "+" -> 1
    "-" -> -1
    _ -> return None
  end
  hours, rest = digits(strings.slice(text, 1, strings.length(text)), 2, 2)?
  minutes, rest = digits(strings.trim_prefix(rest, ":"), 2, 2)?
  if hours > 23 or minutes > 59 do None else Some((sign * (hours * 60 + minutes) * 60_000, rest)) end
end

type Part =
  | Field(letters: String)
  | Plain(text: String)

FIELDS = ["yyyy", "yy", "MMMM", "MMM", "MM", "M", "dd", "d", "EEEE", "EEE", "HH", "H", "hh", "h", "a", "mm", "ss", "SSS", "XXX"]
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

fn two(n: Int) String, do: strings.pad_start("#{n}", 2, "0")

fn parts_of(pattern: String) List[Part], do: parts_from(strings.chars(pattern), [])

fn parts_from(chars: List[String], done: List[Part]) List[Part] do
  match chars do
    [] -> done
    ["'", "'" | rest] -> parts_from(rest, lists.append(done, Plain("'")))
    ["'" | rest] -> do
      text = lists.take_while(rest, char -> char != "'")
      if lists.length(text) == lists.length(rest) do
        panic("a \`'\` is missing in the pattern of a date")
      end
      parts_from(lists.drop(rest, lists.length(text) + 1), lists.append(done, Plain(lists.join(text, ""))))
    end
    [first | rest] when is_letter(first) -> do
      same = lists.take_while(rest, char -> char == first)
      field = strings.repeat(first, lists.length(same) + 1)
      if not lists.contains(FIELDS, field) do
        hint = match first do
          "Y" -> ". The year is \`yyyy\`"
          "D" -> ". The day is \`dd\`"
          _ -> ". Text stands in quotes, like \`'at'\`"
        end
        panic("\`#{field}\` is no part of a date#{hint}")
      end
      parts_from(lists.drop(rest, lists.length(same)), lists.append(done, Field(field)))
    end
    [first | rest] -> parts_from(rest, lists.append(done, Plain(first)))
  end
end

fn is_letter(char: String) Bool, do: strings.contains("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ", char)
`,

  toml: `# Decoding of TOML 1.0, the format of many configuration files. It uses the same \`Json\` as the module \`json\`.
#
# \`\`\`eciton
# struct Settings do
#   name: String
#   ports: List[Int] = []
# end
# #| fn main() do
# settings: Result[Settings, String] = toml.read("name = 'tea'\\nports = [80, 443]")
# #|   io.print(settings)
# #| end
# \`\`\`

import json
import lists
import maps
import math
import options
import regex
import results
import strings
import time

## Decodes TOML directly into a type, as \`json.read\` does. Dates and times arrive as a \`String\`, which \`time.parse_iso\` can
## read.
pub fn read[A](text: String) Result[A, String] do
  value = parse(text)?
  json.read(json.write(value))
end

# What stands in a table so far. Only the names of tables can go on with one that is there already.
type Item =
  | Value(value: Json)
  | Items(items: List[Item])
  ## \`[a.b]\` also makes \`a\`, which may still come itself. What is \`closed\` stays as it is.
  | Table(fields: Map[String, Item], is_named: Bool, is_dotted: Bool)

# The characters, and where to go on.
struct Spot do
  chars: List[String]
  i: Int
end

EMPTY = Table(fields: {}, is_named: false, is_dotted: false)

## Parses TOML into a \`Json\`, whose outermost value is always an \`Object\`. Dates and times are a \`Text\`, and \`inf\` and \`nan\`
## are an error, as JSON does not have them. The error says where
## the syntax is invalid.
##
## \`\`\`eciton
## toml.parse("[owner]\\nname = \\"Ada\\"") |> results.map(json.write)  # => Ok("{\\"owner\\":{\\"name\\":\\"Ada\\"}}")
## \`\`\`
pub fn parse(text: String) Result[Json, String] do
  chars = strings.trim_prefix(text, "\\u{feff}") |> strings.replace("\\r\\n", "\\n") |> strings.chars
  match lines(Spot(chars:, i: 0), EMPTY, []) do
    Ok(table) -> Ok(plain(table))
    Err((i, why)) -> do
      before = lists.take(chars, i)
      line = 1 + lists.count(before, char -> char == "\\n")
      Err("line #{line}: #{why}")
    end
  end
end

fn plain(item: Item) Json do
  match item do
    Value(value) -> value
    Items(items) -> Array(lists.map(items, plain))
    Table(fields, _, _) -> Object(maps.map_values(fields, plain))
  end
end

fn char(at: Spot) String, do: options.unwrap_or(lists.get(at.chars, at.i), "")
fn starts(at: Spot, text: String) Bool, do: lists.join(lists.slice(at.chars, at.i, at.i + strings.length(text)), "") == text
fn past(at: Spot, count: Int) Spot, do: at with (i: at.i + count)

fn blank(at: Spot) Spot, do: if char(at) == " " or char(at) == "\\t" do blank(past(at, 1)) else at end

fn is_control(char: String) Bool, do: lists.any(strings.code_points(char), code -> code < 32 and code != 9 or code == 127)

# The end of a comment, if there is one.
fn comment(at: Spot) Result[Spot, (Int, String)] do
  if char(at) != "#" do
    return Ok(at)
  end
  end_at = line_end(at)
  if lists.any(lists.slice(at.chars, at.i, end_at.i), is_control) do
    return Err((at.i, "this comment has a control character"))
  end
  Ok(end_at)
end

fn line_end(at: Spot) Spot, do: if char(at) == "" or char(at) == "\\n" do at else line_end(past(at, 1)) end

# Spaces, comments and empty lines.
fn gap(at: Spot) Result[Spot, (Int, String)] do
  at = comment(blank(at))?
  if char(at) == "\\n" do gap(past(at, 1)) else Ok(at) end
end

fn lines(at: Spot, root: Item, open: List[String]) Result[Item, (Int, String)] do
  at = gap(at)?
  if char(at) == "" do
    return Ok(root)
  end
  start = at.i
  if starts(at, "[[") do
    names, at = key(blank(past(at, 2)))?
    if not starts(at, "]]") do
      return Err((at.i, "\`]]\` is missing"))
    end
    root = add_table(root, names) |> results.map_err(why -> (start, why))?
    lines(ended(past(at, 2))?, root, names)
  elsif char(at) == "[" do
    names, at = key(blank(past(at, 1)))?
    if char(at) != "]" do
      return Err((at.i, "\`]\` is missing"))
    end
    root = name_table(root, names) |> results.map_err(why -> (start, why))?
    lines(ended(past(at, 1))?, root, names)
  else
    names, item, at = pair(at)?
    root = change(root, open, table -> put(table, names, item)) |> results.map_err(why -> (start, why))?
    lines(ended(at)?, root, open)
  end
end

fn ended(at: Spot) Result[Spot, (Int, String)] do
  at = comment(blank(at))?
  if char(at) == "" or char(at) == "\\n" do Ok(at) else Err((at.i, "the line has to end here")) end
end

fn pair(at: Spot) Result[(List[String], Item, Spot), (Int, String)] do
  names, at = key(at)?
  if char(at) != "=" do
    return Err((at.i, "\`=\` is missing after the key"))
  end
  item, at = value(blank(past(at, 1)), 0)?
  Ok((names, item, at))
end

# ---- keys

# \`a."b c".d\` has three parts. What follows is no space.
fn key(at: Spot) Result[(List[String], Spot), (Int, String)], do: key(at, [])

fn key(at: Spot, done: List[String]) Result[(List[String], Spot), (Int, String)] do
  name, at = match char(at) do
    "\\"" when not starts(at, "\\"\\"\\"") -> quoted(past(at, 1), at.i)?
    "'" when not starts(at, "'''") -> literal(past(at, 1), at.i)?
    _ -> do
      name = lists.drop(at.chars, at.i) |> lists.take_while(is_bare) |> lists.join("")
      if name == "" do
        return Err((at.i, "a key is missing"))
      end
      (name, past(at, strings.length(name)))
    end
  end
  at = blank(at)
  done = lists.append(done, name)
  if char(at) == "." do key(blank(past(at, 1)), done) else Ok((done, at)) end
end

fn is_bare(char: String) Bool, do: strings.contains("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_", char)

# ---- tables

# Changes the table with this name. In a list of tables, that is the last one.
fn change(item: Item, names: List[String], f: fn(Item) Result[Item, String]) Result[Item, String] do
  match (item, names) do
    (Items(items), _) when items != [] -> do
      last = lists.length(items) - 1
      Ok(Items(lists.put(items, last, change(items[last], names, f)?)))
    end
    (_, []) -> f(item)
    (Table(fields, is_named, is_dotted), [name | rest]) -> do
      inner = options.unwrap_or(maps.get(fields, name), EMPTY)
      Ok(Table(fields: maps.put(fields, name, change(inner, rest, f)?), is_named:, is_dotted:))
    end
    (_, [name | _]) -> Err("\`#{name}\` cannot be in a value")
  end
end

fn name_table(root: Item, names: List[String]) Result[Item, String] do
  outer, name = halves(names)
  change(root, outer, table -> match table do
    Table(fields, is_named, is_dotted) -> match maps.get(fields, name) do
      None -> Ok(Table(fields: maps.put(fields, name, Table(fields: {}, is_named: true, is_dotted: false)), is_named:, is_dotted:))
      Some(Table(inner, false, false)) -> Ok(Table(fields: maps.put(fields, name, Table(fields: inner, is_named: true, is_dotted: false)), is_named:, is_dotted:))
      Some(_) -> Err("\`#{lists.join(names, ".")}\` is there already")
    end
    _ -> Err("\`#{lists.join(outer, ".")}\` is no table")
  end)
end

fn add_table(root: Item, names: List[String]) Result[Item, String] do
  outer, name = halves(names)
  new = Table(fields: {}, is_named: true, is_dotted: false)
  change(root, outer, table -> match table do
    Table(fields, is_named, is_dotted) -> match maps.get(fields, name) do
      None -> Ok(Table(fields: maps.put(fields, name, Items([new])), is_named:, is_dotted:))
      Some(Items(items)) -> Ok(Table(fields: maps.put(fields, name, Items(lists.append(items, new))), is_named:, is_dotted:))
      Some(_) -> Err("\`#{lists.join(names, ".")}\` is there already")
    end
    _ -> Err("\`#{lists.join(outer, ".")}\` is no table")
  end)
end

fn halves(names: List[String]) (List[String], String) do
  last = lists.length(names) - 1
  (lists.take(names, last), names[last])
end

# \`a.b = 1\` makes the table \`a\`, or goes on with one that was made like that.
fn put(table: Item, names: List[String], item: Item) Result[Item, String] do
  match (table, names) do
    (Table(fields, is_named, is_dotted), [name]) -> do
      if maps.has_key(fields, name) do
        return Err("\`#{name}\` is there already")
      end
      Ok(Table(fields: maps.put(fields, name, item), is_named:, is_dotted:))
    end
    (Table(fields, is_named, is_dotted), [name | rest]) -> do
      inner = match maps.get(fields, name) do
        None -> Table(fields: {}, is_named: false, is_dotted: true)
        Some(Table(inner, false, true)) -> Table(fields: inner, is_named: false, is_dotted: true)
        Some(_) -> return Err("\`#{name}\` is there already")
      end
      Ok(Table(fields: maps.put(fields, name, put(inner, rest, item)?), is_named:, is_dotted:))
    end
    _ -> Err("a key is missing")
  end
end

# ---- values

MOST_DEPTH = 200

fn value(at: Spot, depth: Int) Result[(Item, Spot), (Int, String)] do
  if depth > MOST_DEPTH do
    return Err((at.i, "values are nested deeper than #{MOST_DEPTH}"))
  end
  match char(at) do
    "\\"" -> do
      text, behind = if starts(at, "\\"\\"\\"") do long_quoted(first_line(past(at, 3)), at.i, [])? else quoted(past(at, 1), at.i)? end
      Ok((Value(Text(text)), behind))
    end
    "'" -> do
      text, behind = if starts(at, "'''") do long_literal(first_line(past(at, 3)), at.i)? else literal(past(at, 1), at.i)? end
      Ok((Value(Text(text)), behind))
    end
    "[" -> array(gap(past(at, 1))?, depth, [])
    "{" -> do
      behind = blank(past(at, 1))
      if char(behind) == "}" do Ok((closed(EMPTY), past(behind, 1))) else inline(behind, depth, EMPTY) end
    end
    _ -> word(at)
  end
end

fn array(at: Spot, depth: Int, done: List[Json]) Result[(Item, Spot), (Int, String)] do
  if char(at) == "]" do
    return Ok((Value(Array(done)), past(at, 1)))
  end
  item, at = value(at, depth + 1)?
  at = gap(at)?
  done = lists.append(done, plain(item))
  match char(at) do
    "," -> array(gap(past(at, 1))?, depth, done)
    "]" -> Ok((Value(Array(done)), past(at, 1)))
    _ -> Err((at.i, "\`,\` or \`]\` is missing in a list"))
  end
end

# Nothing can be added to a table in braces later.
fn closed(table: Item) Item, do: Value(plain(table))

fn inline(at: Spot, depth: Int, table: Item) Result[(Item, Spot), (Int, String)] do
  start = at.i
  names, behind = key(at)?
  if char(behind) != "=" do
    return Err((behind.i, "\`=\` is missing after the key"))
  end
  item, behind = value(blank(past(behind, 1)), depth + 1)?
  table = put(table, names, item) |> results.map_err(why -> (start, why))?
  behind = blank(behind)
  match char(behind) do
    "," -> inline(blank(past(behind, 1)), depth, table)
    "}" -> Ok((closed(table), past(behind, 1)))
    _ -> Err((behind.i, "\`,\` or \`}\` is missing in a table"))
  end
end

# ---- texts

# A line break right after the quotes does not count.
fn first_line(at: Spot) Spot, do: if char(at) == "\\n" do past(at, 1) else at end

fn literal(at: Spot, start: Int) Result[(String, Spot), (Int, String)] do
  text = lists.drop(at.chars, at.i) |> lists.take_while(char -> char != "'" and char != "\\n")
  behind = past(at, lists.length(text))
  if char(behind) != "'" or lists.any(text, is_control) do
    return Err((start, "this string never ends, or has a control character"))
  end
  Ok((lists.join(text, ""), past(behind, 1)))
end

fn long_literal(at: Spot, start: Int) Result[(String, Spot), (Int, String)] do
  size = long_size(at, "'")
  text = lists.slice(at.chars, at.i, at.i + size)
  if not starts(past(at, size), "'''") or lists.any(text, char -> char != "\\n" and is_control(char)) do
    return Err((start, "this string never ends, or has a control character"))
  end
  Ok((lists.join(text, ""), past(at, size + 3)))
end

# So many characters until three quotes. One or two more belong to the text.
fn long_size(at: Spot, quote: String) Int, do: long_size(at, quote, 0)

fn long_size(at: Spot, quote: String, size: Int) Int do
  behind = past(at, size)
  if char(behind) == "" do
    return size
  end
  count = quotes(behind, quote, 0)
  if count >= 3 do size + math.min(count - 3, 2) else long_size(at, quote, size + 1) end
end

# How many quotes stand here, one after the other.
fn quotes(at: Spot, quote: String, count: Int) Int, do: if char(at) == quote do quotes(past(at, 1), quote, count + 1) else count end

fn quoted(at: Spot, start: Int) Result[(String, Spot), (Int, String)], do: quoted(at, start, [])

fn quoted(at: Spot, start: Int, done: List[String]) Result[(String, Spot), (Int, String)] do
  match char(at) do
    "\\"" -> Ok((lists.join(done, ""), past(at, 1)))
    "\\\\" -> do
      text, at = escaped(at)?
      quoted(at, start, lists.append(done, text))
    end
    char when char == "" or is_control(char) -> Err((start, "this string never ends, or has a control character"))
    char -> quoted(past(at, 1), start, lists.append(done, char))
  end
end

fn long_quoted(at: Spot, start: Int, done: List[String]) Result[(String, Spot), (Int, String)] do
  if starts(at, "\\"\\"\\"") do
    # One or two more belong to the text.
    more = math.min(quotes(at, "\\"", 0) - 3, 2)
    return Ok((lists.join(done, "") + strings.repeat("\\"", more), past(at, 3 + more)))
  end
  match char(at) do
    "\\\\" -> do
      # Spot the end of a line, it takes all spaces and empty lines away.
      if char(blank(past(at, 1))) == "\\n" do
        long_quoted(all_blank(past(at, 1)), start, done)
      else
        text, at = escaped(at)?
        long_quoted(at, start, lists.append(done, text))
      end
    end
    char when char == "" or char != "\\n" and is_control(char) -> Err((start, "this string never ends, or has a control character"))
    char -> long_quoted(past(at, 1), start, lists.append(done, char))
  end
end

fn all_blank(at: Spot) Spot, do: if strings.contains(" \\t\\n", char(at)) and char(at) != "" do all_blank(past(at, 1)) else at end

SIGNS = {"b": "\\u{8}", "t": "\\t", "n": "\\n", "f": "\\u{c}", "r": "\\r", "\\"": "\\"", "\\\\": "\\\\"}

fn escaped(at: Spot) Result[(String, Spot), (Int, String)] do
  sign = char(past(at, 1))
  size = match sign do
    "u" -> 4
    "U" -> 8
    _ -> 0
  end
  if size == 0 do
    text = maps.get(SIGNS, sign) |> options.ok_or((at.i, "there is no escape sequence \`\\\\#{sign}\`"))?
    return Ok((text, past(at, 2)))
  end
  digits = lists.slice(at.chars, at.i + 2, at.i + 2 + size) |> lists.join("")
  found = if regex.matches(digits, "[0-9a-fA-F]{#{size}}") do options.then(strings.parse_int(digits, 16), code -> strings.from_code_points([code])) else None end
  text = found |> options.ok_or((at.i, "\`\\\\#{sign}#{digits}\` is no character"))?
  Ok((text, past(at, 2 + size)))
end

# ---- numbers, booleans and dates

DAY = "[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])"
CLOCK = "([01][0-9]|2[0-3]):[0-5][0-9]:([0-5][0-9]|60)(\\\\.[0-9]+)?"
WHEN = "#{DAY}([Tt ]#{CLOCK}([Zz]|[+-]([01][0-9]|2[0-3]):[0-5][0-9])?)?|#{CLOCK}"
WHOLE = "[+-]?(0|[1-9](_?[0-9])*)"
FLOAT = "#{WHOLE}((\\\\.[0-9](_?[0-9])*)?([eE][+-]?[0-9](_?[0-9])*)?)"

fn word(at: Spot) Result[(Item, Spot), (Int, String)] do
  text = lists.drop(at.chars, at.i) |> lists.take_while(char -> not strings.contains(" \\t\\n,]}#", char)) |> lists.join("")
  # A date can have a space before the time.
  longer = lists.slice(at.chars, at.i, at.i + 11) |> lists.join("")
  text = if regex.matches(longer, "#{DAY} ") and regex.contains(char(past(at, 11)), "[0-9]") do
    longer + (lists.drop(at.chars, at.i + 11) |> lists.take_while(char -> not strings.contains(" \\t\\n,]}#", char)) |> lists.join(""))
  else
    text
  end
  behind = past(at, strings.length(text))
  clean = strings.replace(text, "_", "")
  if regex.matches(text, WHEN) do
    if regex.contains(text, "^[0-9]{4}-") and time.parse_iso(strings.slice(text, 0, 10)) == None do
      return Err((at.i, "there is no day \`#{strings.slice(text, 0, 10)}\`"))
    end
    return Ok((Value(Text(text)), behind))
  end
  based = [("0x", 16, "0x[0-9a-fA-F](_?[0-9a-fA-F])*"), ("0o", 8, "0o[0-7](_?[0-7])*"), ("0b", 2, "0b[01](_?[01])*")] |> lists.find((_, _, form) -> regex.matches(text, form))
  match (text, based) do
    ("true", _) -> Ok((Value(Flag(true)), behind))
    ("false", _) -> Ok((Value(Flag(false)), behind))
    (_, Some((start, base, _))) -> whole(strings.parse_int(strings.trim_prefix(clean, start), base), text, at, behind)
    _ when regex.matches(text, WHOLE) -> whole(strings.parse_int(strings.trim_prefix(clean, "+")), text, at, behind)
    _ when regex.matches(text, FLOAT) -> match strings.parse_float(strings.trim_prefix(clean, "+")) do
      Some(number) -> Ok((Value(Number(number)), behind))
      None -> Err((at.i, "\`#{text}\` is too large"))
    end
    _ when regex.matches(text, "[+-]?(inf|nan)") -> Err((at.i, "\`#{text}\` cannot be a value here, as in JSON"))
    ("", _) -> Err((at.i, "a value is missing"))
    _ -> Err((at.i, "\`#{strings.truncate(text, 30)}\` is no value. A string needs quotes"))
  end
end

fn whole(number: Option[Int], text: String, at: Spot, behind: Spot) Result[(Item, Spot), (Int, String)] do
  match number do
    Some(number) -> Ok((Value(Whole(number)), behind))
    None -> Err((at.i, "\`#{text}\` does not fit into an Int"))
  end
end
`,

  topics: `# Publish/subscribe (pub/sub). The publisher does not know the subscribers, and nobody has
# to keep a list: a page shows an order as soon as it changes, a cache invalidates its entries.
#
# \`\`\`eciton
# ORDERS: Topic[Order] = topics.topic("orders")
#
# #| struct Order do
# #|   id: Int
# #|   is_paid: Bool = false
# #| end
# actor Page do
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
# Messages only reach current subscribers, and are not stored. For delivery that must not fail, use
# \`jobs\`, and what is needed later belongs in a database.

import results

## A topic with messages of type \`T\`. The same name always means the same topic, so a
## constant is a good place for it.
pub struct Topic[T] do
  name: String
  is_across: Bool
end

extern fn opener() Address
# No value is sent at first, but the runtime needs to know its type.
extern fn begin[T](topic: Topic[T]) Result[Option[T], String]
extern fn take[T](topic: Topic[T]) Option[T]
extern fn send[T](value: T, topic: Topic[T])

## Returns the topic with this name in this program. Its values can be of any type, except for those that only have a
## meaning locally, like functions and tables.
pub fn topic[T](name: String) Topic[T], do: Topic(name:, is_across: false)

## Returns a topic for all nodes of a cluster: subscribers on other nodes get the messages too. Without a cluster
## it is like \`topic\`.
pub fn across_nodes[T](name: String) Topic[T], do: Topic(name:, is_across: true)

## Publishes a value to all subscribers, including the calling actor if it is one. It does not block, and costs next
## to nothing without subscribers.
pub fn publish[T](topic: Topic[T], value: T), do: send(value, topic)

## Subscribes to a topic, until the calling actor ends, or the returned address gets a \`Close\`.
## \`tell\` is called for every value, and usually sends a message, of a type that the receiver chooses:
## \`topics.watch(ORDERS, order -> page |> cast Changed(order))\`.
##
## - The values that one actor publishes arrive in order.
## - \`tell\` runs in its own actor. If it is too slow, up to 1,000 values or 16 MB are buffered. After
##   that the oldest ones are dropped, with a warning in the log. The publisher and other subscribers are not affected.
## - Values from another node can be lost if the connection to it breaks.
pub fn watch[T](topic: Topic[T], tell: fn(T)) Address[Watch] do
  watch = spawn Watch(opener(), () -> results.map(begin(topic), _ -> true), () -> tell_some(topic, tell, AT_ONCE))
  match call Begin on watch do
    Ok(_) -> watch
    Err(why) -> panic(why)
  end
end

# The batch size: after this many values it checks whether it should end.
AT_ONCE = 100

# Returns whether there may be more values.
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

## A subscription, as returned by \`watch\`.
pub actor Watch(owner: Address, begin: fn() Result[Bool, String], work: fn() Bool) do
  on Start, do: monitor owner

  on Begin Result[Bool, String], do: begin()

  # The runtime sends this when there are new values.
  on Ready() do
    if work() do
      cast Ready() on self
    end
  end

  ## Cancels the subscription.
  on Close(), do: stop

  on Down(_, _), do: stop
end
`,

  totp: `# Codes for a log-in with two steps: six digits that change every 30 seconds, as Google Authenticator, 1Password and other
# apps show them (RFC 6238).
#
# \`\`\`eciton
# secret = totp.new_secret()                       # store it with the user, encrypted with \`crypto.seal\`
# totp.url(secret, "Tea shop", "ada@example.com")  # show it as a QR code, once
# #| code = totp.code(secret, time.now())
# totp.check(secret, code, None) |> options.is_some  # => true
# \`\`\`

import bytes
import crypto
import lists
import math
import options
import random
import strings
import time
import urls

STEP = 30_000
LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

## Returns a random secret for one user, with 160 bits, in the letters that apps expect.
pub fn new_secret() String, do: random.bytes(20) |> bytes.to_list |> lists.chunk(5) |> lists.map(five) |> lists.join("")

# Five bytes are eight letters.
fn five(part: List[U8]) String do
  whole = lists.reduce(part, 0, (n, byte) -> n * 256 + math.to_int(byte))
  0..7 |> lists.map(i -> letter(math.shift_right(whole, 35 - 5 * i) % 32)) |> lists.join("")
end

fn letter(at: Int) String, do: strings.slice(LETTERS, at, at + 1)

fn from_letters(secret: String) Result[Bytes, String] do
  text = strings.replace(secret, " ", "") |> strings.replace("=", "") |> strings.upper
  numbers = lists.filter_map(strings.chars(text), char -> strings.find(LETTERS, char))
  if lists.length(numbers) != strings.length(text) or numbers == [] do
    return Err("a secret only has the letters A to Z and the digits 2 to 7")
  end
  _, _, done = lists.reduce(numbers, (0, 0, []), (so_far, n) -> do
    rest, size, done = so_far
    rest = rest * 32 + n
    if size + 5 >= 8 do
      left = size + 5 - 8
      (rest % math.shift_left(1, left), left, lists.append(done, U8(math.shift_right(rest, left))))
    else
      (rest, size + 5, done)
    end
  end)
  Ok(bytes.from_list(done))
end

## Returns the address that an app reads from a QR code. \`issuer\` is the name of your program, and \`account\` that of the
## user.
##
## \`\`\`eciton
## totp.url("JBSWY3DPEHPK3PXP", "Tea", "ada")  # => "otpauth://totp/Tea:ada?secret=JBSWY3DPEHPK3PXP&issuer=Tea"
## \`\`\`
pub fn url(secret: String, issuer: String, account: String) String do
  "otpauth://totp/#{urls.encode(issuer)}:#{urls.encode(account)}?secret=#{secret}&issuer=#{urls.encode(issuer)}"
end

## Returns the code at a point in time. It crashes if the secret is invalid.
##
## \`\`\`eciton
## totp.code("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 59_000)  # => "287082"
## \`\`\`
pub fn code(secret: String, moment: Int) String do
  match from_letters(secret) do
    Ok(key) -> of_step(key, moment / STEP)
    Err(why) -> panic(why)
  end
end

fn of_step(key: Bytes, step: Int) String do
  hash = bytes.to_list(crypto.hmac_sha1(key, <<step: U64>>)) |> lists.map(byte -> math.to_int(byte))
  at = hash[19] % 16
  number = (hash[at] % 128) * 16_777_216 + hash[at + 1] * 65_536 + hash[at + 2] * 256 + hash[at + 3]
  strings.pad_start("#{number % 1_000_000}", 6, "0")
end

## Checks the code that a user has typed. The one before and the next one are valid too, as clocks differ. Returns the number
## of the time step if it is right: store it with the user, and hand it in as \`last\` the next time, so nobody can
## use a code twice. A code only has a million possibilities, so also limit the attempts, with \`http.Limiter\`.
##
## \`\`\`eciton
## #| secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
## step = totp.check(secret, totp.code(secret, time.now()), None)
## totp.check(secret, totp.code(secret, time.now()), step)  # => None
## \`\`\`
pub fn check(secret: String, code: String, last: Option[Int]) Option[Int] do
  key = match from_letters(secret) do
    Ok(key) -> key
    Err(why) -> panic(why)
  end
  typed = strings.bytes(strings.replace(code, " ", ""))
  now = time.now() / STEP
  [now, now - 1, now + 1]
    |> lists.filter(step -> crypto.is_same(strings.bytes(of_step(key, step)), typed))
    |> lists.find(step -> step > options.unwrap_or(last, -1))
end
`,

  traces: `# Distributed tracing: follows one request through all actors that take part in it, and into other servers.
#
# \`\`\`eciton
# #| fn charge(order: Int) Int, do: order
# #| order = 7
# receipt = traces.span("charge card", {"order": order}, () -> charge(order))
# \`\`\`
#
# It needs an OpenTelemetry collector: \`OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318\`.
# Without one, these functions do nothing and cost next to nothing.
#
# Most spans are created automatically: for each request to an \`HttpServer\`, for each request to
# another server, for each \`call\` and \`cast\` that follows from them, and for each task. Log messages of the
# program belong to the current span.

## Runs a function in its own span, with a name that says what it does. Outside of any request
## it starts a new trace.
pub fn span[A](name: String, work: fn() A) A do
  number = begin(name)
  defer finish(number)
  work()
end

## The same with attributes, which describe the span: a map, or a struct if they have different
## types.
pub fn span[A, B](name: String, values: B, work: fn() A) A do
  span(name, () -> do
    note(values)
    work()
  end)
end

## Adds attributes to the current span. In a route, that is the span of the request.
pub extern fn note[A](values: A)

## Renames the current span. In a route, that is the span of the request, which is only
## called \`GET\` without this: \`traces.rename("GET /users/:id")\`.
pub extern fn rename(name: String)

## Returns the id of the current trace, for example to show it to a user who reports a problem.
pub extern fn id() Option[String]

extern fn begin(name: String) Int
extern fn finish(number: Int)
`,

  udp: `# UDP: single packets, without a connection. A packet arrives as a whole or not at all, and nobody hears if one gets lost, so
# it is for protocols that can bear that, like DNS, metrics and games. Everything else is easier with \`tcp\`.

import dns
import lists

## One end of the exchange: an IP address and a port.
pub struct Peer do
  address: String
  port: Int
end

## The program has an actor for each \`UdpSocket\`, which implements this protocol to receive packets.
pub protocol Receiver do
  on Received(data: Bytes, from: Peer)
end

struct Packet do
  data: Bytes
  from: Peer
end

extern fn bind(address: String, port: Int) Int
extern fn own(handle: Int)
extern fn await(handle: Int)
extern fn port_of(handle: Int) Int
extern fn next_packet(handle: Int) Option[Packet]
extern fn send(handle: Int, data: Bytes, to: Peer) Result[Void, String]
# Like \`monitor\`, but if the owner is gone already, \`Down\` comes at once instead of a crash.
extern fn watch(owner: Address)
extern fn with_receipt()
extern fn tell_end(owner: Address)
extern fn leave(owner: Address)
extern fn exchange(to: Peer, data: Bytes, limit: Int) Result[Bytes, String]

## Sends a packet and waits for one packet back from there, with a timeout in milliseconds. \`host\` is a name or an
## address. Without a response it is an \`Err\`, and the caller decides whether to ask again.
pub fn ask(host: String, port: Int, data: Bytes, limit: Int) Result[Bytes, String] do
  exchange(Peer(address: host, port:), data, limit)
end

## Looks up a host, for \`Send\`.
##
## \`\`\`eciton
## udp.peer("127.0.0.1", 53)  # => Ok(Peer(address: "127.0.0.1", port: 53))
## \`\`\`
pub fn peer(host: String, port: Int) Result[Peer, String] do
  match dns.addresses(host)? |> lists.first do
    Some(address) -> Ok(Peer(address:, port:))
    None -> Err("#{host} has no address")
  end
end

## A port for UDP. \`address\` is one of this machine, like \`127.0.0.1\` for programs on the same one, or \`::\` for all of
## them. Port 0 picks any free port. \`start\` returns the actor of the program that receives the packets. If one of the
## two ends, so does the other. The next packet is received when that actor has handled the last one, and the operating
## system drops what does not fit into its buffer meanwhile.
##
## \`\`\`eciton
## actor Echo(socket: Address[UdpSocket]) do
##   on Received(data: Bytes, from: Peer), do: cast Send(data, from) on socket
## end
##
## fn main() do
##   echo = spawn UdpSocket("127.0.0.1", 0, socket -> spawn Echo(socket))
##   io.print(udp.ask("localhost", call Port on echo, b"hello", 5_000))  # => Ok(b"hello")
## end
## \`\`\`
pub actor UdpSocket(address: String, port: Int, start: fn(Address[UdpSocket]) Address[Receiver]) do
  state handle: Int = listen(address, port)
  state owner: Address[Receiver] = begin(start, self)

  on Start, do: await(handle)

  ## Sends a packet to an address, as in \`Received\` or from \`udp.peer\`. It can have about 65,000 bytes, and up to 1,200
  ## get through every network. An \`Err\` means that it was not sent, and \`Ok\` not that it arrived.
  on Send(data: Bytes, to: Peer) Result[Void, String], do: send(handle, data, to)

  ## Returns the port.
  on Port() Int, do: port_of(handle)

  ## Closes the port, after all messages that were sent before.
  on Close(), do: leave(owner)

  # There may be a packet, or the owner has handled the last one.
  on Ready() do
    match next_packet(handle) do
      Some(packet) -> do
        with_receipt()
        cast Received(packet.data, packet.from) on owner
      end
      None -> await(handle)
    end
  end

  on Down(_, _), do: leave(owner)
end

fn listen(address: String, port: Int) Int do
  handle = bind(address, port)
  own(handle)
  handle
end

fn begin(start: fn(Address[UdpSocket]) Address[Receiver], socket: Address[UdpSocket]) Address[Receiver] do
  owner = start(socket)
  watch(owner)
  tell_end(owner)
  owner
end
`,

  urls: `# URLs: their parts, query parameters, and percent-encoding. \`http\` reads its addresses with the same code, so a host that a program
# has checked is the one that is connected to.
#
# \`\`\`eciton
# url = urls.parse("https://shop.example/search?q=green+tea&page=2") |> results.unwrap
# io.print(url.host, url.path)                      # => shop.example /search
# urls.get(url, "q")                                # => Some("green tea")
# url |> urls.put("page", "3") |> urls.write        # => "https://shop.example/search?q=green%20tea&page=3"
# \`\`\`

import lists
import maps
import options
import regex
import results
import strings

## The parts of a URL. \`path\` is as written, so a \`/\` within a segment stays \`%2F\`. All others are decoded. \`port\` is \`None\` if
## the URL has none, and the usual one of the scheme applies.
pub struct Url do
  scheme: String = "https"
  host: String
  port: Option[Int] = None
  path: String = "/"
  query: List[(String, String)] = []
  fragment: Option[String] = None
  user: Option[String] = None
  password: Option[String] = None
end

extern fn split(text: String) Result[List[Option[String]], String]

extern fn pairs(query: String) Result[List[(String, String)], String]

## Parses an absolute URL, with a scheme and \`://\`. Scheme and host become lower case, and characters that need it are
## percent-encoded. An address without a host, like \`mailto:ada@example.com\`, is an \`Err\`, and so are names
## with letters outside of ASCII, which have to be written in Punycode.
##
## \`\`\`eciton
## urls.parse("postgres://app:s%40fe@db:5432/shop") |> results.map(url -> (url.host, url.port, url.password))  # => Ok(("db", Some(5432), Some("s@fe")))
## urls.parse("shop.example")  # => Err("an address starts with a scheme, like https://")
## \`\`\`
pub fn parse(text: String) Result[Url, String] do
  parts = split(text)?
  part = i -> parts[i]
  user, password = match part(1) do
    None -> (None, None)
    Some(both) -> match strings.split_once(both, ":") do
      Some((user, password)) -> (Some(decode(user)), Some(decode(password)))
      None -> (Some(decode(both)), None)
    end
  end
  Ok(Url(
    scheme: options.unwrap_or(part(0), ""),
    host: options.unwrap_or(part(2), ""),
    port: part(3) |> options.then(strings.parse_int),
    path: options.unwrap_or(part(4), ""),
    query: decode_query(options.unwrap_or(part(5), ""))?,
    fragment: options.map(part(6), decode),
    user:,
    password:,
  ))
end

## Returns a URL as a string. Everything is encoded where it needs to be.
##
## \`\`\`eciton
## urls.write(urls.Url(host: "shop.example", path: "/tea", query: [("sort", "price & name")]))  # => "https://shop.example/tea?sort=price%20%26%20name"
## \`\`\`
pub fn write(url: Url) String do
  user = match (url.user, url.password) do
    (None, None) -> ""
    (user, None) -> encode(options.unwrap_or(user, "")) + "@"
    (user, Some(password)) -> encode(options.unwrap_or(user, "")) + ":" + encode(password) + "@"
  end
  host = if strings.contains(url.host, ":") do "[#{url.host}]" else encode(url.host) end
  port = options.map(url.port, n -> ":#{n}") |> options.unwrap_or("")
  # What is no part of a path would end it, like a \`?\`.
  path = regex.replace_with(url.path, r"[^A-Za-z0-9\\-._~!$&'()*+,;=:@%/]", m -> encode(m.text))
  slash = if path == "" or strings.starts_with(path, "/") do "" else "/" end
  query = if url.query == [] do "" else "?" + encode_query(url.query) end
  fragment = options.map(url.fragment, text -> "#" + encode(text)) |> options.unwrap_or("")
  "#{url.scheme}://#{user}#{host}#{port}#{slash}#{path}#{query}#{fragment}"
end

## Returns the first query parameter called \`name\`, or \`None\` if there is none.
pub fn get(url: Url, name: String) Option[String] do
  lists.find(url.query, (key, _) -> key == name) |> options.map(found -> found[1])
end

## Returns \`url\` with one query parameter called \`name\`. Others with this name are removed.
pub fn put(url: Url, name: String, value: String) Url do
  others = lists.filter(url.query, (key, _) -> key != name)
  at = lists.find_index(url.query, (key, _) -> key == name) |> options.unwrap_or(lists.length(others))
  url with (query: lists.insert(others, at, (name, value)))
end

## Resolves a link that stands on the page \`base\`, as a browser does it. A link that leads to no address with a host, like
## \`javascript:...\`, is an \`Err\`.
##
## \`\`\`eciton
## urls.join("https://shop.example/tea/green", "../cups?new")  # => Ok("https://shop.example/cups?new")
## \`\`\`
pub extern fn join(base: String, link: String) Result[String, String]

## Encodes a string so that it is safe in any part of a URL.
##
## \`\`\`eciton
## "/search?q=" + urls.encode("tea & jam")  # => "/search?q=tea%20%26%20jam"
## \`\`\`
pub extern fn encode(text: String) String

## Decodes percent-encoding, the inverse of \`urls.encode\`. A string that is not encoded correctly stays as it is.
##
## \`\`\`eciton
## urls.decode("tea%20%26%20jam")  # => "tea & jam"
## \`\`\`
pub extern fn decode(text: String) String

## Encodes query parameters. \`maps.entries\` turns a map into such a list.
##
## \`\`\`eciton
## urls.encode_query([("q", "tea & jam"), ("page", "2")])  # => "q=tea%20%26%20jam&page=2"
## \`\`\`
pub fn encode_query(pairs: List[(String, String)]) String do
  pairs |> lists.map((name, value) -> encode(name) + "=" + encode(value)) |> lists.join("&")
end

## Decodes query parameters, in their order. A \`+\` is a space. \`maps.from\` turns them into a map, where the last one wins.
##
## \`\`\`eciton
## urls.decode_query("q=green+tea&new")  # => Ok([("q", "green tea"), ("new", "")])
## \`\`\`
pub fn decode_query(text: String) Result[List[(String, String)], String] do
  pairs(text) |> results.map_err(_ -> "in this query, a \`%\` is not followed by two digits, or it is no UTF-8")
end
`,

  validations: `# Validation rules for the values of a type, as annotations in its declaration.
#
# \`\`\`eciton
# struct SignUp do
#   @validations.Min(Fixed(3))
#   @validations.Max(Config("MAX_NAME_LENGTH"))
#   name: String
#   @validations.Email
#   email: String
# end
# \`\`\`
#
# On their own the annotations do nothing. \`validations.json\`, \`validations.form\` and \`validations.check\` evaluate them,
# and report all errors, not only the first one. A rule is written before a field or
# before a \`newtype\`, and then it applies wherever that type is used. For an \`Option\` it only applies
# to a value in \`Some\`.
#
# For rules that no annotation can express, implement the trait \`Rules\`. All of these functions evaluate it too:
#
# \`\`\`eciton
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

## The source of the limit in a rule: a constant, or a configuration key that is looked up
## each time a value is validated.
pub type Limit =
  | Fixed(value: Int)
  | Config(key: String)

## The minimum of a number, or the minimum number of characters, bytes, items or entries.
pub annotation Min(limit: Limit)

## The maximum of a number, or the maximum number of characters, bytes, items or entries.
pub annotation Max(limit: Limit)

## A string in the format of an email address. Only sending a mail tells whether it exists.
pub annotation Email

## A string that is a URL, with \`http://\` or \`https://\`.
pub annotation Url

## A string that matches a pattern of the module \`regex\` as a whole, and the error message if it does not:
## \`@validations.Pattern(r"[a-z0-9-]+", "only has small letters, digits and \`-\`")\`.
pub annotation Pattern(pattern: String, message: String)

## A condition that has to be true, and the error message if it is not. The problem of \`Holds\` is reported for the
## whole value, and that of \`At\` for a field of it, or for something in there, like \`lines[2]\`.
pub type Rule =
  | Holds(is_true: Bool, message: String)
  | At(field: String, is_true: Bool, message: String)

## Custom rules of a type, for a value or between its fields. They apply wherever the
## type is used. All of them are evaluated each time, also if others have failed already.
pub trait Rules do
  fn of(value: Self) List[Rule]
end

## A validation error, with its path: \`address.lines[2]\`. The path of the whole value is empty.
pub struct Problem do
  path: String
  message: String
end

extern fn read[A](text: String) Result[A, List[Problem]]
extern fn read_form[A](text: String) Result[A, List[Problem]]
extern fn keys[A](value: A) List[String]

# A step of the validation, in the order of the fields: an error, or a value whose type
# has an \`impl Rules\`. \`names\` maps fields to their names in JSON, if those differ.
type Step =
  | Broken(problem: Problem)
  | Ask(path: String, names: Map[String, String], rules: fn() List[Rule])

extern fn steps[A](value: A, limits: Map[String, Int], is_json: Bool) List[Step]
extern fn placed(path: String, at: String, names: Map[String, String]) String

## Decodes JSON directly into a type, and validates it. The rules are evaluated after
## all types have been checked.
pub fn json[A](text: String) Result[A, List[Problem]], do: checked(read(text)?, _ -> None, true)

## The same for rules with a \`Config\`: \`look\` returns the limit for a key, for example by calling
## an actor. It is called once for every key. If it returns \`None\`, the rule counts as failed.
pub fn json[A](text: String, look: fn(String) Option[Int]) Result[A, List[Problem]] do
  checked(read(text)?, look, true)
end

## Decodes and validates the body of an HTML form. An empty field is \`None\` in an \`Option\`, a
## checkbox is a \`Bool\`, and a \`List\` has all fields with its name.
pub fn form[A](text: String) Result[A, List[Problem]], do: checked(read_form(text)?, _ -> None, false)

## The same for rules with a \`Config\`.
pub fn form[A](text: String, look: fn(String) Option[Int]) Result[A, List[Problem]] do
  checked(read_form(text)?, look, false)
end

## Validates an existing value, and returns it.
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

  xml: `# Reading and writing XML 1.0, as in RSS feeds, sitemaps, SOAP and the files of other programs.
#
# \`\`\`eciton
# feed = xml.parse("<feed><post id='1'>Tea &amp; cake</post><post id='2'>Milk</post></feed>")?
# xml.all(feed, "post") |> lists.map(xml.text)  # => ["Tea & cake", "Milk"]
# \`\`\`
#
# A document cannot declare entities of its own. Those can blow up a small document into gigabytes, or read files of the
# server, so \`parse\` refuses them.

import lists
import maps
import options
import strings

## An element with its attributes, in the order in which they are written. A name keeps its prefix, as in \`soap:Body\`.
pub struct Element do
  name: String
  attributes: List[(String, String)] = []
  children: List[Node] = []
end

## What is inside an element.
pub type Node =
  | Child(element: Element)
  | Text(text: String)

## Elements can be nested this deep.
MOST_DEPTH = 500

HEAD = "<?xml version=\\"1.0\\" encoding=\\"UTF-8\\"?>\\n"

# An element that is not closed yet, and the line where it begins.
struct Open do
  element: Element
  line: Int
end

## Parses a document and returns its outermost element. Comments and instructions like \`<?xml ...?>\` are left out, and
## whitespace between elements stays, as text. An \`Err\` says in which line the mistake is.
##
## \`\`\`eciton
## xml.parse("<a><b></a>")  # => Err("line 1: \`</a>\` closes \`<b>\`")
## \`\`\`
pub fn parse(text: String) Result[Element, String] do
  # In XML, every line break is a \`\\n\`.
  text = if strings.contains(text, "\\r") do strings.replace(text, "\\r\\n", "\\n") |> strings.replace("\\r", "\\n") else text end
  match strings.split(strings.trim_prefix(text, "\\u{feff}"), "<") do
    [before | pieces] -> do
      if strings.trim(before) != "" do
        return wrong(1, "a document begins with \`<\`")
      end
      read(pieces, 1 + strings.count(before, "\\n"), [], None)
    end
    [] -> wrong(1, "there is no element")
  end
end

fn wrong[A](line: Int, why: String) Result[A, String], do: Err("line #{line}: #{why}")

# A \`<\` only ever begins a tag, a comment or CDATA. So every piece is a tag without its \`<\`, and the text behind it.
fn read(pieces: List[String], line: Int, open: List[Open], done: Option[Element]) Result[Element, String] do
  match pieces do
    [] -> match (open, done) do
      ([Open(element:, line:) | _], _) -> wrong(line, "\`<#{element.name}>\` is never closed")
      (_, Some(element)) -> Ok(element)
      _ -> wrong(line, "there is no element")
    end
    ["!--" + rest | others] -> do
      _, behind, others = past(rest, others, "-->") |> options.ok_or("line #{line}: this comment never ends")?
      step(others, "", behind, line_after(pieces, others, behind, line), line_after(pieces, others, "", line), open, done)
    end
    ["![CDATA[" + rest | others] -> do
      inside, behind, others = past(rest, others, "]]>") |> options.ok_or("line #{line}: this CDATA never ends")?
      if open == [] do
        return wrong(line, "there is text outside of the outermost element")
      end
      step(others, inside, behind, line_after(pieces, others, behind, line), line_after(pieces, others, "", line), open, done)
    end
    ["?" + rest | others] -> do
      _, behind, others = past(rest, others, "?>") |> options.ok_or("line #{line}: this \`<?\` never ends")?
      step(others, "", behind, line_after(pieces, others, behind, line), line_after(pieces, others, "", line), open, done)
    end
    ["!DOCTYPE" + rest | others] -> do
      # What such a declaration has inside of \`[...]\` begins before any \`>\`.
      if strings.contains(options.unwrap_or(options.map(strings.split_once(rest, ">"), pair -> pair[0]), rest), "[") do
        return wrong(line, "a document cannot declare entities of its own")
      end
      tag, behind = strings.split_once(rest, ">") |> options.ok_or("line #{line}: this \`<!DOCTYPE\` never ends")?
      step(others, "", behind, line + strings.count(tag, "\\n"), line + strings.count(rest, "\\n"), open, done)
    end
    ["/" + rest | others] -> do
      tag, behind = strings.split_once(rest, ">") |> options.ok_or("line #{line}: \`</\` without \`>\`")?
      name = strings.trim_end(tag)
      match open do
        [] -> wrong(line, "\`</#{name}>\` closes nothing")
        [Open(element:, line: begun) | outer] -> do
          if element.name != name do
            return wrong(line, "\`</#{name}>\` closes \`<#{element.name}>\`#{if begun == line do "" else " of line #{begun}" end}")
          end
          here = line + strings.count(tag, "\\n")
          match outer do
            [] -> step(others, "", behind, here, line + strings.count(rest, "\\n"), [], Some(element))
            [_ | _] -> step(others, "", behind, here, line + strings.count(rest, "\\n"), with_child(outer, Child(element)), done)
          end
        end
      end
    end
    [piece | others] -> do
      if open == [] and done != None do
        return wrong(line, "a document has one outermost element")
      end
      if lists.length(open) >= MOST_DEPTH do
        return wrong(line, "elements are nested deeper than #{MOST_DEPTH}")
      end
      element, is_closed, behind = tag(piece, line)?
      here = line + strings.count(piece, "\\n") - strings.count(behind, "\\n")
      after = line + strings.count(piece, "\\n")
      match (is_closed, open) do
        (false, _) -> step(others, "", behind, here, after, [Open(element:, line:) | open], done)
        (true, []) -> step(others, "", behind, here, after, [], Some(element))
        (true, _) -> step(others, "", behind, here, after, with_child(open, Child(element)), done)
      end
    end
  end
end

# Takes the text behind a tag, and goes on. \`raw\` is text that has no entities.
fn step(pieces: List[String], raw: String, behind: String, line: Int, after: Int, open: List[Open], done: Option[Element]) Result[Element, String] do
  match open do
    [] when strings.trim(behind) != "" -> wrong(line, "there is text outside of the outermost element")
    [] -> read(pieces, after, open, done)
    [_ | _] -> do
      text = raw + plain(behind, line)?
      read(pieces, after, if text == "" do open else with_child(open, Text(text)) end, done)
    end
  end
end

fn with_child(open: List[Open], node: Node) List[Open] do
  match open do
    [Open(element:, line:) | outer] -> do
      children = match (node, lists.last(element.children)) do
        # Around a comment or CDATA, it is still one text.
        (Text(text), Some(Text(before))) -> lists.put(element.children, lists.length(element.children) - 1, Text(before + text))
        _ -> lists.append(element.children, node)
      end
      [Open(element: element with (children:), line:) | outer]
    end
    [] -> []
  end
end

# Everything up to \`end\`, what stands behind it, and the other pieces. A \`<\` in between split it.
fn past(first: String, others: List[String], end_mark: String) Option[(String, String, List[String])], do: past(first, others, end_mark, [])

fn past(piece: String, others: List[String], end_mark: String, before: List[String]) Option[(String, String, List[String])] do
  match (strings.split_once(piece, end_mark), others) do
    (Some((inside, behind)), _) -> Some((lists.append(before, inside) |> lists.join("<"), behind, others))
    (None, [other | rest]) -> past(other, rest, end_mark, lists.append(before, piece))
    (None, []) -> None
  end
end

# The line after some pieces, without what stands \`behind\` the last of them.
fn line_after(pieces: List[String], left: List[String], behind: String, line: Int) Int do
  taken = lists.take(pieces, lists.length(pieces) - lists.length(left))
  line + lists.sum(lists.map(taken, p -> strings.count(p, "\\n"))) - strings.count(behind, "\\n")
end

ENDS = [" ", "\\n", "\\t", "/", ">"]

# An element without its children, whether it ends at once, and the text behind the tag.
fn tag(piece: String, line: Int) Result[(Element, Bool, String), String] do
  size = ENDS |> lists.filter_map(end_mark -> strings.find(piece, end_mark)) |> lists.min |> options.ok_or("line #{line}: \`<#{strings.truncate(piece, 20) |> strings.replace("\\n", " ")}\` without \`>\`")?
  name = strings.slice(piece, 0, size)
  if not is_name(name) do
    return wrong(line, "\`<\` begins a tag. In a text, write \`&lt;\`")
  end
  attributes(name, strings.slice(piece, size, strings.length(piece)), line, [])
end

fn attributes(name: String, rest: String, line: Int, found: List[(String, String)]) Result[(Element, Bool, String), String] do
  text = strings.trim_start(rest)
  match text do
    ">" + behind -> Ok((Element(name:, attributes: found), false, behind))
    "/>" + behind -> Ok((Element(name:, attributes: found), true, behind))
    _ -> do
      key, value = strings.split_once(text, "=") |> options.ok_or("line #{line}: \`<#{name}\` without \`>\`")?
      key = strings.trim_end(key)
      if not is_name(key) or text == rest do
        return wrong(line, "an attribute of \`<#{name}>\` is written like name=\\"value\\"")
      end
      if lists.any(found, pair -> pair[0] == key) do
        return wrong(line, "\`<#{name}>\` has the attribute \`#{key}\` twice")
      end
      value = strings.trim_start(value)
      quote = strings.slice(value, 0, 1)
      if quote != "\\"" and quote != "'" do
        return wrong(line, "the value of \`#{key}\` needs quotes")
      end
      value, behind = strings.split_once(strings.slice(value, 1, strings.length(value)), quote) |> options.ok_or("line #{line}: the value of \`#{key}\` never ends")?
      # A line break or a tab in an attribute is a space, unless it is written like \`&#10;\`.
      value = strings.replace(value, "\\n", " ") |> strings.replace("\\t", " ")
      attributes(name, behind, line, lists.append(found, (key, plain(value, line)?)))
    end
  end
end

NOT_IN_NAMES = [" ", "\\n", "\\t", "/", ">", "=", "\\"", "'", "&", "!", "?", "(", ")", "[", "]", "{", "}", ";", ",", "#", "$", "%", "*", "+", "@", "^", "\`", "|", "~", "\\\\"]

fn is_name(name: String) Bool do
  first = strings.slice(name, 0, 1)
  name != "" and not strings.contains("0123456789-.", first) and not lists.any(NOT_IN_NAMES, sign -> strings.contains(name, sign))
end

NAMED = {"lt": "<", "gt": ">", "amp": "&", "quot": "\\"", "apos": "'"}

# A text without entities.
fn plain(text: String, line: Int) Result[String, String] do
  if not strings.contains(text, "&") do
    return Ok(text)
  end
  match strings.split(text, "&") do
    [first | parts] -> do
      parts = lists.map(parts, part -> entity(part, line)) |> results_of([])
      Ok(first + lists.join(parts?, ""))
    end
    [] -> Ok("")
  end
end

fn results_of(all: List[Result[String, String]], done: List[String]) Result[List[String], String] do
  match all do
    [] -> Ok(done)
    [first | rest] -> results_of(rest, lists.append(done, first?))
  end
end

fn entity(part: String, line: Int) Result[String, String] do
  name, behind = strings.split_once(part, ";") |> options.ok_or("line #{line}: a \`&\` in a text is written \`&amp;\`")?
  number = match name do
    "#x" + digits -> strings.parse_int(digits, 16)
    "#" + digits -> strings.parse_int(digits)
    _ -> None
  end
  found = match number do
    Some(code) when code >= 32 or code == 9 or code == 10 or code == 13 -> strings.from_code_points([code])
    _ -> maps.get(NAMED, name)
  end
  match found do
    Some(char) -> Ok(char + behind)
    None -> wrong(line, "there is no entity \`&#{strings.truncate(name, 20)};\`. A \`&\` in a text is written \`&amp;\`")
  end
end

## Writes a document in UTF-8. An \`Element\` without children becomes one tag, like \`<br/>\`. Names have to be valid, and so
## do not take them from users.
##
## \`\`\`eciton
## page = xml.Element(name: "url", children: [xml.Child(xml.Element(name: "loc", children: [xml.Text("/a?b&c")]))])
## xml.write(page) |> strings.lines |> lists.last  # => Some("<url><loc>/a?b&amp;c</loc></url>")
## \`\`\`
pub fn write(element: Element) String, do: HEAD + lists.join(written([], Child(element)), "")

fn written(out: List[String], node: Node) List[String] do
  match node do
    Text(text) -> lists.append(out, escape(text))
    Child(Element(name:, attributes:, children:)) -> do
      if not is_name(name) or lists.any(attributes, pair -> not is_name(pair[0])) do
        panic("\`#{name}\` or one of its attributes is no name in XML")
      end
      start = "<#{name}#{lists.map(attributes, (key, value) -> " #{key}=\\"#{escape(value) |> strings.replace("\\n", "&#10;") |> strings.replace("\\t", "&#9;")}\\"") |> lists.join("")}"
      if children == [] do
        lists.append(out, start + "/>")
      else
        lists.reduce(children, lists.append(out, start + ">"), written) |> lists.append("</#{name}>")
      end
    end
  end
end

## Escapes the characters that have a meaning in XML. \`write\` does that by itself. Control characters, which XML cannot
## contain, are left out.
##
## \`\`\`eciton
## xml.escape("a < b & c")  # => "a &lt; b &amp; c"
## \`\`\`
pub fn escape(text: String) String do
  text = lists.reduce(CONTROLS, text, (text, sign) -> if strings.contains(text, sign) do strings.replace(text, sign, "") else text end)
  text
    |> strings.replace("&", "&amp;")
    |> strings.replace("<", "&lt;")
    |> strings.replace(">", "&gt;")
    |> strings.replace("\\"", "&quot;")
    |> strings.replace("\\r", "&#13;")
end

CONTROLS = 0..31 |> lists.filter(code -> code != 9 and code != 10 and code != 13) |> lists.filter_map(code -> strings.from_code_points([code]))

## Returns all text inside of an element, also that of the elements in it.
##
## \`\`\`eciton
## xml.parse("<p>two <b>cups</b></p>") |> results.map(xml.text)  # => Ok("two cups")
## \`\`\`
pub fn text(element: Element) String do
  element.children
    |> lists.map(node -> match node do
      Text(text) -> text
      Child(inner) -> text(inner)
    end)
    |> lists.join("")
end

## Returns the first element with this name directly inside of \`element\`.
pub fn first(element: Element, name: String) Option[Element], do: lists.first(all(element, name))

## Returns all elements with this name directly inside of \`element\`.
pub fn all(element: Element, name: String) List[Element], do: lists.filter(elements(element), inner -> inner.name == name)

## Returns all elements directly inside of \`element\`, without the text between them.
pub fn elements(element: Element) List[Element] do
  lists.filter_map(element.children, node -> match node do
    Child(inner) -> Some(inner)
    Text(_) -> None
  end)
end

## Returns the value of an attribute.
##
## \`\`\`eciton
## xml.parse("<a href='/tea'/>") |> results.map(a -> xml.attribute(a, "href"))  # => Ok(Some("/tea"))
## \`\`\`
pub fn attribute(element: Element, name: String) Option[String] do
  lists.find(element.attributes, pair -> pair[0] == name) |> options.map(pair -> pair[1])
end
`,

  yaml: `# Encoding and decoding of YAML 1.2. It uses the same \`Json\` as the module \`json\`.

## Sets the name of a field or a variant in YAML, if it differs.
pub annotation Name(value: String)

## Decodes YAML 1.2 directly into a type, as \`json.read\` does.
pub extern fn read[A](text: String) Result[A, String]

## Parses YAML 1.2 into a \`Json\`. The error says where the syntax is invalid.
pub extern fn parse(text: String) Result[Json, String]

## Parses a string with several documents, separated by \`---\`.
pub extern fn parse_all(text: String) Result[List[Json], String]

## Serializes any value as YAML.
pub extern fn write[A](value: A) String
`,
};
