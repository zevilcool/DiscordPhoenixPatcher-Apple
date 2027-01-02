#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Create a new ZIP without following symlinks or replacing existing evidence."""
import argparse
import os
from pathlib import Path
import tempfile
import zipfile


def archive_directory(source, destination):
    source = Path(source).resolve(strict=True)
    destination = Path(destination).absolute()
    if not source.is_dir() or destination.exists() or destination.is_symlink():
        raise ValueError("Expected a source directory and a new archive path")
    if source == destination.parent.resolve() or source in destination.parent.resolve().parents:
        raise ValueError("Archive must be outside its source directory")
    descriptor, temporary = tempfile.mkstemp(prefix=".vp-archive-", dir=destination.parent)
    os.close(descriptor)
    try:
        with zipfile.ZipFile(temporary, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for path in sorted(source.rglob("*")):
                if path.is_symlink():
                    raise ValueError("Refusing a symlink in the report or tester package")
                if path.is_file():
                    archive.write(path, path.relative_to(source).as_posix())
                elif not path.is_dir():
                    raise ValueError("Refusing a special file in the report or tester package")
        os.link(temporary, destination)
    finally:
        os.unlink(temporary)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source")
    parser.add_argument("destination")
    args = parser.parse_args()
    archive_directory(args.source, args.destination)
