"""CLI entry: python -m idx.cli.semantic_search"""

from idx.embeddings.search import main

if __name__ == "__main__":
    raise SystemExit(main())
