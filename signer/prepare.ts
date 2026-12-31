import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const revision = "ecf3c3595832351217ebf85464bd89bd7da27b5f";
const source = "https://github.com/jveko/zsign-rs.git";
const cwd = join(import.meta.dirname, "target/zsign");
mkdirSync(cwd, { recursive: true });
const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
if (!existsSync(join(cwd, ".git"))) git("init", "-q");
if (git("rev-parse", "--show-toplevel").trim() !== cwd) throw new Error("Unexpected signer build directory.");
if (!git("rev-list", "--all").includes(revision)) git("fetch", "--depth=1", source, revision);
git("update-ref", "refs/heads/pinned", revision);
git("restore", "--source=" + revision, "--worktree", "--", "crates/zsign-core", "LICENSE");
git("apply", join(import.meta.dirname, "browser.patch"));
const crypto = join(cwd, "crates/zsign-core/src/crypto");
copyFileSync(join(import.meta.dirname, "apple-ca.rs"), join(crypto, "browser_apple_ca.rs"));
mkdirSync(join(crypto, "certificates"), { recursive: true });
for (const name of ["AppleRootCA-G2", "AppleRootCA-G3", "AppleWWDRCAG6"]) {
    copyFileSync(join(import.meta.dirname, `certificates/${name}.cer`), join(crypto, `certificates/${name}.cer`));
}
