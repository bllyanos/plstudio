# Master Prompt: Re-Create PL Studio (Programming Language Design Wizard & Live Simulator)

Buatkan sebuah aplikasi web interaktif bernama **PL Studio — Programming Language Design Wizard & Live Simulator**. Aplikasi ini membantu developer merancang bahasa pemrograman baru langkah demi langkah melalui wizard setup, sekaligus menyimulasikan hasil kode, token lexer, AST, tata bahasa EBNF, analisis trade-off, dan konsol eksekusi secara *real-time*.

---

## 1. Tech Stack & Aturan Teknis
- **Fleksibilitas Stack:** Kamu bebas menentukan *lightweight web stack* yang paling cocok, rapi, dan modular (misalnya Vite + TypeScript/React/Vue/Svelte, atau struktur modular Vanilla JS/TS dengan CSS/Tailwind). Aplikasi harus berjalan sepenuhnya di sisi klien (*client-side*) tanpa memerlukan backend.
- **Styling & Tema:** Dukung **Dark Mode sebagai default** serta tombol beralih ke **Light Mode**. Gunakan desain modern ala developer tools dengan palet warna gelap `studio` (`#090d16`, `#0f1624`, `#141d2e`, `#1c273d`) dipadukan dengan aksen indigo, violet, cyan, dan emerald.
- **Tipografi:** Gunakan **Inter** untuk antarmuka (UI) dan **JetBrains Mono** untuk editor kode, stream token, AST, dan EBNF.
- **Keamanan & Kompatibilitas:**
  - Pastikan semua teks dinamis aman dari XSS saat dirender.
  - Fitur salin ke clipboard harus tangguh (gunakan Clipboard API dengan fallback aman bila dijalankan di lingkungan iframe/sandbox).
  - Fitur download file menghasilkan berkas `.md` dan `.json` secara langsung di browser menggunakan `Blob`.

---

## 2. Tata Letak & Struktur Antarmuka (UI/UX)

### A. Top Navigation Bar (Sticky)
- **Kiri (Brand):** Ikon kode bergradien indigo-violet-cyan, judul **PL Studio**, subjudul *"Language Design Wizard & Live Simulator"*, serta badge dinamis yang menampilkan nama bahasa & ekstensi aktif (contoh: `Aether (.ae)`).
- **Kanan (Global Actions):**
  1. **Dropdown Presets** dengan 7 bahasa preset siap pakai:
     - `Aether` (Modern Hybrid — `.ae`)
     - `Ferro` (Rust-like Systems — `.fr`)
     - `Pyra` (Pythonic Script — `.pya`)
     - `Lambda` (Pure Functional — `.lm`)
     - `Sema` (Lisp / S-Expr — `.sm`)
     - `Gopher` (Go-like Minimal — `.gp`)
     - `Apex` (Java/TS-like OOP — `.apx`)
  2. **Tombol Randomize:** Menghasilkan kombinasi acak nama bahasa keren, ekstensi, dan seluruh opsi desain.
  3. **Tombol Theme Toggle:** Beralih antara Dark Mode dan Light Mode.
  4. **Tombol Export Spec:** Membuka modal ekspor spesifikasi (`.md` & `.json`).
- **Mobile Pane Switcher (khusus layar kecil / `< lg`):** Dua tab penuh di bawah navbar untuk berpindah antara `1. Design Wizard` dan `2. Live Simulator`.

### B. Workspace Utama (Grid 12 Kolom, `max-w-[1600px]`)
1. **Panel Kiri (6 Kolom) — Design Wizard:**
   - **Progress Card:** Menampilkan indikator langkah (contoh: `Step 1 of 8 — Identity`), persentase progres, dan grid 8 tombol pill navigasi yang bisa diklik langsung untuk melompat ke langkah mana pun.
   - **Active Step Card:** Header dengan nomor langkah, judul, deskripsi, daftar kontrol pilihan berbentuk *interactive option cards* (dengan deskripsi singkat dan radio indicator), serta footer tombol **Previous** dan **Next** (berubah menjadi **Export Spec** di langkah terakhir).
   - **Panel Design Insights & Trade-off Alerts:** Panel dinamis di bawah wizard yang menampilkan catatan sinergi (`good` warna hijau), peringatan konflik desain (`warn` warna kuning), atau info kompleksitas (`info` warna indigo) lengkap dengan penghitung jumlah catatan.

2. **Panel Kanan (6 Kolom, Sticky di Desktop) — Live Simulator:**
   - **Simulator Card** dengan 4 tab utama di header + tombol **Run Simulation** (warna emerald):
     1. **Tab `Live Code`:**
        - Toolbar pemilih 4 contoh program (`User & Errors`, `Fibonacci`, `Data Pipeline`, `Concurrency`), nama file dinamis (contoh: `user_service.ae`), dan tombol Copy Code.
        - Kanvas kode gelap (`#0b101b`) dengan *syntax highlighting* hasil lexer asli.
        - **Simulated Runtime Console** di bagian bawah yang menampilkan animasi log eksekusi pipeline langkah demi langkah, status dot, waktu eksekusi simulasi, dan output program.
     2. **Tab `Lexer & AST`:**
        - Visualisasi horizontal tahap **Compilation / Execution Pipeline** (berubah sesuai *execution model*, *typing*, dan *memory model*).
        - **Live Lexer Token Stream:** Menampilkan 45 token non-whitespace pertama sebagai badge berwarna sesuai tipe token (`keyword`, `type`, `string`, `number`, `comment`, `operator`, `ident`, `punct`) beserta total jumlah token.
        - **AST Sketch:** Representasi JSON Abstract Syntax Tree dinamis yang mencerminkan program & konfigurasi aktif.
     3. **Tab `EBNF Grammar`:**
        - Tata bahasa formal EBNF yang otomatis diperbarui sesuai seluruh aturan sintaks yang dipilih, lengkap dengan tombol **Copy EBNF**.
     4. **Tab `Scorecard`:**
        - 5 progress bar penilaian (0–100): *Runtime Performance*, *Type & Memory Safety*, *Developer Ergonomics*, *Beginner Friendliness*, dan *Compiler Build Complexity*.
        - Daftar **Closest Real-World Cousins** (bahasa nyata yang paling mirip, maksimal 4 badge).
        - Box **Recommended Implementation Stack** (saran teknologi membangun compiler/VM/transpiler sesuai *execution model*).
   - **Active Language DNA Strip:** Kartu ringkas di bawah Simulator yang menampilkan 8 pill sifat utama bahasa saat ini (*paradigm, execution, blocks, typing, memory, errors, nullSafety, concurrency*).

3. **Export Specification Modal & Toast Notifications:**
   - Modal overlay dengan tab **Markdown Spec (`.md`)** dan **JSON Blueprint (`.json`)**, area preview kode, tombol **Copy to Clipboard**, dan **Download File**.
   - Sistem **Toast Notification** animasi di pojok kanan bawah untuk umpan balik aksi (load preset, randomize, copy, download).

---

## 3. Skema Lengkap 8 Langkah Wizard

Implementasikan seluruh 8 langkah berikut beserta setiap field dan opsinya:

1. **Step 1 — Identity (`Identity & Core Philosophy`):**
   - `name` & `ext`: Input teks Nama Bahasa (default `Aether`) dan Ekstensi File (default `ae`).
   - `paradigm`: `multi` (Multi-Paradigm), `imperative` (Imperative/Procedural), `oop` (Object-Oriented), `functional` (Functional-First).
   - `execution`: `aot` (Compiled Native AOT), `vm` (Bytecode VM), `interpreted` (Tree-Walk Interpreter), `transpiled` (Transpiled to JS/C).
   - `domain`: `general` (General Purpose), `systems` (Systems & Embedded), `web` (Web & Application), `data` (Data & Scripting).

2. **Step 2 — Syntax (`Syntax & Lexical Grammar`):**
   - `blocks`: `braces` (`{ ... }`), `indent` (Indentation / Off-side), `keywords` (`do ... end`), `sexpr` (Lisp S-Expressions `( ... )`).
   - `semicolons`: `optional` (Newline / Optional), `required` (Required `;`).
   - `comments`: `slash` (`//`), `hash` (`#`), `dash` (`--`), `semi` (`;;`).
   - `naming`: `camel` (`camelCase`), `snake` (`snake_case`), `kebab` (`kebab-case`).

3. **Step 3 — Variables (`Bindings, Mutability & Nullability`):**
   - `varKeyword`: `let`, `var`, `val`, `def`, `none` (Implicit tanpa keyword).
   - `mutability`: `immutable_default` (Immutable by Default), `mutable_default` (Mutable by Default), `pure_immutable` (Purely Immutable).
   - `assignOp`: `=`, `:=`, `<-`.
   - `nullSafety`: `option` (`Option<T>`), `nullable` (`T?`), `classic_null` (`null`/`nil`).

4. **Step 4 — Types (`Type System Design`):**
   - `typing`: `static`, `dynamic`, `gradual`.
   - `inference`: `full` (Full Global), `local` (Local Inference), `explicit` (Explicit Required).
   - `typeSyntax`: `colon_suffix` (`x: Int`), `prefix` (`Int x`), `none` (No Annotations).
   - `compatibility`: `nominal`, `structural`.
   - `generics`: `angle` (`<T>`), `square` (`[T]`), `none`.

5. **Step 5 — Functions (`Functions & Control Flow`):**
   - `fnKeyword`: `fn`, `func`, `def`, `function`, `defn`.
   - `returnStyle`: `implicit` (Last Expression), `explicit` (`return` keyword).
   - `returnArrow`: `arrow` (`-> Type`), `colon` (`: Type`), `space` (` Type`), `none`.
   - `pipeOp`: `enabled` (`|>`), `disabled` (Method Chaining).
   - `matching`: `match` (Exhaustive Pattern Match), `switch` (`switch`/`case`), `if_only` (`if`/`else` only).
   - `loops`: `for_in` (`for x in iter`), `c_for` (`for (i=0; ...)`), `functional` (Higher-Order/Recursion).

6. **Step 6 — Data (`Data Structures & Abstraction`):**
   - `dataModel`: `struct_trait` (Structs + Traits), `class_oop` (Classes + Inheritance), `adt` (Algebraic Data Types).
   - `visibility`: `pub_keyword` (`pub`), `access_modifiers` (`public`/`private`), `capitalized` (Go-style Uppercase), `underscore` (`_private`).

7. **Step 7 — Runtime (`Memory, Errors & Concurrency`):**
   - `memory`: `gc` (Tracing GC), `ownership` (Ownership & Borrow Checker), `arc` (Auto Ref Counting), `manual` (`alloc`/`free`).
   - `errors`: `result` (`Result<T, E>` + `?`), `exceptions` (`try`/`catch`/`throw`), `multi_return` (`val, err`).
   - `concurrency`: `async_await` (Async/Await Futures), `csp_channels` (Goroutines & Channels), `actors` (Actor Model Mailboxes).

8. **Step 8 — Blueprint (`Language Blueprint & Next Steps`):**
   - Menampilkan kartu ringkasan seluruh konfigurasi dari langkah 1–7, tombol pintas menuju Modal Export, dan **Implementation Roadmap** 4 langkah yang dipersonalisasi sesuai pilihan user.

---

## 4. Spesifikasi Engine Simulasi (Client-Side Core Logic)

### A. Dynamic Code Generator (4 Program)
Setiap perubahan opsi pada wizard harus langsung meregenerasi kode untuk 4 sampel:
1. **`user` (User & Errors):** Mendefinisikan tipe `User` (berubah antara `struct`, `class`, atau `type` ADT), fungsi `greetUser` dengan aturan *visibility*, *borrow* `&String` (jika ownership), penanganan error (`?` + `Ok/Err`, `val, err`, atau `try/catch/except/rescue`), *null safety*, dan *branching* (`match`, `switch`, atau `if`).
2. **`fib` (Fibonacci):** Fungsi rekursif `fibonacci(n)` yang beradaptasi dengan `match` vs `if`, `implicit` vs `explicit` return, dan gaya fungsi.
3. **`pipeline` (Data Pipeline):** Memfilter nilai `>= 70`, menambah `+ 5`, lalu menjumlahkannya—beradaptasi dengan operator `|>`, rantai fungsional `.filter().map().reduce()`, loop `for..in`, atau `C-style for` sesuai `pipeOp`, `loops`, dan `mutability`.
4. **`async` (Concurrency):** Contoh fetch `/api/v1/health` yang berubah drastis antara `async`/`await`, `spawn` + `Channel` (`<-`), atau `actor` + `receive` + kirim pesan `!`, plus `free(res)` bila memori `manual`.
- **Mode Khusus S-Expression:** Jika `blocks === 'sexpr'`, gunakan generator Lisp khusus untuk keempat sampel tersebut agar hasilnya benar-benar homoikonik.
- **Konversi Identifier:** Semua nama fungsi/variabel otomatis diformat ke `camelCase`, `snake_case`, atau `kebab-case` sesuai `naming`.

### B. Real Single-Pass Lexer & Syntax Highlighter
Buat fungsi `tokenize(code, cfg)` berbasis pemindaian karakter (*character scanner*) yang mengenali:
- Whitespace, komentar dinamis sesuai `commentPrefix(cfg)`, string literal (`"` dan `'`), angka, identifier (mendukung tanda `-` saat `kebab-case`), keyword, tipe bawaan, operator multi-karakter (`|>`, `->`, `=>`, `:=`, `<-`, `==`, `!=`, `<=`, `>=`, `?.`, `??`), operator tunggal, dan tanda baca.
- Gunakan output token yang sama untuk mewarnai kode di editor dan merender badge di **Lexer Token Stream**.

### C. Analyzer Trade-off, Synergy & Simulasi Konsol
- **Aturan Insight Otomatis:**
  - `warn`: `indent` + `semicolons: required` (friksi sintaks redundan); `manual` memory + `dynamic` typing; `interpreted` + domain `systems`.
  - `info`: `memory === 'ownership'` (peringatan kompleksitas borrow checker).
  - `good`: `static` + `option` + `result` (sinergi reliabilitas tinggi); `blocks === 'sexpr'` (parser trivial & makro); `generics === 'square'` (ramah parser LL(1)).
- **Simulated Runtime Console (`Run Simulation`):**
  - Jalankan log animasi bertahap (~220ms per baris) yang mencetak simulasi CLI `$ <namabahasa> run <namafile>`, daftar tahap pipeline, verifikasi tipe/memori/null-safety `OK`, eksekusi runtime, output akhir sesuai sampel aktif, serta estimasi latensi berbeda sesuai *execution model* (`0.8ms` AOT, `4.2ms` VM, `12.6ms` lainnya).

### D. Markdown & JSON Spec Generator
- Markdown export harus mencakup 8 bagian terstruktur: Core Identity, Syntax & Grammar, Variables & Type System, Functions/Control Flow/Data, Memory/Errors/Concurrency, Sample Code (`user`), Starter EBNF Grammar, dan Scorecard + Rekomendasi Stack.

Pastikan seluruh UI terasa modern, responsif di mobile maupun desktop, struktur kode bersih/modular, tidak ada error console, dan setiap tombol/tab berfungsi penuh sejak pertama kali halaman dimuat.