from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest
from PIL import Image

from adt_worker_common import (
    AigcComplianceError,
    build_aigc_payload,
    sign_aigc_digest,
    stamp_and_verify,
    verify_aigc_digest,
    verify_media_compliance,
)
from adt_worker_common.ci_aigc_label_lint import scan_codebase_for_bypass_functions
from adt_worker_common.labeling import _build_png_bytes_with_single_aigc, _extract_png_aigc_entries


def test_aigc_payload_and_ed25519_signature() -> None:
    env = build_aigc_payload(produce_id="ADT-20261128-000001")
    d = env.to_dict()["AIGC"]
    assert d["Label"] == "1"
    assert len(d["ContentProducer"]) == 27

    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    from cryptography.hazmat.primitives.serialization import Encoding, NoEncryption, PrivateFormat, PublicFormat

    sk = Ed25519PrivateKey.generate()
    sk_bytes = sk.private_bytes(Encoding.Raw, PrivateFormat.Raw, NoEncryption())
    pk_bytes = sk.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)

    sig = sign_aigc_digest(sk_bytes, "ADT-20261128-000001", "a" * 64)
    assert verify_aigc_digest(pk_bytes, "ADT-20261128-000001", "a" * 64, sig)
    assert not verify_aigc_digest(pk_bytes, "ADT-20261128-000002", "a" * 64, sig)


def test_png_rgb_and_16bit_depth_labeling_and_deduplication(tmp_path: Path) -> None:
    # 1. RGB portrait 540x960 (meets >= 0.05 * 540 = 27px explicit badge)
    src_rgb = tmp_path / "src_rgb.png"
    out_rgb = tmp_path / "out_rgb.png"
    Image.new("RGB", (540, 960), (48, 84, 120)).save(src_rgb)

    rep = stamp_and_verify(src_rgb, out_rgb, produce_id="ADT-20261128-PNG01")
    assert rep.aigc_count == 1
    assert rep.explicit_font_height_px is not None and rep.explicit_font_height_px >= 27
    assert rep.aigc_payload["AIGC"]["Label"] == "1"

    # Re-stamping preserves exactly one AIGC chunk (deduplicates old chunk)
    out_rgb2 = tmp_path / "out_rgb2.png"
    rep2 = stamp_and_verify(out_rgb, out_rgb2, produce_id="ADT-20261128-PNG02")
    assert rep2.aigc_count == 1
    assert rep2.aigc_payload["AIGC"]["ProduceID"] == "ADT-20261128-PNG02"

    # 2. 16-bit grayscale PNG preserves mode='I;16' & 1024-level depth outside bottom-right badge
    src_16 = tmp_path / "src_depth16.png"
    out_16 = tmp_path / "out_depth16.png"
    im16 = Image.new("I;16", (1024, 512))
    px = im16.load()
    for x in range(1024):
        for y in range(256):
            px[x, y] = x * 64
    im16.save(src_16)

    rep16 = stamp_and_verify(src_16, out_16, produce_id="ADT-20261128-D16")
    assert rep16.aigc_count == 1
    with Image.open(out_16) as check_16:
        assert check_16.mode == "I;16"
        top_row = check_16.load()
        assert [top_row[x, 0] for x in range(1024)] == [x * 64 for x in range(1024)]


def test_png_rejects_duplicate_or_missing_aigc_chunk(tmp_path: Path) -> None:
    src = tmp_path / "clean.png"
    Image.new("RGB", (320, 320), (20, 20, 20)).save(src)
    with pytest.raises(AigcComplianceError, match="Expected exactly 1 PNG AIGC chunk"):
        verify_media_compliance(src)

    # Inject two AIGC chunks manually before IEND -> verifier must fail
    one_aigc = _build_png_bytes_with_single_aigc(src.read_bytes(), '{"AIGC":{"Label":"1","ContentProducer":"A","ProduceID":"X"}}')
    assert len(_extract_png_aigc_entries(one_aigc)) == 1
    # Splice a second raw tEXt AIGC chunk right before the trailing IEND chunk (last 12 bytes)
    import struct, zlib

    extra_data = b'AIGC\x00{"AIGC":{"Label":"1","ContentProducer":"B","ProduceID":"Y"}}'
    extra_chunk = (
        struct.pack(">I", len(extra_data))
        + b"tEXt"
        + extra_data
        + struct.pack(">I", zlib.crc32(b"tEXt" + extra_data) & 0xFFFFFFFF)
    )
    dup_png = one_aigc[:-12] + extra_chunk + one_aigc[-12:]
    dup_path = tmp_path / "dup.png"
    dup_path.write_bytes(dup_png)
    with pytest.raises(AigcComplianceError, match="Expected exactly 1 PNG AIGC chunk, found 2"):
        verify_media_compliance(dup_path)


def test_jpeg_and_webp_single_xmp_aigc(tmp_path: Path) -> None:
    src = tmp_path / "src.png"
    Image.new("RGB", (600, 800), (110, 90, 70)).save(src)

    out_jpg = tmp_path / "out.jpg"
    rep_jpg = stamp_and_verify(src, out_jpg, produce_id="ADT-20261128-JPG01")
    assert rep_jpg.aigc_count == 1
    assert rep_jpg.explicit_font_height_px is not None and rep_jpg.explicit_font_height_px >= 30

    out_webp = tmp_path / "out.webp"
    rep_webp = stamp_and_verify(src, out_webp, produce_id="ADT-20261128-WEBP1")
    assert rep_webp.aigc_count == 1


def test_mp4_ffmpeg_drawtext_and_ffprobe_metadata(tmp_path: Path) -> None:
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        pytest.skip("ffmpeg/ffprobe unavailable")

    src_mp4 = tmp_path / "src.mp4"
    out_mp4 = tmp_path / "out.mp4"
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=#203040:s=540x960:r=15:d=2.5",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            str(src_mp4),
        ],
        check=True,
        capture_output=True,
    )

    rep = stamp_and_verify(src_mp4, out_mp4, produce_id="ADT-20261128-MP401")
    assert rep.aigc_count == 1
    assert rep.width == 540 and rep.height == 960
    assert rep.video_duration_s is not None and rep.video_duration_s >= 2.2
    assert rep.aigc_payload["AIGC"]["Label"] == "1"

    # Tampered/unlabeled source MP4 must fail verify_media_compliance
    with pytest.raises(AigcComplianceError, match="Expected exactly 1 MP4 AIGC metadata tag"):
        verify_media_compliance(src_mp4)


def test_codebase_has_zero_label_stripping_helpers() -> None:
    pkg_dir = Path(__file__).resolve().parents[1] / "adt_worker_common"
    assert scan_codebase_for_bypass_functions(pkg_dir) == []
