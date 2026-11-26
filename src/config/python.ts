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
  // The Python workers never send mail: the mail credentials stay in this process.
  const { EMAIL_USER: _user, EMAIL_PASSWORD: _password, ...env } = process.env;
  void _user;
  void _password;
  return { ...env, PYTHONPATH: existing ? `${PYTHON_SRC}:${existing}` : PYTHON_SRC };
}
