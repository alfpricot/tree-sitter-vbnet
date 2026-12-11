# Security policy

## Reporting a vulnerability

Do not open a public issue. Report it privately through [GitHub's private vulnerability reporting](https://github.com/alfpricot/tree-sitter-vbnet/security/advisories/new), and include what you found, how to reproduce it, and the impact you expect.

## Scope

This policy covers the grammar, the external scanner (`src/scanner.c`), the generated parser, and every package built from this repository: the `tree-sitter-vbnet` crate on crates.io, the npm package (`tree-sitter-vbnet` on npm, `@alfpricot/tree-sitter-vbnet` on GitHub Packages), the `tree-sitter-vbnet-modern` Python package, and the Go module. Memory-safety bugs, hangs, or runaway memory use on untrusted source input are in scope. The tree-sitter runtime and the consuming editor or tool are not.

## Supported versions

Only the latest release receives fixes. A fix ships as a new release cut from `main`.

## Practices

- Never commit credentials; none are needed to build or test this project.
- Keep dependencies current; Dependabot proposes npm, Cargo, Go, pip, and GitHub Actions updates weekly.
- Pin third-party GitHub Actions to a commit SHA and keep workflow permissions minimal, as `verify.yml` does.
