// Upstreams we forked, recorded in forks.json.
//   node scripts/forks.mjs              what each upstream changed since our base
//   node scripts/forks.mjs pull <name>  merge upstream into a copied file (kind "file") and move its base
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const recordPath = path.join(root, "forks.json");
const record = JSON.parse(fs.readFileSync(recordPath, "utf8"));

function git(cwd, ...args) {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

// Partial clone in the librarian skill's layout (~/.cache/checkouts/<host>/<org>/<repo>), fetched on every call.
function checkout(url) {
    const { host, pathname } = new URL(url);
    const dir = path.join(os.homedir(), ".cache", "checkouts", host, pathname.slice(1));
    if (fs.existsSync(dir)) {
        git(dir, "fetch", "--quiet", "origin");
    } else {
        git(root, "clone", "--quiet", "--filter=blob:none", url, dir);
    }
    return dir;
}

// The upstream commit our copy matches.
function baseOf(fork, dir) {
    switch (fork.kind) {
        case "file":
            return fork.base;
        case "subtree": {
            const body = git(root, "log", "-1", "--format=%b", `--grep=git-subtree-dir: ${fork.ours}`);
            return body.match(/git-subtree-split: (\w+)/)[1];
        }
        case "repo":
            git(dir, "fetch", "--quiet", fork.ours, fork.oursBranch);
            return git(dir, "merge-base", "FETCH_HEAD", "origin/HEAD").trim();
    }
}

function prState(pr) {
    const [repo, number] = pr.split("#");
    return execFileSync("gh", ["pr", "view", number, "-R", repo, "--json", "state", "-q", ".state"], {
        encoding: "utf8",
    }).trim();
}

function check(fork) {
    const dir = checkout(fork.upstream);
    const base = baseOf(fork, dir);
    const head = "origin/HEAD";
    const scope = fork.path ? ["--", fork.path] : [];
    const upstream = new URL(fork.upstream).pathname.slice(1);

    console.log(`=== ${fork.name} (${fork.kind}): ${upstream}${fork.path ? ` ${fork.path}` : ""} since ${base.slice(0, 12)}`);
    for (const pr of fork.prs ?? []) console.log(`    ${pr}: ${prState(pr)}`);
    const commits = git(dir, "log", "--oneline", "--no-decorate", `${base}..${head}`, ...scope).trim();
    if (!commits) {
        console.log("    no new upstream commits");
        return;
    }
    console.log(`    ${commits.split("\n").length} new upstream commit(s):`);
    for (const line of commits.split("\n")) console.log(`      ${line}`);
    console.log(`    ${git(dir, "diff", "--shortstat", base, head, ...scope).trim()}`);
    console.log(`    review: git -C ${dir} diff ${base.slice(0, 12)} ${head}${fork.path ? ` -- ${fork.path}` : ""}`);
    if (fork.pull) console.log(`    pull:   ${fork.pull}`);
}

function pull(name) {
    const fork = record.forks.find((entry) => entry.name === name);
    if (fork?.kind !== "file") throw new Error(`${name} is not a copied file (kind "file") in forks.json`);
    const dir = checkout(fork.upstream);
    const head = git(dir, "rev-parse", "origin/HEAD").trim();
    if (head === fork.base) {
        console.log(`${name}: already at upstream ${head.slice(0, 12)}`);
        return;
    }

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "forks-"));
    const basePath = path.join(tmp, "base");
    const upstreamPath = path.join(tmp, "upstream");
    fs.writeFileSync(basePath, git(dir, "show", `${fork.base}:${fork.path}`));
    fs.writeFileSync(upstreamPath, git(dir, "show", `${head}:${fork.path}`));
    const labels = ["-L", "ours", "-L", `base ${fork.base.slice(0, 12)}`, "-L", `upstream ${head.slice(0, 12)}`];
    const merge = spawnSync("git", ["merge-file", ...labels, path.join(root, fork.ours), basePath, upstreamPath], {
        encoding: "utf8",
    });
    fs.rmSync(tmp, { recursive: true });
    // git merge-file exits with the number of conflicts, or a negative number (>127 here) on error.
    if (merge.status === null || merge.status > 127) throw new Error(`git merge-file failed: ${merge.stderr}`);

    fork.base = head;
    fs.writeFileSync(recordPath, `${JSON.stringify(record, null, 4)}\n`);
    console.log(`${name}: merged upstream ${fork.base.slice(0, 12)} into ${fork.ours}; forks.json base moved`);
    if (merge.status > 0) console.log(`${merge.status} conflict(s): resolve the markers in ${fork.ours}, then commit`);
}

const [command, name] = process.argv.slice(2);
if (command === "pull") {
    pull(name);
} else {
    let failed = false;
    for (const fork of record.forks) {
        try {
            check(fork);
        } catch (error) {
            failed = true;
            console.log(`=== ${fork.name}: check failed: ${error.message}`);
        }
    }
    process.exitCode = failed ? 1 : 0;
}
