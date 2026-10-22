"""CLI entry: python -m idx.cli.index_listings"""

from idx.embeddings.index import main

if __name__ == "__main__":
    raise SystemExit(main())
