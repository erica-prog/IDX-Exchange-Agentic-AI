import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Repository root, with a trailing slash. */
export const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** Directory that holds the `idx` Python package. */
export const PYTHON_SRC = fileURLToPath(new URL("../../python", import.meta.url));

export function pythonBin(): string {
  if (process.env.IDX_PYTHON) return process.env.IDX_PYTHON;
  const venv = fileURLToPath(new URL("../../venv/bin/python", import.meta.url));
  return existsSync(venv) ? venv : "python3";
}

/** Environment for `python -m idx.cli.<name>` so the package resolves without installation. */
export function pythonEnv(): NodeJS.ProcessEnv {
  const existing = process.env.PYTHONPATH;
  return { ...process.env, PYTHONPATH: existing ? `${PYTHON_SRC}:${existing}` : PYTHON_SRC };
}
