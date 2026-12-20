"""Offline checks of the original CI archives and durable release receipt."""
import base64
import hashlib
import json
import re
import sys
from pathlib import Path
from zipfile import BadZipFile, ZipFile

VERSION = r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)"
TAG = re.compile(rf"v{VERSION}(?:-snapshot\.([1-9][0-9]*))?")
HEX = re.compile(r"[0-9a-f]{64}")
FILES = ("api.zip", "web.zip")


def unique(pairs):
    data = dict(pairs)
    if len(data) != len(pairs):
        raise ValueError("Repeated metadata field.")
    return data


def load_json(path):
    data = Path(path).read_bytes()
    if not data or len(data) > 4096:
        raise ValueError("Missing or oversized metadata.")
    return json.loads(data, object_pairs_hook=unique)


def valid_tag(tag):
    match = TAG.fullmatch(tag) if isinstance(tag, str) and len(tag) <= 80 else None
    return bool(match and (not match[1] or int(match[1]) <= 9007199254740991))


def receipt(path, release_tag, commit):
    value = load_json(path)
    if not isinstance(value, dict) or set(value) != {"artifactTag", "commitSha", "sha256"}:
        raise ValueError("Unexpected release receipt.")
    tag = value["artifactTag"]
    digests = value["sha256"]
    if (
        not valid_tag(release_tag)
        or not re.fullmatch(r"[0-9a-f]{40}", commit)
        or value["commitSha"] != commit
        or not valid_tag(tag)
        or (tag != release_tag and (
            "-snapshot." in release_tag or not tag.startswith(release_tag + "-snapshot.")
        ))
        or not isinstance(digests, dict)
        or set(digests) != set(FILES)
        or not all(isinstance(d, str) and HEX.fullmatch(d) for d in digests.values())
    ):
        raise ValueError("Release receipt tag, commit or digests do not match.")
    return value


def digest(path):
    file = Path(path)
    if not file.is_file() or file.stat().st_size == 0:
        raise ValueError("Missing archive.")
    with file.open("rb") as source:
        return hashlib.file_digest(source, "sha256").digest()


def verify_archives(value, api_zip, web_zip):
    api_hash, web_hash = digest(api_zip), digest(web_zip)
    if value["sha256"] != {"api.zip": api_hash.hex(), "web.zip": web_hash.hex()}:
        raise ValueError("Actual API/Web archive digests do not match the receipt.")
    verify_api_tag(value, api_zip)
    return base64.b64encode(api_hash).decode("ascii")


def verify_api_tag(value, api_zip):
    with ZipFile(api_zip) as archive:
        package = [entry for entry in archive.infolist() if entry.filename == "release.txt"]
        expected = ("app-" + value["artifactTag"] + "\n").encode()
        if len(package) != 1 or package[0].file_size != len(expected) or archive.read(package[0]) != expected:
            raise ValueError("Actual API package release tag does not match.")


def candidate(directory, tag, commit, path):
    if not valid_tag(tag) or "-snapshot." not in tag or not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("Expected a canonical CI snapshot.")
    base = Path(directory)
    api_dir = base / "packages/server/dist/aws-api"
    web_dir = base / "dist/ci-web"
    api_zip = api_dir / "api.zip"
    web_zip = web_dir / "web.zip"
    api_hash, web_hash = digest(api_zip), digest(web_zip)
    api = {
        "filename": "api.zip",
        "packageTag": "app-" + tag,
        "codeSha256": base64.b64encode(api_hash).decode("ascii"),
    }
    if load_json(api_dir / "api-manifest.json") != {**api, "commitSha": commit}:
        raise ValueError("API CI evidence does not match the exact snapshot and archive.")
    if load_json(web_dir / "web-manifest.json") != {
        "filename": "web.zip", "sha256": web_hash.hex(), "commitSha": commit, "api": api,
    }:
        raise ValueError("Web CI evidence does not match the exact snapshot and linked API archive.")
    value = {
        "artifactTag": tag, "commitSha": commit,
        "sha256": {"api.zip": api_hash.hex(), "web.zip": web_hash.hex()},
    }
    verify_api_tag(value, api_zip)
    Path(path).write_text(json.dumps(value, separators=(",", ":")) + "\n", encoding="utf-8")


def main(args):
    match args:
        case ["receipt", file, tag, commit]:
            print(receipt(file, tag, commit)["artifactTag"])
        case ["candidate", directory, tag, commit, output]:
            candidate(directory, tag, commit, output)
        case ["archives", file, tag, commit, api, web]:
            print(verify_archives(receipt(file, tag, commit), api, web))
        case ["zip-sha256", file, tag, commit, entry] if entry in FILES:
            value = receipt(file, tag, commit)
            print(base64.b64encode(bytes.fromhex(value["sha256"][entry])).decode("ascii"))
        case ["same", original, actual, tag, commit]:
            if receipt(original, tag, commit) != receipt(actual, tag, commit):
                raise ValueError("Durable receipt attributes do not match the original receipt.")
        case _:
            raise ValueError("Expected an evidence check.")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (BadZipFile, ValueError, OSError, TypeError, KeyError, RuntimeError):
        # Do not print untrusted metadata or archive contents.
        print("Artifact evidence is missing, malformed, or does not match.", file=sys.stderr)
        raise SystemExit(1) from None
