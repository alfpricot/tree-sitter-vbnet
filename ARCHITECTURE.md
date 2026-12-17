# tree-sitter-vbnet architecture

tree-sitter-vbnet turns a Visual Basic .NET source file into a concrete syntax tree. It covers files, namespaces, types and their members, statements, expressions, LINQ queries, comments, and preprocessor lines, and it ships highlight, tag, local-name, and fold queries with Node, Rust, Python, and Go bindings.

The design choice that shapes everything else is how line breaks work. VB ends a statement at a line break, but a line break is only whitespace wherever the statement cannot end yet: after a comma, an open parenthesis, a binary operator, an attribute, an assignment, and so on. Rather than listing every place a line can continue, the grammar treats line breaks as whitespace and lets the external scanner emit a statement-ending `_newline` token only where the parser's valid-symbol list says a statement can end. One rule then covers implicit line continuation, blank lines, comment lines, and a missing final line break. The generated parser is committed so consumers never need the tree-sitter CLI.

The project owns the syntax tree and nothing past it. Names, imports, and `Option` settings carry no meaning here; that is the compiler's job. It does not run the preprocessor either: `#If`/`#Else` lines are extras, and the only conditions evaluated are those that are literally `False` or `0`, whose branches are skipped. Of the other branches of an `#If`, the first is parsed. The lines from the next `#ElseIf` or `#Else` up to the `#End If`, later `#ElseIf` and `#Else` lines included, are one `inactive_preprocessor_branch` extra, as is each skipped false branch before it. So code that repeats a declaration's opening line in each branch parses, and code in a branch that is not parsed has no tree of its own. A file it cannot parse yields `ERROR` nodes rather than a best-effort tree.

## Major components

### [grammar.js](grammar.js) and [grammar/](grammar)

`grammar.js` declares the language, its extras, the external token list, and the few conflicts resolved at parse time, and merges the rule modules. `declarations.js` holds files, namespaces, types, and members; `statements.js` the statement forms and blocks; `expressions.js` expressions, lambdas, and queries; `xml.js` XML literals and axis properties; `types.js` type names; `literals.js` literals and `identifier`, which must stay the last rule so a keyword wins a tie with it; `helpers.js` the keyword helpers and the precedence table. The order of `externals` mirrors the scanner's `TokenType` enum.

Keywords are case-insensitive regular expressions aliased to their usual spelling (`kw('Dim')`). With `identifier` as the grammar's `word` rule, tree-sitter produces a keyword only where the parser can accept it, so VB's unreserved keywords cost nothing.

### [src/scanner.c](src/scanner.c)

The external scanner. It emits the statement-ending line break described above. It also decides three cases where a line break the parser could accept as an end still continues the line:

- before a comment or processing instruction that follows an XML document literal's root element;
- before a query clause keyword (`Where`, `Order`, `Select` but not `Select Case`, ...);
- before a property's `Get`/`Set` accessors, which open a full property rather than end an auto-implemented one.

It scans these tokens itself:

- the `(Of` that opens a type argument list, so `Foo(Of T)` and `Foo(x)` part on one token of lookahead;
- the `End` of a closing line, so a bare `End` statement inside a block is a different token. A line that closes a member or type, such as `End Sub`, gets another token than one that closes a statement block, such as `End If`. That token is offered at the start of a line even where nothing can close, so recovery from an unfinished block or parenthesis can resume at the next member;
- `#` preprocessor lines at the start of a line;
- comments, `_` line continuations (an underscore after a space), and interpolated-string text and format;
- the parts of an XML literal: names in tags, text between tags, attribute values, comments, CDATA sections, processing instructions, and the `<?xml ...?>` declaration of a document literal. The last four are also scanned where an expression can start, where any other `<` is left to the generated lexer.

XML text and attribute values are scanned because a `'` in them would otherwise start a comment, and XML names because an XML name token in the generated lexer would overlap `identifier`. Comments, continuations, and `End` live in the scanner because each can start like an identifier. In the generated lexer that overlap keeps tree-sitter from moving keywords into its keyword table, which slows every token down.

An interpolated string may span lines, but its text stops before a line that closes a member or a type, so a string left open does not take the members after it. A real string holding such a line, with nothing but a comment or a `:` after it, is rejected. XML comments and processing instructions stop at the same lines, both where they are scanned and in the line-break lookahead, so one left open is not read to the end of the file; CDATA sections do not.

The scanner carries one byte of state between tokens:

- A comment or `#` line after a document literal's root element, where no line break ends a statement (inside parentheses, say), records that the literal has ended, until a token is read anywhere else.
- A token that ends with a line break records that a `#` directive comes next. The column the lexer reports resets at `\n` alone and cannot show that a line started after CR, U+2028, U+2029, or U+0085.
- A directive that opens a branch the parser does not see records that the inactive branch comes next, and which kind it is.
- A skipped false branch records that the `#ElseIf` or `#Else` after it can open a parsed one.

### Node and field names

Consumers match node kinds and field names at runtime, so a rename is a breaking change. New names follow these rules:

- `_block` names a construct that has its own `End` line (`class_block`, `namespace_block`).
- `_clause` names a part of a larger construct (`else_clause`, `elseif_clause`, `where_clause`).
- `block` is a list of statements, and the field that holds one is `body`.
- `modifiers` is the node that groups a declaration's modifiers and the field that holds it; each keyword in it is a `modifier` node.

A `case_branch_clause` is one `Case` line and its statements, and each value on that line is a `case_clause`. The branches of an `If`, `Select Case`, or `Try` are unfielded children of the statement, and a single-line `If` holds its `Else` part in an `else_clause` too.

### [src/](src)

`parser.c`, `grammar.json`, and `node-types.json` are generated from `grammar.js` by `tree-sitter generate` and committed, along with the vendored `tree_sitter/` headers.

### [queries/](queries)

`highlights.scm`, `injections.scm`, `locals.scm`, and `tags.scm`, registered in [tree-sitter.json](tree-sitter.json) together with the file type `vb`, and `indents.scm` and `folds.scm` for editors that use tree-sitter indentation and folding. Tools tests fail when a construct closed by an `End` line is missing from the indent query, or one that indents is missing from the fold query, and run `tree-sitter tags` over a fixture.

### [bindings/](bindings)

The Node addon (`binding.cc`, built by `binding.gyp`, with `index.js` and `index.d.ts`), the Rust crate (`lib.rs` and a `build.rs` that compiles the parser and scanner), the Python extension (package `tree_sitter_vbnet_modern`, distribution `tree-sitter-vbnet-modern`, built by [setup.py](setup.py) from [pyproject.toml](pyproject.toml) as one `cp311-abi3` wheel per platform), and the Go module ([go.mod](go.mod)). All expose the language; all but Go also expose the highlight, tag, local-name, and fold queries. The crate goes to crates.io and the Node package to npm and GitHub Packages. The Python package goes to PyPI while the `PUBLISH_PYPI` repository variable is `true`, and the Go module is fetched from this repository by its tags.

### [test/](test) and [tools/](tools)

`test/corpus` asserts exact tree shapes, `test/highlight` asserts highlight captures, and `test/fixtures` holds whole files that must parse with no `ERROR`, `MISSING`, or zero-width nodes. `test/node-kinds.txt` snapshots the public node kinds and their field names, and `test/parser-budget.json` holds the parse-table and keyword limits.

The `tools/` scripts run the fixture check, produce or check that snapshot, check the parser budget, and fuzz incremental reparsing. They also keep local copies of the package-contents, prebuild, and release-policy checks for `npm run check`; CI runs the shared tree-sitter-tools actions instead. `tools/bench.mjs` measures parse throughput over several corpora (statements, continued lines, comment lines, preprocessor lines, generics, interpolated strings, queries, and error recovery), so a grammar or scanner change can be compared before and after. `tools/parse-rate.mjs` reports the share of files under a directory that parse clean; the monthly `Parse rate` workflow runs it over public VB.NET code.

## External systems and data flow

There are no runtime services. Source text goes to the scanner and parser, which produce a tree that consumers walk or query.

## Build, test, release, and deploy

The `Verify` workflow ([.github/workflows/verify.yml](.github/workflows/verify.yml)) runs on pull requests, pushes to `dev` and `main`, and manual dispatch. It:

- validates the pull request title as a Conventional Commit;
- scans the working tree and Git history for secrets with Gitleaks;
- regenerates the parser, fails on drift in the generated files or the node-kind snapshot, and holds the parser to its budget;
- lints, type-checks, and format-checks the JavaScript, and runs the tooling tests;
- checks that `Cargo.toml`, `package.json`, `tree-sitter.json`, and `pyproject.toml` carry the same version;
- runs the corpus, highlight, and fixture checks, compiles the scanner with warnings as errors, and fuzzes incremental reparsing;
- runs `cargo fmt`, `clippy`, and `cargo test`, and checks the library builds on the declared minimum Rust version;
- tests the Go binding and checks the publishable package contents;
- builds and tests the Node binding on Linux, and on Windows when the change calls for it;
- installs the Python package from its sdist and tests it on Python 3.15, and on 3.11 too when the wheel build (which tests the `cp311` wheel) does not run;
- lints the workflow files with actionlint and checks every YAML file parses.

A final job rolls these up into one `Verify` status.

On a pull request, a changes job decides what to run: the `changes` action from [tree-sitter-tools](https://github.com/alfpricot/tree-sitter-tools), configured by [tree-sitter-tools.json](tree-sitter-tools.json). The version, package-contents, and roll-up checks come from tree-sitter-tools too.

- A docs-only change skips the grammar and binding jobs. Only root `*.md` files, `docs/**/*.md`, `NOTICE`, `.github/CODEOWNERS`, and `.github/dependabot.yml` count as docs.
- A title or body edit of a head that already passed skips them too.
- A draft skips every build job, and its `Verify` fails until it is marked ready.
- The Windows binding job runs only when the binding, the scanner, or other files that can behave differently there change.
- The Python binding job runs only for changes the Python package builds, ships, or tests against.
- The release wheels are built with cibuildwheel on Linux and Windows only when the Python build itself changes or the pull request targets `main`.

Pushes and manual runs run everything except the wheel build, and build the Windows binding only on pushes to `main` and manual runs. Dependabot proposes npm, Cargo, Go, pip, and GitHub Actions updates weekly against `dev`.

The `Gala release` workflow ([.github/workflows/gala-release.yml](.github/workflows/gala-release.yml)) runs [gala](https://github.com/alfpricot/gala) on pushes to `main` and on manual runs from `main` (see [.gala.toml](.gala.toml)). From the Conventional Commits since the last `v*` tag, gala:

1. bumps the version in `Cargo.toml`, `package.json`, `tree-sitter.json`, and `pyproject.toml`, and refreshes `package-lock.json`;
2. regenerates the parser, whose metadata embeds the `tree-sitter.json` version;
3. writes `CHANGELOG.md`, then commits, tags, and pushes;
4. fast-forwards `dev` to the release commit.

The workflow then dispatches the `Release` workflow ([.github/workflows/release.yml](.github/workflows/release.yml)) for the new tag; a `v*` tag push starts it too. Its verify job validates the tag with the shared release policy in a `main` checkout and re-verifies the tagged commit. The release checks (tag resolution, package contents, npm versions, prebuilds) are tree-sitter-tools actions. After the verify job, the workflow:

- builds Node prebuilds for Linux and Windows, the WASM grammar, and the Python wheels and sdist;
- publishes the crate to crates.io and the npm package to npm and GitHub Packages, once both prebuilds succeed;
- publishes the Python distributions to PyPI while the `PUBLISH_PYPI` repository variable is `true`;
- creates the GitHub Release with the WASM build and `test/node-kinds.txt` attached, plus a parse-rate report when a `Parse rate` run has measured code the release contains.

The crate and npm publishes wait for the Python build, and while `PUBLISH_PYPI` is `true` they don't run unless it succeeded or the tag has no Python build. The GitHub Release does not wait for PyPI.

The `Cleanup stale caches` workflow ([.github/workflows/cache-cleanup.yml](.github/workflows/cache-cleanup.yml)) runs daily and on demand, and deletes Actions caches belonging to closed pull requests and deleted branches. Nothing is deployed.

## Where things live

| Path | Holds |
| --- | --- |
| `grammar.js`, `grammar/` | Grammar source |
| `src/` | External scanner and the generated, committed parser |
| `queries/` | Editor and navigation queries |
| `bindings/` | Node, Rust, Python, and Go bindings |
| `test/` | Corpus, highlight and fixture tests, node-kind snapshot, parser budget |
| `tools/` | Fixture check, node-kind snapshot, parser budget, fuzz check, parse rate, and the parse benchmark. `package-check.mjs`, `prebuild-check.mjs`, and `release-policy.mjs` are local copies of checks CI now takes from tree-sitter-tools; `npm run check` and the tooling tests use them, and a release re-run of a tag cut before the move to the shared actions runs that tag's own `release.yml`, which reads them from `main` |
| `.github/` | `Verify`, `Gala release`, `Release`, `Parse rate`, and cache cleanup workflows, Dependabot and code owners |
