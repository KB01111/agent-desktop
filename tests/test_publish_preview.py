"""Tests never invoke GitHub; exercise trusted release command construction."""
import hashlib
import pathlib
import tempfile
import unittest
from unittest.mock import patch
from scripts.publish_preview import publish, validate_artifact

SHA = "a" * 40
NAME = "AgentDesktop-v0.1.0-win-x64-Setup.exe"
ENV = {
    "GITHUB_EVENT_NAME": "push",
    "GITHUB_REF": "refs/heads/main",
    "GITHUB_REPOSITORY": "KB01111/agent-desktop",
    "GITHUB_SHA": SHA,
    "GITHUB_RUN_NUMBER": "23",
    "GITHUB_RUN_ID": "123456",
}

class PreviewTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = pathlib.Path(self.temp.name)
        self.installer = self.root / NAME
        self.installer.write_bytes(b"synthetic fixture only")
        self.digest = hashlib.sha256(self.installer.read_bytes()).hexdigest()
        self.manifest = self.root / "SHA256SUMS.txt"
        self.manifest.write_text(f"{self.digest}  {NAME}\n", encoding="ascii")
        self.source = self.root / "SOURCE_COMMIT.txt"
        self.source.write_text(SHA + "\n", encoding="ascii")

    def test_correct_artifact_and_release(self):
        with patch("scripts.publish_preview.run") as run:
            publish(self.root, ENV)
        self.assertEqual(run.call_count, 2)
        create_ref, create_release = [c.args[0] for c in run.call_args_list]
        tag = "v0.1.0-preview.23.g" + SHA
        self.assertIn("ref=refs/tags/" + tag, create_ref)
        self.assertIn("sha=" + SHA, create_ref)
        self.assertIn(tag, create_release)
        self.assertIn("--verify-tag", create_release)
        self.assertIn("--prerelease", create_release)
        self.assertIn("--latest=false", create_release)
        self.assertIn(str(self.installer), create_release)
        self.assertIn(str(self.manifest), create_release)
        self.assertIn(str(self.source), create_release)
        self.assertNotIn("--clobber", create_release)

    def test_no_write_on_other_events_refs_or_repository(self):
        for key, value in [
            ("GITHUB_EVENT_NAME", "pull_request"),
            ("GITHUB_EVENT_NAME", "workflow_dispatch"),
            ("GITHUB_REF", "refs/heads/feature"),
            ("GITHUB_REF", "refs/tags/test"),
            ("GITHUB_REPOSITORY", "other/agent-desktop"),
            ("GITHUB_SHA", "invalid"),
            ("GITHUB_RUN_NUMBER", "0"),
        ]:
            with self.subTest(key=key, value=value), patch("scripts.publish_preview.run") as run:
                with self.assertRaises(ValueError):
                    publish(self.root, {**ENV, key: value})
                run.assert_not_called()

    def test_no_write_when_artifact_tampered(self):
        self.installer.write_bytes(b"changed")
        with patch("scripts.publish_preview.run") as run:
            with self.assertRaises(ValueError):
                publish(self.root, ENV)
            run.assert_not_called()

    def test_wrong_commit(self):
        self.source.write_text("b" * 40 + "\n")
        with self.assertRaises(ValueError):
            validate_artifact(self.root, SHA)

    def test_extra_file_or_empty_installer(self):
        extra = self.root / "untrusted.exe"
        extra.write_bytes(b"data")
        with self.assertRaises(ValueError):
            validate_artifact(self.root, SHA)
        extra.unlink()
        self.installer.write_bytes(b"")
        with self.assertRaises(ValueError):
            validate_artifact(self.root, SHA)

    def test_wrong_manifest_filename_or_multiple_lines(self):
        for content in [f"{self.digest}  ../{NAME}\n", f"{self.digest}  {NAME}\nsecond\n"]:
            self.manifest.write_text(content)
            with self.assertRaises(ValueError):
                validate_artifact(self.root, SHA)

    def test_symlink_rejected(self):
        target = self.root / "backup"
        self.installer.rename(target)
        self.installer.symlink_to(target)
        with self.assertRaises(ValueError):
            validate_artifact(self.root, SHA)

    def test_tag_create_error_never_publishes(self):
        with patch("scripts.publish_preview.run", side_effect=RuntimeError("ref already exists")) as run:
            with self.assertRaises(RuntimeError):
                publish(self.root, ENV)
        self.assertEqual(run.call_count, 1)

if __name__ == "__main__":
    unittest.main()
