# Lynxtron Windows release fuse: source-fix candidate

Agent Desktop's CI on exact PR #3 head `885e7b9` passes the browser,
portable tests, TypeScript checks and local release-policy tests. The
[Windows package job](https://github.com/KB01111/agent-desktop/actions/runs/51818968969/job/160201191490)
fails with `Unable to locate a Lynxtron fuse wire in the target binary`.
No installer or release was produced.

## Root cause and evidence

The [v0.0.35 upstream source](https://github.com/lynx-family/lynxtron/blob/v0.0.35/src/shell/common/fuses.cc)
declares a translation-unit-local, externally patched byte array without
`volatile`. C++ optimizers can fold the getter reads and discard the array.
The Windows archive was previously verified against its published digest; its
DLL and EXE contain zero occurrences of the fuse sentinel. Independently
downloaded and SHA-256-verified official Windows x64 archives for v0.0.31,
v0.0.32 and v0.0.33 also contain zero occurrences in both binaries, as does
v0.0.34. Downgrading is not a verified fix and may lose security corrections.

The [candidate source patch](lynxtron-fuse-wire.patch) is based on upstream
v0.0.35 commit `f62408c8b0934b3682a6389eff19426fff6bcb6e`.
It makes the array volatile while retaining its size, alignment, sentinel,
version, count, default values, getter checks and all packaging policies.

Local controlled regression (Linux GCC, exact upstream fuses.cc/h with a
minimal CHECK stub; stand-alone synthetic executable, no Lynxtron runtime):

- Original normal `-O2` build: **FAIL**, official v0.0.35 fuse reader
  reproduces missing wire.
- Patched normal `-O2` build: **PASS**, official reader locates intact wire
  and reports original defaults `11100`.
- After flipping all five fuses on the synthetic test binary using the
  official API, it reports `00011` both in the reader and in compiled
  getter execution. Patched `-O2 -flto` build passes the same check.
- Original LTO fixture retained its wire and responded correctly, demonstrating
  optimization sensitivity; this is not proof of the exact official Windows
  compiler's cause.

This is a candidate source-level fix, not a modified published binary, and
not proof that the Windows installer now works. No compiler outputs are
distributed. See [native acceptance](native-acceptance.md).

## Required next steps

1. Apply the patch to an authorized upstream checkout of the matching tag
   and run the [official Windows source build](https://github.com/lynx-family/lynxtron/blob/v0.0.35/BUILD.md)
   with Visual Studio 2022 and the prescribed Windows SDK, GN and Ninja.
   Upstream's release workflow uses its own large Windows runner; access
   to that runner and full build capacity are not established here.
2. On the rebuilt native Windows DLL, confirm a valid v1 fuse wire with the
   official read-only API. Test compiled getters against a copied test
   binary after normal fuse application. Confirm all required release
   policy states and full native dependencies on exact candidate artifacts.
3. Prefer a new official matching runtime, builder and CEF release with
   published archive checksums. Update the locked dependencies together,
   run the complete original package and browser gates, verify installer
   inputs, then test on real standard-user Windows. Keep CI fail-closed
   until this succeeds. An externally built or unsigned runtime is not
   silently substituted in the automatic publishing workflow.

Do not insert synthetic sentinel bytes into a precompiled vendor DLL, skip
fuse checks, upload an incomplete unpacked package, or mark the existing
failed package job successful.
