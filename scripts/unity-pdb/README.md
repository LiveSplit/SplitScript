# Measuring IL2CPP storage facts

The utility reads CodeView structure members and bitfields from `GameAssembly.pdb`.
It rejects conflicting definitions and never executes a fixture player.

Use ASR at `ce7a966028f4e5c5485e14608836466474059429` and the
[pinned fixture manifest](https://raw.githubusercontent.com/LiveSplit/auto-splitting-test-fixtures/12e6d7a2693e3f8dd0b898ab7476d8ed4e0acb00/manifest.json).
Save the manifest as `MANIFEST.json`. The importer verifies its SHA-256.

Run these commands serially from the repository root:

```powershell
python scripts/run_limited.py --memory-mib 768 --seconds 300 -- cargo build --release --locked --manifest-path scripts/unity-pdb/Cargo.toml --target-dir target/unity-pdb
python scripts/run_limited.py --memory-mib 768 --seconds 1800 -- python -B scripts/import-il2cpp-storage.py fetch ASR_CHECKOUT MANIFEST.json PDB_CACHE
python scripts/run_limited.py --memory-mib 768 --seconds 300 -- python -B scripts/import-il2cpp-storage.py ASR_CHECKOUT MANIFEST.json PDB_CACHE target/unity-pdb/release/unity-pdb-layouts.exe --check
python scripts/run_limited.py --memory-mib 256 --seconds 60 -- python -B scripts/import-il2cpp-profiles.py ASR_CHECKOUT --check
```

`fetch` downloads the sixteen Windows IL2CPP archives serially, verifies their
manifest hashes, extracts only the PDB, and removes each downloaded archive.
The cache uses about 1.5 GB. `archives.json` records the archive and extracted PDB
hashes; existing verified files are reused. Keep the cache outside `target` if it
should survive `cargo clean`.

The manifest contains 2018.3.0f2 rather than f1. Both versions' class and type
headers are verified against identical pinned hashes before using the f2 PDB.
The recorded header URLs are hash-checked even if the remote branch changes.

Omit `--check` from the last two commands to update the checked-in storage facts,
profile catalog, and generated standard-library regions. Measurement checks
176 ASR offsets/type facts and 32 class-member relationships (`byval_arg` after
`namespaze`, and the definition member two pointer words after `parent`).

Value-type bits remain in the evidence file as measurements, but are **not**
profile fields or runtime inputs: they change inside some of ASR's profile ranges.
Generic storage uses the cached class's `System.ValueType` parent instead. This
preserves the sixteen ASR boundaries without assuming those extra bits are stable.

For inspection of one PDB, run `target/unity-pdb/release/unity-pdb-layouts.exe PATH_TO_GAMEASSEMBLY_PDB`
under the same resource guard. No ASR checkout is changed.
