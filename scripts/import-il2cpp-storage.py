"""Measure supplemental IL2CPP storage facts from hash-verified player PDBs.

Usage: python scripts/import-il2cpp-storage.py ASR MANIFEST PDB_DIRECTORY PDB_TOOL [--check]
See scripts/unity-pdb/README.md for the pinned manifest and input names.
"""
import hashlib
import json
from pathlib import Path
import shutil
import urllib.request
import subprocess
import sys
import zipfile

from il2cpp_profile_data import PIN, load_profiles

ROOT = Path(__file__).resolve().parents[1]
MANIFEST_URL = "https://raw.githubusercontent.com/LiveSplit/auto-splitting-test-fixtures/12e6d7a2693e3f8dd0b898ab7476d8ed4e0acb00/manifest.json"

MANIFEST_SHA256 = "c965b6397707e23739debb8b966ee29da0ce67f5b82f356d825f45befc71c2da"

# The fixture collection ships f2 for the 2018.3.0 patch. Both headers are
# byte-identical after LF normalization; verify both before using its PDB.
EQUIVALENT_HEADERS = {
    "il2cpp-class-internals.h": "80fdb3c7bf25ccc6afcdda525dcb9a8cc5daa5b2dbd6d421ac05a6cb8bafaf40",
    "il2cpp-runtime-metadata.h": "d0ebf6312ffcacaee8e8e151e51984eb05773b2c896b777222076c15e763454d",
}


def fetch(asr, manifest_path, cache):
    """Keep only PDBs after verifying pinned archives; resume an existing cache."""
    raw = manifest_path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != MANIFEST_SHA256:
        raise ValueError("Fixture manifest differs from the pinned revision")
    fixtures = json.loads(raw)["fixtures"]
    cache.mkdir(parents=True, exist_ok=True)
    receipts = cache / "archives.json"
    records = json.loads(receipts.read_text()) if receipts.exists() else []
    for profile in load_profiles(asr):
        parts = profile["name"].split("_")
        version = ".".join(parts[1:-2] if profile["width"] == 64 else parts[1:-1]).lower()
        if version == "2018.3.0f1": version = "2018.3.0f2"
        variant = f"win-x{64 if profile['width'] == 64 else 86}-il2cpp-release"
        row = next(f for f in fixtures if f["engine"] == "unity" and f["version"] == version and f["variant"] == variant)
        pdb = cache / f"{version}-{variant}.pdb"
        previous = next((r for r in records if r["asset"] == row["asset"]), None)
        if previous and previous["sha256"] == row["sha256"] and pdb.exists():
            with pdb.open("rb") as source:
                if hashlib.file_digest(source, "sha256").hexdigest() == previous["pdb_sha256"]:
                    continue
        archive = cache / f"{version}-{variant}.zip"
        with urllib.request.urlopen(row["asset"], timeout=60) as response, archive.open("wb") as output:
            shutil.copyfileobj(response, output, 1024 * 1024)
        with archive.open("rb") as source:
            if hashlib.file_digest(source, "sha256").hexdigest() != row["sha256"]:
                raise ValueError(f"Archive hash mismatch: {archive}")
        with zipfile.ZipFile(archive) as zipped:
            names = [name for name in zipped.namelist() if name.endswith("/GameAssembly.pdb")]
            if len(names) != 1: raise ValueError("Expected exactly one GameAssembly.pdb")
            with zipped.open(names[0]) as source, pdb.open("wb") as output:
                shutil.copyfileobj(source, output, 1024 * 1024)
        with pdb.open("rb") as source:
            digest = hashlib.file_digest(source, "sha256").hexdigest()
        records = [r for r in records if r["asset"] != row["asset"]]
        records.append({**row, "pdb_path": names[0], "pdb_sha256": digest})
        receipts.write_text(json.dumps(records, indent=2) + "\n", encoding="utf-8")
        archive.unlink()
        print(f"Verified {pdb.name}", flush=True)
    headers = cache / "headers"
    headers.mkdir(exist_ok=True)
    for version in ["2018.3.0f1", "2018.3.0f2"]:
        for name, digest in EQUIVALENT_HEADERS.items():
            target = headers / f"{version}-{name}"
            if not target.exists():
                url = f"https://raw.githubusercontent.com/MlgmXyysd/libil2cpp/master/libil2cpp/Unity_2018.3/{version}/{name}"
                with urllib.request.urlopen(url, timeout=60) as response:
                    target.write_bytes(response.read())
            if hashlib.sha256(target.read_bytes().replace(b"\r\n", b"\n")).hexdigest() != digest:
                raise ValueError(f"Header hash mismatch: {target}")
    print("Verified fixture cache")


def measure(asr, manifest_path, cache, tool):
    manifest_bytes = manifest_path.read_bytes()
    if hashlib.sha256(manifest_bytes).hexdigest() != MANIFEST_SHA256:
        raise ValueError("Fixture manifest differs from the pinned revision")
    manifest = json.loads(manifest_bytes)["fixtures"]
    catalog = load_profiles(asr)
    output = ROOT / "tests/fixtures/il2cpp-storage-profiles.json"
    previous_data = json.loads(output.read_text(encoding="utf-8"))
    data = {"provenance": "Value-type bits measured from hash-verified fixture archives and GameAssembly PDBs. The 2018.3.0f1 profiles use the f2 PDB with identical audited headers. ASR offsets are cross-checked, not changed.",
            "asr_revision": PIN, "profiles": {}}
    data["fixture_manifest"] = {"url": MANIFEST_URL, "sha256": hashlib.sha256(manifest_bytes).hexdigest()}
    equivalence = {}
    for version in ["2018.3.0f1", "2018.3.0f2"]:
        equivalence[version] = {}
        for name, expected_hash in EQUIVALENT_HEADERS.items():
            raw = (cache / "headers" / f"{version}-{name}").read_bytes().replace(b"\r\n", b"\n")
            if hashlib.sha256(raw).hexdigest() != expected_hash:
                raise ValueError(f"Unexpected {version} {name} layout source")
            equivalence[version][name] = {
                "url": f"https://raw.githubusercontent.com/MlgmXyysd/libil2cpp/master/libil2cpp/Unity_2018.3/{version}/{name}",
                "normalized_lf_sha256": expected_hash,
            }
    data["equivalent_headers"] = equivalence
    verified = {row["asset"]: row for row in json.loads((cache / "archives.json").read_text())}
    measurements = {}
    for profile in catalog:
        parts = profile["name"].split("_")
        version = ".".join(parts[1:-2] if profile["width"] == 64 else parts[1:-1]).lower()
        fixture_version = "2018.3.0f2" if version == "2018.3.0f1" else version
        variant = f"win-x{64 if profile['width'] == 64 else 86}-il2cpp-release"
        fixture = next((f for f in manifest if f["engine"] == "unity" and f["version"] == fixture_version and f["variant"] == variant), None)
        if fixture is None:
            raise ValueError(f"Missing fixture: {fixture_version} {variant}")
        file = verified[fixture["asset"]]
        if file["sha256"] != fixture["sha256"]:
            raise ValueError("Archive receipt differs from the pinned manifest")
        pdb = cache / f"{fixture_version}-{variant}.pdb"
        with pdb.open("rb") as source:
            digest = hashlib.file_digest(source, "sha256").hexdigest()
        if digest != file["pdb_sha256"]:
            raise ValueError(f"PDB hash mismatch: {pdb}")
        layout = json.loads(subprocess.check_output([str(tool), str(pdb)]))
        cls = layout["Il2CppClass"]["fields"]
        typ = layout["Il2CppType"]["fields"]
        generic = layout["Il2CppGenericClass"]["fields"]
        expected = profile["offsets"]
        width = profile["width"] // 8
        if cls["byval_arg"].get("type") != "Il2CppType" or cls["byval_arg"]["offset"] != expected["class.namespace"] + width:
            raise ValueError(f"{profile['name']}: embedded type relationship mismatch")
        definition = cls.get("typeDefinition", cls.get("typeMetadataHandle"))
        if definition is None or definition["offset"] != expected["class.parent"] + 2 * width:
            raise ValueError(f"{profile['name']}: class definition relationship mismatch")
        for name, member in [("name", "name"), ("namespace", "namespaze"),
                             ("declaring_type", "declaringType"), ("parent", "parent"),
                             ("fields", "fields"), ("static_fields", "static_fields"),
                             ("instance_size", "instance_size"), ("field_count", "field_count")]:
            if cls[member]["offset"] != expected[f"class.{name}"]:
                raise ValueError(f"{profile['name']}: ASR class.{name} does not match its PDB")
        if generic["cached_class"]["offset"] != expected["generic.cached_class"]:
            raise ValueError(f"{profile['name']}: cached_class mismatch")
        if typ["data"]["offset"] != expected["type_.data"] or typ["type"]["bits"] != 8 or typ["type"]["bit"] != 16 or typ["type"]["offset"] + 2 != expected["type_.kind"]:
            raise ValueError(f"{profile['name']}: Il2CppType layout mismatch")
        if "valuetype" in cls:
            flag = cls["valuetype"]
            location = {"owner": "Il2CppClass", **flag}
            bit = flag["offset"] * 8 + flag["bit"]
        else:
            if cls["byval_arg"].get("type") != "Il2CppType":
                raise ValueError("byval_arg is not an embedded Il2CppType")
            flag = typ["valuetype"]
            location = {"owner": "Il2CppType", "class_offset": cls["byval_arg"]["offset"], **flag}
            bit = (location["class_offset"] + flag["offset"]) * 8 + flag["bit"]
        if flag["bits"] != 1:
            raise ValueError("Value-type flag is not one bit")
        previous = previous_data["profiles"].get(profile["name"])
        if previous is not None and previous != bit:
            raise ValueError(f"{profile['name']}: prior audited bit {previous} differs from PDB bit {bit}")
        data["profiles"][profile["name"]] = bit
        measurements[profile["name"]] = {
            "asset": fixture["asset"], "archive_sha256": fixture["sha256"],
            "fixture_version": fixture_version,
            "pdb_path": file["pdb_path"], "pdb_sha256": digest,
            "value_type_flag": location,
            "class_instance_size": cls["instance_size"]["offset"],
            "generic_cached_class": generic["cached_class"]["offset"],
        }
    if len(measurements) != 16 or set(data["profiles"]) != {p["name"] for p in catalog}:
        raise ValueError("Expected sixteen measured PDBs and proven profiles")
    data["measurements"] = measurements
    text = json.dumps(data, indent=2) + "\n"
    if "--check" in sys.argv:
        if output.read_text(encoding="utf-8") != text:
            raise ValueError("Checked-in IL2CPP storage facts differ from measurements")
    else:
        output.write_text(text, encoding="utf-8", newline="\n")
    print("Verified 16 PDBs, 176 ASR layout facts, 32 class member relationships, and all 16 value-type bits")


if __name__ == "__main__":
    if len(sys.argv) == 5 and sys.argv[1] == "fetch":
        fetch(Path(sys.argv[2]), Path(sys.argv[3]), Path(sys.argv[4]))
        raise SystemExit(0)
    if len(sys.argv) not in (5, 6) or len(sys.argv) == 6 and sys.argv[5] != "--check":
        raise SystemExit("Expected ASR checkout, manifest, PDB directory, tool and optional --check")
    measure(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]), Path(sys.argv[4]).resolve())
