"""Validate/extract the CI Web package without network or AWS credentials."""

import base64
import hashlib
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import sys
from zipfile import BadZipFile, ZipFile


# CI packages map.html as the extensionless map object (packages/web/scripts/package-web.py).
FILES = {
    "index.html": "text/html; charset=utf-8",
    "map": "text/html; charset=utf-8",
    "licenses.txt": "text/plain; charset=utf-8",
    "ads.txt": "text/plain; charset=utf-8",
    "data/universe.json": "application/json",
    "data/ships.json": "application/json",
}
ASSET_TYPES = {
    ".js": "text/javascript",
    ".css": "text/css",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
}
ASSET_PATH = re.compile(r"assets/(?:[A-Za-z0-9][A-Za-z0-9._-]*/)*[A-Za-z0-9][A-Za-z0-9._-]*")
ENTRY_POINTS = ("map", "index.html")


def cache_control(name):
    # Fixed names under /data/: a new release must show up within minutes.
    if name.startswith("data/"):
        return "max-age=300"
    # Vite puts a content hash in asset names. intel-deck.svg is copied from public/ without one.
    if name.startswith("assets/") and name != "assets/intel-deck.svg":
        return "max-age=31536000, immutable"
    return "no-cache"


def checksum(file):
    with file.open("rb") as opened:
        return base64.b64encode(hashlib.file_digest(opened, "sha256").digest()).decode()


def extract(zip_path, expected_sha, directory):
    with zip_path.open("rb") as verified:
        if base64.b64encode(hashlib.file_digest(verified, "sha256").digest()).decode() != expected_sha:
            raise ValueError("Unexpected archive digest.")
        return extract_members(verified, directory)


def extract_members(verified, directory):
    with ZipFile(verified) as archive:
        entries = {}
        seen = set()
        for item in archive.infolist():
            name = item.filename
            asset = ASSET_PATH.fullmatch(name)
            if (
                (not asset and name not in FILES)
                or item.orig_filename != name
                or len(name) > 1000
                or name.casefold() in seen
                or stat.S_IFMT(item.external_attr >> 16) not in (0, stat.S_IFREG)
                or item.file_size == 0
            ):
                raise ValueError("Unexpected archive member.")
            seen.add(name.casefold())
            entries[name] = item
        if not FILES.keys() <= entries.keys() or not any(
            name.startswith("assets/") for name in entries
        ):
            raise ValueError("Missing Web package file.")

        # Keep the previous entry points in place until all their new dependencies are staged.
        ordered = [name for name in sorted(entries) if name not in ENTRY_POINTS]
        manifest = []
        for name in [*ordered, *ENTRY_POINTS]:
            target = directory / "files" / name
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(entries[name]) as source, target.open("xb") as dest:
                shutil.copyfileobj(source, dest)
            mime = FILES.get(name) or ASSET_TYPES.get(
                PurePosixPath(name).suffix, "application/octet-stream"
            )
            manifest.append(f"{name}\t{checksum(target)}\t{mime}\t{cache_control(name)}")
        return manifest


if __name__ == "__main__":
    try:
        source, output = sys.argv[1:]
        sha = sys.stdin.readline().strip()
        manifest = extract(Path(source), sha, Path(output))
        sys.stdout.buffer.write(("\n".join(manifest) + "\n").encode("ascii"))
    except (BadZipFile, OSError, RuntimeError, ValueError):
        print("The Web archive did not match its verified digest or package shape.", file=sys.stderr)
        raise SystemExit(1) from None
