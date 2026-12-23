#!/usr/bin/env python3
"""Build a clean upload-ready ZIP bundle for Tencent CloudBase Console."""

import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
FUNC_DIR = HERE / 'functions' / 'aeval-api'
OUT_ZIP = HERE / 'aeval-api-cloudbase.zip'
FILES = ['index.js', 'core.js', 'storage.js', 'evidence.js', 'package.json']


def build():
    with zipfile.ZipFile(OUT_ZIP, 'w', compression=zipfile.ZIP_DEFLATED) as zf:
        for fname in FILES:
            src = FUNC_DIR / fname
            if not src.exists():
                raise FileNotFoundError(f'Missing {src}')
            zf.write(src, arcname=fname)
    print(f'Built {OUT_ZIP} ({OUT_ZIP.stat().st_size} bytes)')


if __name__ == '__main__':
    build()
