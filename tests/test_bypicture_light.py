"""Find by picture on a Walaa without Pillow (it comes with the picture engines): pictures are
still taken, known by their first bytes; cutting a part out says what to install."""

import base64
import struct
import zlib

import pytest

from walaa.find import bypicture
from walaa.tools.registry import ToolError


def tiny_png(w=3, h=2) -> bytes:
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    raw = b"".join(b"\x00" + b"\xff\x00\x00" * w for _ in range(h))
    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


@pytest.fixture
def no_pillow(tmp_path, monkeypatch):
    monkeypatch.setattr(bypicture, "PICS", tmp_path / "pictures")
    monkeypatch.setattr(bypicture, "_pillow", lambda: False)


def test_pictures_are_taken_without_pillow(no_pillow):
    got = bypicture.take(upload=base64.b64encode(tiny_png()).decode())
    assert (got["width"], got["height"]) == (3, 2) and bypicture.source_of(got["id"]).suffix == ".png"
    gif = bypicture.take(upload=base64.b64encode(b"GIF89a" + struct.pack("<HH", 7, 5) + b"\x00" * 20).decode())
    assert (gif["width"], gif["height"]) == (7, 5)
    jpg = bypicture.take(upload=base64.b64encode(b"\xff\xd8\xff\xe0" + b"\x00" * 40).decode())
    assert bypicture.source_of(jpg["id"]).suffix == ".jpg"
    with pytest.raises(ToolError, match="isn't a picture"):
        bypicture.take(upload=base64.b64encode(b"<html>not a picture</html>").decode())
    with pytest.raises(ToolError, match="press Install for ONNX"):
        bypicture.search(got["id"], {"box": [0, 0, 1, 1], "web": False})
