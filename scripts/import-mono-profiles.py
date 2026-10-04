"""Import the final measured ASR Mono profiles and identity/version selection.

Usage: python -B scripts/import-mono-profiles.py ASR_CHECKOUT [--check]
"""
import json
from pathlib import Path
import re
import subprocess
import sys
import uuid

PIN = "ce7a966028f4e5c5485e14608836466474059429"
ROOT = Path(__file__).resolve().parents[1]
FIELDS = [
    ['assembly.aname', 'assemblyName', True, 'Assembly-relative name pointer offset, when available.'],
    ['assembly.image', 'assemblyImage', False, 'Offset of the assembly image pointer.'],
    ['image.assembly_name', 'imageAssemblyName', True, 'Image-relative assembly name pointer offset, when available.'],
    ['image.class_cache', 'imageClassCache', False, 'Offset of the image class-cache hash table.'],
    ['hash_table.size', 'hashSize', False, 'Offset of the signed hash-table bucket count.'],
    ['hash_table.table', 'hashTable', False, 'Offset of the bucket array pointer.'],
    ['class.class_kind', 'classKind', True, 'Offset of the class-kind byte, when measured.'],
    ['class.instance_size', 'classInstanceSize', True, 'Offset of the boxed instance size, when measured.'],
    ['class.parent', 'classParent', False, 'Offset of the parent class pointer.'],
    ['class.nested_in', 'classDeclaring', True, 'Offset of the declaring class pointer, when measured.'],
    ['class.name', 'className', False, 'Offset of the class name pointer.'],
    ['class.namespace', 'classNamespace', False, 'Offset of the namespace pointer.'],
    ['class.vtable_size', 'classVtableSize', False, 'Class method-count offset, or old MonoVTable.data offset.'],
    ['class.fields', 'classFields', False, 'Offset of the field array pointer.'],
    ['class.runtime_info', 'classRuntimeInfo', False, 'Offset of the class runtime-information pointer.'],
    ['class.field_count', 'classFieldCount', False, 'Offset of the signed field count.'],
    ['class.next_class_cache', 'classNextCache', False, 'Offset of the next class in a cache bucket.'],
    ['generic.generic_class', 'genericClass', True, 'Generic-instantiation descriptor offset, when measured.'],
    ['generic.container_class', 'genericContainer', True, 'Generic definition pointer offset, when measured.'],
    ['type_words.data', 'typeData', True, 'Offset of a MonoType data pointer, when measured.'],
    ['type_words.kind', 'typeKind', True, 'Offset of a MonoType kind byte, when measured.'],
    ['field.type_', 'fieldType', True, 'Field MonoType pointer offset, when measured.'],
    ['field.name', 'fieldName', False, 'Offset of the field name pointer.'],
    ['field.offset', 'fieldValue', False, 'Offset of the field value offset.'],
    ['field.stride', 'fieldStride', False, 'Byte stride between field metadata entries.'],
    ['v_table.vtable', 'vtable', False, "Offset of the modern vtable's method slots."],
]


def flatten(body):
    body = re.sub(r"//[^\n]*", "", body)
    values = {}
    for group, contents in re.findall(r"(\w+):\s*\w+\s*\{([^{}]*)\}", body):
        for member, raw in re.findall(r"(\w+):\s*(None|Some\(0x[\da-fA-F]+\)|0x[\da-fA-F]+|\d+)\s*[,}]?", contents):
            values[f"{group}.{member}"] = None if raw == "None" else int(raw.removeprefix("Some(").removesuffix(")"), 0)
    assert set(values) == {field[0] for field in FIELDS}, values.keys()
    return values


def descriptor(body):
    width, library = re.search(r"pointer_size: PointerSize::Bit(\d+),\s*library: Library::(\w+),", body).groups()
    return dict(width=int(width), library=library, offsets=flatten(body))


def public_method(name):
    parts = name.removeprefix("UNITY_").lower().split("_")
    version = "_".join(parts[:3])
    suffix = parts[3:]
    architecture = "X64" if suffix[-2:] == ["x86", "64"] else "X86" if suffix[-1:] == ["x86"] else ""
    suffix = suffix[:-2] if architecture == "X64" else suffix[:-1] if architecture else suffix
    return "unity" + version + "".join(part.title() for part in suffix) + architecture


def load(checkout):
    git = ["git", "-c", f"safe.directory={checkout.as_posix()}", "-C", str(checkout)]
    assert subprocess.check_output([*git, "rev-parse", "HEAD"], text=True).strip() == PIN
    directory = checkout / "src/game_engine/unity/mono"
    paths = [f"src/game_engine/unity/mono/{name}.rs" for name in ["builds", "linux_builds", "mac_builds", "profiles", "offsets"]]
    assert not subprocess.check_output([*git, "diff", "HEAD", "--", *paths], text=True)
    names = (directory / "profiles.rs").read_text()
    catalogs = {}
    for platform, table, expected in [("pe", "builds",14), ("elf", "linux_builds",4), ("mach", "mac_builds",2)]:
        source = (directory / (table+".rs")).read_text().split("#[cfg(all(test")[0]
        if platform == "pe": source = source.split("#[cfg(test)]")[0]
        symbols = dict((int(index), name) for name,index in re.findall(r"(UNITY_\w+) = (\d+);", re.search(r"profiles! \{\s*"+table+r"::BUILDS;(.*?)\n\}", names,re.S).group(1)))
        if platform == "mach":
            layout = descriptor(re.search(r"const UNITY_6000_5: Profile = Profile \{(.*?)\n\};",source,re.S).group(1))
            matches = re.findall(r'// ([^\n]+)\n    Build \{\s*uuid: id\("([^"]+)"\),\s*unity: \(([^)]+)\),\s*profile: UNITY_6000_5,',source)
            rows = [dict(label=label,uuid=identity,unity=[int(n.strip()) for n in unity.split(',')],architecture=label.split(', ')[-1],**layout) for label,identity,unity in matches]
        else:
            rows=[]
            for match in re.finditer(r"    Build \{(.*?)\n    \},",source,re.S):
                body=match.group(1)
                unity=[int(n.strip()) for n in re.search(r"unity: \(([^)]+)\)",body).group(1).split(',')]
                row=dict(unity=unity,**descriptor(body))
                if platform=="pe":
                    guid,age=re.search(r'debug_id: debug_id\("([^"]+)", (\d+)\)',body).groups()
                    row.update(guid=guid,age=int(age))
                else:
                    row['build_id']=re.search(r'build_id: &id::<\d+>\("([^"]+)"\)',body).group(1)
                rows.append(row)
        assert len(rows)==expected, (platform,len(rows))
        for index,row in enumerate(rows):
            row['name']=symbols[0 if platform=='mach' else index]
            row['method']=public_method(row['name'])
        catalogs[platform]=rows
    return catalogs


def example(lines, text, code):
    lines.extend(["    /// "+text,"    ///","    /// # Example","    ///","    /// Use this measured profile","    ///","    /// ```splitscript", "    /// "+code,"    /// ```"])


def generate(catalogs):
    example_profile="MonoProfile.unity2017_2_0f1WindowsMonoBdwgcX64()"
    lines=["/// A complete measured or custom Mono layout.","///", "/// # Example", "///", "/// Choose a measured profile", "///", "/// ```splitscript", "/// let profile = "+example_profile,"/// ```",
        "@representation(gcStruct, nullable)","@valueUsage(structField, enumPayload, stateField, localVariable, globalVariable)","@publicConstruction","struct MonoProfile {"]
    for source,name,optional,doc in [("","pointerSize",False,"Target pointer width."),("","library",False,"Target Mono runtime library."),*FIELDS]:
        example(lines,doc,f"let fact = {example_profile}.{name}")
        ty="PointerSize" if name=="pointerSize" else "MonoLibrary" if name=="library" else "u64?" if optional else "u64"
        lines += [f"    {name}: {ty},", ""]
    lines += [f"    // ASR {PIN}; generated by scripts/import-mono-profiles.py."]
    for rows in catalogs.values():
        for row in {r['method']:r for r in rows}.values():
            example(lines,"Measured "+row['name']+".\n    ///\n    /// Returns the complete layout for this runtime library and pointer width.",f"let measured = MonoProfile.{row['method']}()")
            lines += [f"    static fn {row['method']}() -> MonoProfile {{", "        return MonoProfile {",f"            pointerSize: PointerSize.Bit{row['width']},",f"            library: MonoLibrary.{row['library'].replace('MonoBdwgc','Bdwgc')},"]
            for key,name,optional,_ in FIELDS:
                raw=row['offsets'][key]
                value="None" if raw is None else f"Some({hex(raw)})" if optional else hex(raw)
                lines.append(f"            {name}: {value},")
            lines += ["        }","    }",""]
    for platform,rows in catalogs.items():
        args="identity: PeDebugId, width: PointerSize, library: MonoLibrary" if platform=='pe' else "identity: [u8], library: MonoLibrary" if platform=='elf' else "identity: [u8; 16], cpuType: u32, library: MonoLibrary"
        method={'pe':'forBuild','elf':'forLinuxBuild','mach':'forMacBuild'}[platform]
        lines += [f"    private static fn {method}({args}) -> MonoProfile?! {{"]
        for row in rows:
            identity=list(uuid.UUID(row['guid']).bytes_le) if platform=='pe' else list(bytes.fromhex(row['build_id'])) if platform=='elf' else list(uuid.UUID(row['uuid']).bytes)
            literal='['+', '.join(map(str,identity))+']'
            if platform=='pe': literal=f"PeDebugId.fromParts({literal}, {row['age']})"
            guard=f"width != PointerSize.Bit{row['width']} || " if platform=='pe' else f"cpuType != {hex(0x1000007 if row['architecture']=='x86_64' else 0x100000c)} || " if platform=='mach' else ""
            lines += [f"        if identity == {literal} {{", f"            if {guard}library != MonoLibrary.{row['library'].replace('MonoBdwgc','Bdwgc')} {{ throw \"Mono build identity does not match the runtime library or architecture\" }}".replace('\"','"'), f"            return Ok(Some(MonoProfile.{row['method']}()))", "        }"]
        lines += ["        return Ok(None)", "    }", ""]
        select={'pe':'selectWindows','elf':'selectLinux','mach':'selectMac'}[platform]
        lines += [f"    private static fn {select}(version: FileVersion, library: MonoLibrary, width: PointerSize) -> MonoProfile! {{"]
        distinct=list({r['method']:r for r in rows}.values())
        for row in sorted(distinct,key=lambda r:r['unity'],reverse=True):
            a,b,c,_=row['unity'];lib=row['library'].replace('MonoBdwgc','Bdwgc')
            lines += [f"        if library == MonoLibrary.{lib} && width == PointerSize.Bit{row['width']} && (version.major > {a} || version.major == {a} && (version.minor > {b} || version.minor == {b} && version.build >= {c})) {{", f"            print(\"Unity Mono: selected {row['name']}\")".replace('\"','"'),f"            return MonoProfile.{row['method']}()", "        }"]
        if platform!='pe':
            first={}
            for row in sorted(distinct,key=lambda r:r['unity']): first.setdefault((row['library'],row['width']),row)
            for (lib,width),row in first.items():
                lines += [f"        if library == MonoLibrary.{lib.replace('MonoBdwgc','Bdwgc')} && width == PointerSize.Bit{width} {{",f"            return MonoProfile.{row['method']}()", "        }"]
        lines += ['        throw "No measured Mono profile supports this player, library and pointer width"',"    }", ""]
    return "\n".join(lines+["}"])


if __name__ == '__main__':
    if len(sys.argv) not in (2,3) or len(sys.argv)==3 and sys.argv[2]!='--check': raise SystemExit(__doc__)
    catalogs=load(Path(sys.argv[1]).resolve())
    library=ROOT/'stdlib/standard.split'
    text=library.read_text(encoding='utf-8')
    begin='// BEGIN GENERATED MONO PROFILE API'
    end='// END GENERATED MONO PROFILE API'
    replacement=begin+'\n'+generate(catalogs)+'\n'+end
    text=re.sub(re.escape(begin)+'.*?'+re.escape(end),lambda _:replacement,text,flags=re.S)
    outputs={library:text}
    for platform,rows in catalogs.items():
        outputs[ROOT/f'tests/fixtures/mono-{platform}-profiles.json']=json.dumps(dict(asr_revision=PIN,builds=rows),indent=2)+'\n'
    for path,contents in outputs.items():
        if '--check' in sys.argv:
            if path.read_text(encoding='utf-8')!=contents: raise SystemExit(f'Generated Mono profiles differ: {path}')
        else: path.write_text(contents,encoding='utf-8',newline='\n')
    print('Verified' if '--check' in sys.argv else 'Imported', '14 Windows, 4 Linux and 2 macOS identities / 1 macOS layout')
