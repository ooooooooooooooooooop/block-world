#!/usr/bin/env python3
"""r20-verify-patches 临时目录清理与生命周期单元测试。"""

from __future__ import annotations

import importlib.util
import io
import json
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

SCRIPT_PATH = (
    Path(__file__).resolve().parents[1] / "scripts" / "ops" / "r20-verify-patches.py"
)


def load_module():
    spec = importlib.util.spec_from_file_location("r20_verify_patches", SCRIPT_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


MOD = load_module()


def make_win_oserror(winerror: int | None, message: str = "locked") -> PermissionError:
    exc = PermissionError(13, message)
    if winerror is not None:
        exc.winerror = winerror
    return exc


def git_exec(cwd: Path, *args: str) -> str:
    res = subprocess.run(
        ["git", "-c", "core.autocrlf=false", "-c", "core.quotepath=false", *args],
        cwd=str(cwd),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        check=True,
    )
    return res.stdout


def create_fixture_repo_and_patch(base_dir: Path) -> tuple[Path, Path]:
    repo = base_dir / "repo"
    repo.mkdir()
    git_exec(repo, "init", "-q")
    git_exec(repo, "config", "user.email", "cleanup-test@example.test")
    git_exec(repo, "config", "user.name", "cleanup-test")
    git_exec(repo, "config", "core.autocrlf", "false")

    target = repo / "src" / "hello.mjs"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("export const hello = 1;\n", encoding="utf-8", newline="\n")
    git_exec(repo, "add", "-A")
    git_exec(repo, "commit", "-q", "-m", "baseline")

    target.write_text("export const hello = 2;\n", encoding="utf-8", newline="\n")
    patch_text = git_exec(repo, "diff", "--no-color")
    git_exec(repo, "checkout", "-q", "--", ".")

    patch_dir = base_dir / "patches"
    patch_dir.mkdir()
    (patch_dir / "p1.patch").write_text(patch_text, encoding="utf-8", newline="\n")
    return repo, patch_dir


class R20VerifyCleanupTests(unittest.TestCase):
    def test_normal_cleanup_succeeds_without_retry(self) -> None:
        state = MOD.new_cleanup_state()
        sleeps: list[float] = []
        with tempfile.TemporaryDirectory() as parent:
            with MOD.managed_temp_dir(
                "normal-", dir=parent, state=state, is_root=True, sleep_fn=sleeps.append
            ) as tmp:
                (tmp / "nested" / "a.txt").parent.mkdir()
                (tmp / "nested" / "a.txt").write_text("ok\n", encoding="utf-8")
                created = tmp

        self.assertFalse(created.exists())
        self.assertTrue(state["ok"])
        self.assertEqual(state["status"], "ok")
        self.assertEqual(state["retries"], 0)
        self.assertEqual(state["winerrors"], [])
        self.assertEqual(state["residual_roots"], [])
        self.assertEqual(sleeps, [])

    def test_transient_winerror_32_and_33_retries_then_succeeds(self) -> None:
        for winerr in (32, 33):
            with self.subTest(winerror=winerr):
                state = MOD.new_cleanup_state()
                sleeps: list[float] = []
                locked = {"remaining_cleanups": 2}
                real_cleanup = tempfile.TemporaryDirectory.cleanup

                def flaky_cleanup(td_self: tempfile.TemporaryDirectory[str]) -> None:
                    if locked["remaining_cleanups"] > 0:
                        locked["remaining_cleanups"] -= 1
                        raise make_win_oserror(winerr, f"transient {winerr}")
                    real_cleanup(td_self)

                with tempfile.TemporaryDirectory() as parent:
                    with mock.patch.object(
                        tempfile.TemporaryDirectory, "cleanup", flaky_cleanup
                    ):
                        with MOD.managed_temp_dir(
                            "transient-",
                            dir=parent,
                            state=state,
                            is_root=True,
                            max_retries=4,
                            base_delay_s=0.05,
                            max_delay_s=0.5,
                            sleep_fn=sleeps.append,
                        ) as tmp:
                            (tmp / "a.txt").write_text("x", encoding="utf-8")
                            created = tmp

                self.assertFalse(created.exists())
                self.assertTrue(state["ok"])
                self.assertEqual(state["status"], "ok")
                self.assertEqual(state["retries"], 2)
                self.assertEqual(sleeps, [0.05, 0.1])
                self.assertEqual(state["residual_roots"], [])

    def test_non_lock_error_does_not_retry(self) -> None:
        state = MOD.new_cleanup_state()
        sleeps: list[float] = []
        kept: list[tempfile.TemporaryDirectory[str]] = []

        def deny_cleanup(td_self: tempfile.TemporaryDirectory[str]) -> None:
            kept.append(td_self)
            raise make_win_oserror(5, "access denied")

        with tempfile.TemporaryDirectory() as parent:
            with mock.patch.object(tempfile.TemporaryDirectory, "cleanup", deny_cleanup):
                with MOD.managed_temp_dir(
                    "nonlock-",
                    dir=parent,
                    state=state,
                    is_root=True,
                    max_retries=4,
                    sleep_fn=sleeps.append,
                ) as tmp:
                    (tmp / "file.txt").write_text("data\n", encoding="utf-8")
                    created = tmp

            self.assertTrue(created.exists())
            self.assertFalse(state["ok"])
            self.assertEqual(state["status"], "failed")
            self.assertEqual(state["retries"], 0)
            self.assertEqual(state["winerrors"], [5])
            self.assertEqual(state["residual_roots"], [str(created)])
            self.assertFalse(state["errors"][0]["retried"])
            self.assertEqual(sleeps, [])
            for td in kept:
                td.cleanup()

    def test_original_exception_not_masked_by_cleanup_failure(self) -> None:
        state = MOD.new_cleanup_state()
        kept: list[tempfile.TemporaryDirectory[str]] = []

        def always_locked(td_self: tempfile.TemporaryDirectory[str]) -> None:
            kept.append(td_self)
            raise make_win_oserror(32, "still locked")

        with tempfile.TemporaryDirectory() as parent:
            with mock.patch.object(tempfile.TemporaryDirectory, "cleanup", always_locked):
                with self.assertRaisesRegex(MOD.InputError, "original failure"):
                    with MOD.managed_temp_dir(
                        "orig-exc-",
                        dir=parent,
                        state=state,
                        is_root=True,
                        max_retries=1,
                        sleep_fn=lambda _: None,
                    ) as tmp:
                        (tmp / "a.txt").write_text("x", encoding="utf-8")
                        raise MOD.InputError("original failure")

            self.assertFalse(state["ok"])
            self.assertEqual(state["status"], "failed")
            self.assertEqual(state["winerrors"], [32])
            self.assertEqual(len(state["residual_roots"]), 1)
            for td in kept:
                td.cleanup()

    def test_nested_failure_resolved_by_outer_cleanup_reports_no_residual(self) -> None:
        state = MOD.new_cleanup_state()
        real_cleanup = tempfile.TemporaryDirectory.cleanup
        kept: list[tempfile.TemporaryDirectory[str]] = []

        def nested_cleanup(td_self: tempfile.TemporaryDirectory[str]) -> None:
            if Path(td_self.name).name.startswith("standalone-"):
                kept.append(td_self)
                raise make_win_oserror(32, "nested locked")
            real_cleanup(td_self)

        with tempfile.TemporaryDirectory() as parent:
            with mock.patch.object(tempfile.TemporaryDirectory, "cleanup", nested_cleanup):
                with MOD.managed_temp_dir(
                    "outer-",
                    dir=parent,
                    state=state,
                    is_root=True,
                    max_retries=0,
                    sleep_fn=lambda _: None,
                ) as outer:
                    with MOD.managed_temp_dir(
                        "standalone-",
                        dir=outer,
                        state=state,
                        max_retries=0,
                        sleep_fn=lambda _: None,
                    ) as inner:
                        (inner / "nested.lock").write_text("1", encoding="utf-8")

        self.assertTrue(state["ok"])
        self.assertEqual(state["status"], "ok")
        self.assertEqual(state["residual_roots"], [])
        self.assertEqual(state["winerrors"], [])
        self.assertEqual(state["errors"], [])
        for td in kept:
            td.cleanup()

    def test_persistent_lock_preserves_report_stdout_json_out_and_exit_2(self) -> None:
        with tempfile.TemporaryDirectory() as base:
            base_dir = Path(base)
            tmp_root = base_dir / "tmp"
            tmp_root.mkdir()
            repo, patch_dir = create_fixture_repo_and_patch(base_dir)
            json_out = base_dir / "report.json"

            real_cleanup = tempfile.TemporaryDirectory.cleanup
            real_git_run = MOD.git_run
            git_apply_calls = 0
            kept: list[tempfile.TemporaryDirectory[str]] = []

            def counting_git_run(*args, **kwargs):
                nonlocal git_apply_calls
                cmd_args = args[1] if len(args) > 1 else kwargs.get("args", [])
                if cmd_args and cmd_args[0] == "apply":
                    git_apply_calls += 1
                return real_git_run(*args, **kwargs)

            def persistent_root_lock(td_self: tempfile.TemporaryDirectory[str]) -> None:
                if Path(td_self.name).name.startswith("r20-verify-patches-"):
                    kept.append(td_self)
                    raise make_win_oserror(32, "persistent lock")
                real_cleanup(td_self)

            stdout_buf = io.StringIO()
            stderr_buf = io.StringIO()
            with (
                mock.patch.object(tempfile, "tempdir", str(tmp_root)),
                mock.patch.object(MOD, "git_run", side_effect=counting_git_run),
                mock.patch.object(
                    tempfile.TemporaryDirectory, "cleanup", persistent_root_lock
                ),
                redirect_stdout(stdout_buf),
                redirect_stderr(stderr_buf),
            ):
                exit_code = MOD.main(
                    [
                        "--patch-dir",
                        str(patch_dir),
                        "--repo",
                        str(repo),
                        "--json-out",
                        str(json_out),
                    ]
                )

            self.assertEqual(exit_code, MOD.EXIT_INPUT)
            self.assertEqual(stderr_buf.getvalue(), "")
            self.assertTrue(json_out.exists())

            stdout_report = json.loads(stdout_buf.getvalue())
            file_report = json.loads(json_out.read_text(encoding="utf-8"))
            self.assertEqual(stdout_report, file_report)

            self.assertEqual(stdout_report["patches"][0]["conclusion"], "PASS")
            self.assertEqual(stdout_report["summary"]["patches_passed"], 1)
            self.assertFalse(stdout_report["summary"]["pass"])
            self.assertFalse(stdout_report["summary"]["cleanup_ok"])
            self.assertEqual(stdout_report["summary"]["cleanup_status"], "failed")
            self.assertEqual(stdout_report["summary"]["exit_code"], MOD.EXIT_INPUT)

            cleanup = stdout_report["cleanup"]
            self.assertEqual(cleanup["status"], "failed")
            self.assertFalse(cleanup["ok"])
            self.assertEqual(cleanup["retries"], MOD.DEFAULT_CLEANUP_MAX_RETRIES)
            self.assertIn(32, cleanup["winerrors"])
            self.assertEqual(len(cleanup["residual_roots"]), 1)
            res_root = Path(cleanup["residual_roots"][0])
            self.assertEqual(res_root.parent, tmp_root)
            self.assertTrue(res_root.name.startswith("r20-verify-patches-"))
            self.assertTrue(res_root.exists())
            self.assertEqual(git_apply_calls, 2)
            for td in kept:
                td.cleanup()


if __name__ == "__main__":
    unittest.main(verbosity=2)
