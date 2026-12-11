from pathlib import Path

import pytest
from tree_sitter import Language, Parser, Query

import tree_sitter_vbnet_modern

ROOT = Path(__file__).resolve().parents[3]
LANGUAGE = Language(tree_sitter_vbnet_modern.language())


def test_parses_a_fixture():
    source = (ROOT / "test" / "fixtures" / "winforms-form.vb").read_bytes()
    tree = Parser(LANGUAGE).parse(source)
    assert tree.root_node.type == "source_file"
    assert not tree.root_node.has_error


@pytest.mark.parametrize("name", [n for n in tree_sitter_vbnet_modern.__all__ if n.endswith("_QUERY")])
def test_every_exported_query_compiles(name):
    Query(LANGUAGE, getattr(tree_sitter_vbnet_modern, name))


# The same four queries the Node binding and the Rust crate export by name;
# indents.scm and injections.scm ship as files only.
def test_exports_the_named_queries():
    exported = {n for n in tree_sitter_vbnet_modern.__all__ if n.endswith("_QUERY")}
    assert exported == {"HIGHLIGHTS_QUERY", "LOCALS_QUERY", "TAGS_QUERY", "FOLDS_QUERY"}
