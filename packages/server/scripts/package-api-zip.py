"""Make the Lambda ZIP without storing build paths, host permissions, or changing timestamps."""

import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

staging = Path(sys.argv[1])
with ZipFile(staging / "api.zip", "w") as archive:
    for name in ("feed.mjs", "index.mjs", "release.txt", "static-data.mjs", "universe.json"):
        entry = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
        entry.create_system = 3  # UNIX
        entry.external_attr = 0o100644 << 16
        archive.writestr(
            entry, (staging / name).read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9
        )
