"""Read the pinned ASR IL2CPP descriptors for both profile and storage imports."""
from pathlib import Path
import re
import subprocess

PIN = "ce7a966028f4e5c5485e14608836466474059429"

FIELDS = [
    ("assembly.image", "assemblyImage", False),
    ("assembly.name", "assemblyName", True),
    ("image.assembly_name", "imageAssemblyName", True),
    ("image.type_count", "imageTypeCount", False),
    ("image.type_start", "imageTypeStart", False),
    ("class.name", "className", False),
    ("class.namespace", "classNamespace", False),
    ("class.declaring_type", "classDeclaring", True),
    ("class.parent", "classParent", False),
    ("class.fields", "classFields", False),
    ("class.static_fields", "classStatics", False),
    ("class.instance_size", "classInstanceSize", True),
    ("class.field_count", "classFieldCount", False),
    ("generic.cached_class", "genericCachedClass", True),
    ("type_.data", "typeData", True),
    ("type_.kind", "typeKind", True),
    ("field.name", "fieldName", False),
    ("field.type_", "fieldType", True),
    ("field.offset", "fieldValue", False),
    ("field.size", "fieldStride", False),
]


def offsets(body):
    result = {}
    for group, contents in re.findall(r"(\w+):\s*\w+\s*\{([^{}]*)\}", body):
        for member, value in re.findall(
            r"(\w+):\s*(TypeStart::(?:Inline|Handle)\(0x[\da-fA-F]+\)|"
            r"Some\(0x[\da-fA-F]+\)|None|0x[\da-fA-F]+)\s*,", contents
        ):
            if value.startswith("TypeStart::"):
                mode, at = re.fullmatch(r"TypeStart::(\w+)\(([^)]+)\)", value).groups()
                value = {"kind": mode, "offset": int(at, 0)}
            else:
                value = None if value == "None" else int(value.removeprefix("Some(").removesuffix(")"), 0)
            result[f"{group}.{member}"] = value
    assert set(result) == {field[0] for field in FIELDS}, result.keys()
    return result



def load_profiles(checkout):
    checkout = Path(checkout).resolve()
    git = ["git", "-c", f"safe.directory={checkout.as_posix()}", "-C", str(checkout)]
    revision = subprocess.check_output([*git, "rev-parse", "HEAD"], text=True).strip()
    if revision != PIN:
        raise ValueError(f"Expected ASR {PIN}, found {revision}")
    paths = [f"src/game_engine/unity/il2cpp/{name}.rs" for name in ["builds", "profiles"]]
    if subprocess.check_output([*git, "diff", "HEAD", "--", *paths], text=True):
        raise ValueError("The pinned IL2CPP source files have uncommitted changes")
    source = (checkout / paths[0]).read_text(encoding="utf-8").split("#[cfg(test)]")[0]
    names = (checkout / paths[1]).read_text(encoding="utf-8").split("#[cfg(")[0]
    names = {int(index): name for name, index in re.findall(r"(UNITY_\w+) = (\d+);", names)}
    builds = []
    for match in re.finditer(
        r"Build \{\s*unity: \(([^)]+)\),\s*profile: Profile \{\s*"
        r"pointer_size: PointerSize::Bit(32|64),(.*?)\n        \},\n    \}", source, re.S
    ):
        version, width, body = match.groups()
        name = names[len(builds)]
        parts = name.removeprefix("UNITY_").split("_")
        architecture = "X64" if parts[-2:] == ["X86", "64"] else "X86"
        player = "_".join(parts[:-2] if architecture == "X64" else parts[:-1]).lower()
        builds.append(dict(name=name, method=f"unity{player}{architecture}",
                           version=[int(n.strip()) for n in version.split(",")],
                           width=int(width), offsets=offsets(body)))
    assert len(builds) == len(names) == 16
    assert len({tuple(row["version"]) for row in builds}) == 8
    assert len({(tuple(row["version"]), row["width"]) for row in builds}) == 16

    return builds
