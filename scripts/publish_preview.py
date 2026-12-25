"""Publish an exact-main Windows development package, never a stable release."""
import hashlib
import os
from pathlib import Path
import re
from subprocess import run
import sys

REPO = "KB01111/agent-desktop"
COMMIT = re.compile(r"[0-9a-f]{40}")
INSTALLER = re.compile(r"AgentDesktop-v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)-win-x64-Setup\.exe")
POSITIVE_INT = re.compile(r"[1-9][0-9]*")

def validate_artifact(root: Path, sha: str):
    """Require one inspected, non-empty installer with its own hash and commit."""
    if not COMMIT.fullmatch(sha):
        raise ValueError("Invalid source commit")
    files = list(root.iterdir())
    if len(files) != 3 or any(p.is_symlink() or not p.is_file() for p in files):
        raise ValueError("Expected exactly three regular artifact files")
    installers = [p for p in files if INSTALLER.fullmatch(p.name)]
    if len(installers) != 1 or installers[0].stat().st_size == 0:
        raise ValueError("Expected one non-empty Windows x64 installer")
    installer = installers[0]
    manifest = root / "SHA256SUMS.txt"
    source = root / "SOURCE_COMMIT.txt"
    if not manifest.is_file() or not source.is_file():
        raise ValueError("Missing package integrity metadata")
    if source.stat().st_size > 42 or source.read_text(encoding="ascii").strip() != sha:
        raise ValueError("Artifact source commit does not match this workflow")
    if manifest.stat().st_size > 300:
        raise ValueError("Invalid checksum manifest")
    match = re.fullmatch(r"([0-9a-f]{64})  " + re.escape(installer.name) + r"\n?", manifest.read_text(encoding="ascii"))
    if not match:
        raise ValueError("Unexpected checksum manifest")
    with installer.open("rb") as file:
        actual = hashlib.file_digest(file, "sha256").hexdigest()
    if actual != match[1]:
        raise ValueError("Installer SHA-256 mismatch")
    version = ".".join(INSTALLER.fullmatch(installer.name).groups())
    return installer, manifest, source, version

def publish(root: Path, env):
    sha = env.get("GITHUB_SHA", "")
    number = env.get("GITHUB_RUN_NUMBER", "")
    run_id = env.get("GITHUB_RUN_ID", "")
    if (
        env.get("GITHUB_EVENT_NAME") != "push"
        or env.get("GITHUB_REF") != "refs/heads/main"
        or env.get("GITHUB_REPOSITORY") != REPO
        or not COMMIT.fullmatch(sha)
        or not POSITIVE_INT.fullmatch(number)
        or not POSITIVE_INT.fullmatch(run_id)
    ):
        raise ValueError("Refusing to publish outside a trusted main push")
    installer, manifest, source, version = validate_artifact(root, sha)
    tag = f"v{version}-preview.{number}.g{sha}"
    notes = (
        f"Automated Windows x64 Preview from commit {sha}.\n\n"
        f"Verification: https://github.com/{REPO}/actions/runs/{run_id}\n\n"
        "Portable tests, type checking, browser fixtures, native package construction "
        "and staged file inspection passed. This is an unsigned development package, "
        "not a production release. Native CEF launch, installed Windows accessibility "
        "and live provider sign-in remain unverified. Keep OS security protections enabled. "
        "Check SHA256SUMS.txt before use.\n"
    )
    # Atomic create-only ref operation, not a mutable branch target. If a tag
    # already exists (a retry or collision), stop rather than overwrite any release.
    run(["gh", "api", "--method", "POST", f"repos/{REPO}/git/refs",
         "-f", f"ref=refs/tags/{tag}", "-f", f"sha={sha}"], check=True)
    # gh creates a draft while uploading assets; publishes only after uploads.
    run(["gh", "release", "create", tag, str(installer), str(manifest), str(source),
         "--repo", REPO, "--verify-tag", "--prerelease", "--latest=false",
         "--title", f"Agent Desktop {version} Preview {number}",
         "--notes", notes], check=True)

if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python scripts/publish_preview.py ARTIFACT_DIRECTORY")
    publish(Path(sys.argv[1]), os.environ)
