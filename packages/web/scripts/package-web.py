"""Package the existing Web build; no rebuild or network required."""

import base64
import hashlib
import json
import os
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

REQUIRED = {
    "index.html",
    "map.html",
    "licenses.txt",
    "ads.txt",
    "data/universe.json",
    "data/ships.json",
}
ASSET_LINKS = {"stylesheet", "modulepreload", "preload", "icon"}


class IndexAssets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.references = []
        self.has_module = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "script" and attrs.get("src"):
            self.references.append(attrs["src"])
            self.has_module |= attrs.get("type") == "module"
        elif tag == "link" and ASSET_LINKS.intersection((attrs.get("rel") or "").split()):
            if attrs.get("href"):
                self.references.append(attrs["href"])


def web_files(dist):
    dist = dist.resolve()
    files = {}
    for path in sorted(dist.rglob("*")):
        name = path.relative_to(dist).as_posix()
        if path.is_symlink() or not path.resolve().is_relative_to(dist):
            raise ValueError(f"Linked Web build entry: {name}")
        if path.is_dir():
            continue
        if not path.is_file() or any(part.startswith(".") for part in Path(name).parts):
            raise ValueError(f"Unexpected Web build entry: {name}")
        if name not in REQUIRED and not name.startswith("assets/"):
            raise ValueError(f"Unexpected Web build file: {name}")
        files[name] = path.read_bytes()

    missing = sorted(name for name in REQUIRED if not files.get(name))
    if missing:
        raise ValueError(f"Missing or empty Web build files: {missing}")

    index = IndexAssets()
    index.feed(files["index.html"].decode("utf-8"))
    index.close()
    if not index.has_module:
        raise ValueError("Web index has no module entry.")
    for reference in index.references:
        url = urlsplit(reference)
        name = unquote(url.path).removeprefix("/")
        if url.scheme or url.netloc or not name.startswith("assets/") or not files.get(name):
            raise ValueError(f"Web index asset is not packaged: {reference}")
    return files


def package_web(dist, target):
    files = web_files(dist)
    # S3 REST origins resolve the exact object key. Serve this alias as text/html.
    files["map"] = files.pop("map.html")
    target.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(target, "w") as archive:
        for name in sorted(files):
            entry = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, files[name], compress_type=ZIP_DEFLATED, compresslevel=9)
    with ZipFile(target) as archive:
        if archive.namelist() != sorted(files) or any(
            archive.read(name) != content for name, content in files.items()
        ):
            raise ValueError("Web ZIP does not match the build.")


def candidate_manifest(web_zip, api_dir, commit_sha):
    api = json.loads((api_dir / "api-manifest.json").read_text(encoding="utf-8"))
    api_digest = hashlib.sha256((api_dir / "api.zip").read_bytes()).digest()
    if (
        api["commitSha"] != commit_sha
        or api["filename"] != "api.zip"
        or api["codeSha256"] != base64.b64encode(api_digest).decode("ascii")
    ):
        raise ValueError("Smoke-tested API candidate does not match the Web CI candidate.")
    return {
        "commitSha": commit_sha,
        "filename": "web.zip",
        "sha256": hashlib.sha256(web_zip.read_bytes()).hexdigest(),
        "api": {name: api[name] for name in ("filename", "packageTag", "codeSha256")},
    }


def main():
    root = Path(__file__).resolve().parents[3]
    archive = root / "dist/ci-web/web.zip"
    manifest = archive.with_name("web-manifest.json")
    manifest.unlink(missing_ok=True)
    package_web(root / "packages/web/dist", archive)
    if commit_sha := os.environ.get("YOMAWARI_CI_API_COMMIT_SHA"):
        evidence = candidate_manifest(archive, root / "packages/server/dist/aws-api", commit_sha)
        manifest.write_bytes((json.dumps(evidence, indent=2) + "\n").encode("utf-8"))
    print("Packaged and verified existing Web build.")


if __name__ == "__main__":
    main()
