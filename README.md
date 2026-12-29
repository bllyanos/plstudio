# PL Studio

Design a programming language in eighteen steps and run it as you go. Every choice rewrites the sample
programs, the grammar, the token stream, the syntax tree and the scorecard.

## Run it

Needs Node.js 22.13 or newer. There is nothing to install and no build step.

```sh
npm start          # http://localhost:5173
npm run dev        # restarts when server files change
npm test
```

`PORT` changes the port. `PLSTUDIO_DB` changes the database file (default `data/plstudio.db`).

It only answers this computer. To open it to others, set `HOST=0.0.0.0` and a `PASSWORD`. A browser then asks for the
user `terium`, or the one in `LOGIN`, and that password. It goes over the network as it is, so put HTTPS in front. The `Dockerfile` makes an image that
runs like this on port 5173, with the database in the volume `/data`.

## The simulator is real

The code you see is not a template with colors on top. For each design there is a working
lexer, parser, type checker and interpreter, all driven by the same configuration:

- **Edit the code and run it.** Mistakes are reported with line numbers, in terms of your own design:
  `let x := 1` in a language that uses `=` says so.
- **Choices change behaviour.** Static languages refuse to start with a type error; dynamic ones fail
  when they reach it. Immutable bindings cannot be reassigned. Manual memory has use-after-free.
- **Concurrency runs.** Futures, channels and actors share a deterministic scheduler with a virtual clock.
  Actors can be servers in the style of GenServer, with state, `call` and `cast` built into the language.
- **Functions can have multiple clauses.** `fn fib(0), do: 0` next to `fn fib(n) when n > 1, do: ...`: clauses are tried from
  top to bottom, and in a static language they have to be exhaustive. One-line functions, guards and list patterns
  are spelled the way the rest of your language is. Message handlers can have multiple clauses too.
- **You decide about shadowing.** A name can be bound again anywhere, only in the same block, or never, and an
  unused variable is a warning, an error, or nothing. That is how `total = total + n` inside a loop gets noticed.
- **Anonymous functions have four syntaxes**, `x => …`, `x -> …`, `|x| …` or like any other function, and each can
  hold one expression or a block.
- **You decide what data looks like.** Structs, classes or algebraic data types; how a value is constructed, updated, copied, compared
  and destructured; which fields are visible in other modules. A struct can be a field of a variant, or a variant itself:
  `type Payment = Cash | Card | Voucher`. A match then has to be exhaustive.
- **You decide about numbers and strings.** Fixed-size integers such as U8, decimals, implicit conversion from Int to Float,
  rounding and division by zero, what counts as one character, and whether bytes and sets have types of their own.
- **Crashes are part of the design.** `supervisor` starts actors and restarts them by strategy, `monitor` notifies you
  when one ends, with the reason, and `link` makes two end together. Actors can live in a global `registry`, under names that
  programs build: `users("user:1")`, or `"user:1@users"` as one string.
- **Messages have types.** `registry users: User` gives an address its type, so the checker knows what may be sent
  there. An actor has to handle everything it accepts. Languages can also leave this unchecked, as Erlang does.
- **Modules and packages resolve.** One sample has several files and two packages that disagree about a version.
  Imports are looked up by your rules, versions are picked by your policy, and its tests run. Those stand next to the
  code, in a file beside it, or in a `tests` folder.

Only the timing is an estimate, since nothing is compiled, whether to machine code or to JavaScript, Go, Rust, C or Erlang.
What you pick there shows in the advice, the notes and the scores.

## What is kept

Every choice, edited sample and open view is saved as you go, and comes back with the next visit. The browser holds
a copy until the database has all of it. **Save** puts a version in the library, with its history.

`npm run export -- Tetramorium ../tetramorium-lang` writes the specification and the blueprint of a saved design into a folder.
PL Studio does not have to run for it.

## The library for services

A design with the same meaning as Tetramorium can bring a web server, SQLite, a store, jobs, YAML, cryptography and more along:
the option is **Library for services**. That library is written in the language itself. PL Studio keeps a copy of its sources, and
takes the specification from them. The simulator runs them as they are, and only implements what they declare as `extern`.

```
npm run library -- compare ../tetramorium-lang        what is new or different there, and what the simulator cannot do
npm run library -- update ../tetramorium-lang         takes the sources over
npm run library -- run ../tetramorium-lang [names]    its programs in the simulator, next to what they really print
```

Everything happens in memory. A program reaches the servers that it starts itself, over HTTP, WebSockets and TCP, but no
other host, and nothing secure. One that joins a cluster runs as three nodes, each line with the name of its node, and
the port 8080 of the second is 18080. A node is gone when its `main` ends, and there are no network partitions. Mail is composed, but not sent. The disk starts with two notes and a small folder `public`, which is also what `assets` can
take into the program. There is no SQL: a database only knows the statements of `kv` and `jobs`. A hash of
a password looks like Argon2id, but only the run that made it can check it. One topic with two types is not reported. Everything else that is missing is a clear error.

## Layout

```
server/          HTTP server and SQLite store (node:http, node:sqlite)
public/js/core/  The language engine. No DOM, runs in Node and the browser
  schema.js        Every step, field and option
  programs.js      Sample programs as syntax trees; project.js has the one with several files
  printer*.js      Tree to source, for any configuration
  lexer.js, parser*.js, checker.js, interpreter.js
  c.js             Blocks for C libraries, and the few functions of C that the simulator has
  builtins.js      The standard library, with the signatures that the checker and the spec use
  html.js          HTML templates: where a value may stand in them, and how it is escaped
  library/         The library for services: sources.js is its copy, natives.js what the simulator does for it
  macros.js        Expands macros before anything is checked
  names.js         Finds unused variables
  shapes.js        Fields, variants, defaults, type aliases and visibility of fields
  patterns.js      Joins the clauses of a function, and checks exhaustiveness and reachability
  modules.js       Splits, resolves and links files; packages.js picks versions
  grammar.js       EBNF that mirrors the parser
  specimens.js     The short example next to each option
  rules.js         What holds in every language made here; spec.js exports it with all choices
  analysis.js      Insights, scores, similar languages, advice
public/js/ui/    One module per part of the screen
test/            Runs every sample across thousands of configurations
```

To add an option, add it to `schema.js`, then teach the printer, parser and grammar about it. A field with
`when` only shows where it matters, and one with `under` appears below the option it refines. `npm test`
fails if any combination no longer parses or prints the wrong result. `under: [field]` attaches a detail to a whole
field instead of one option, and `group` gives long steps their headings. Designs saved before a setting existed get its
default, and the setting is marked as new until its step was visited.

## Data

SQLite keeps your saved languages, the last 50 versions of each, and the workspace you left open. The server
only listens on this machine. Without it (say, `public/` on a static host) everything works except saving.

## License

Licensed under either of [Apache License, Version 2.0](LICENSE-APACHE) or [MIT license](LICENSE-MIT) at your option.

Unless you explicitly state otherwise, any contribution intentionally submitted for inclusion in the work by you, as
defined in the Apache-2.0 license, shall be dual licensed as above, without any additional terms or conditions.
