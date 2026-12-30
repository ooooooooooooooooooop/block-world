import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

function hasHeadOrIndexEntries(dir) {
  try {
    execFileSync("git", ["-c", "core.quotepath=false", "rev-parse", "--verify", "HEAD"], {
      cwd: dir,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return true;
  } catch {
    // Unborn HEAD: still treat as active repo if index has tracked/staged entries
    try {
      const out = execFileSync("git", ["-c", "core.quotepath=false", "ls-files"], {
        cwd: dir,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      return out.trim().length > 0;
    } catch {
      return false;
    }
  }
}

/**
 * Resolve the nearest valid Git repository root starting from `cwd`.
 *
 * Skips nested empty/unborn `.git` directories (e.g. stray checkpoint repos inside
 * `方块长沙/.git` that have neither a HEAD commit nor index entries) whenever an
 * enclosing ancestor directory is a real Git repository with commits or tracked files.
 */
export function resolveValidGitRootWithInfo(cwd = process.cwd()) {
  if (process.env.GIT_DIR || process.env.GIT_WORK_TREE) {
    const out = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd,
      encoding: "utf8",
    });
    return { repoRoot: out.trim(), skippedNestedEmptyGit: [] };
  }

  const candidates = [];
  let dir = path.resolve(cwd);
  while (true) {
    if (fs.existsSync(path.join(dir, ".git"))) {
      candidates.push(dir);
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  if (candidates.length === 0) {
    const out = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd,
      encoding: "utf8",
    });
    return { repoRoot: out.trim(), skippedNestedEmptyGit: [] };
  }

  const skippedNestedEmptyGit = [];
  for (const candidate of candidates) {
    if (hasHeadOrIndexEntries(candidate)) {
      return { repoRoot: candidate, skippedNestedEmptyGit };
    }
    skippedNestedEmptyGit.push(candidate);
  }

  // Fallback for a standalone freshly initialized repo with no commits or staged files yet.
  return { repoRoot: candidates[0], skippedNestedEmptyGit: [] };
}

export function resolveValidGitRoot(cwd = process.cwd()) {
  return resolveValidGitRootWithInfo(cwd).repoRoot;
}

export function runGitFromValidRoot(cwd, args, options = {}) {
  const repoRoot = resolveValidGitRoot(cwd);
  const out = execFileSync("git", ["-c", "core.quotepath=false", ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    ...options,
  });
  return typeof out === "string" ? out.trim() : out;
}
