"""GB 45438-2025 explicit corner labeling + single implicit AIGC metadata writer & verifier."""

from __future__ import annotations

import html
import json
import math
import os
import re
import shutil
import struct
import subprocess
import tempfile
import zlib
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

from .aigc_spec import DEFAULT_DEV_PRODUCER_CODE_27, AigcMetadataEnvelope, build_aigc_payload

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
CJK_FONT_CANDIDATES = (
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Medium.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf",
    "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
)
XMP_AIGC_RE = re.compile(r"<xmp:AIGC>([\s\S]*?)</xmp:AIGC>")


class AigcComplianceError(RuntimeError):
    """Raised whenever GB 45438-2025 explicit or implicit verification fails."""


@dataclass(frozen=True, slots=True)
class MediaComplianceReport:
    path: str
    media_kind: str
    width: int
    height: int
    aigc_count: int
    aigc_payload: dict[str, Any]
    explicit_font_height_px: int | None = None
    video_duration_s: float | None = None


def _resolve_font_path(font_path: str | Path | None = None) -> str | None:
    if font_path is not None:
        p = Path(font_path)
        if not p.is_file():
            raise FileNotFoundError(f"Requested font path does not exist: {p}")
        return str(p)
    for candidate in CJK_FONT_CANDIDATES:
        if os.path.isfile(candidate):
            return candidate
    return None


def _load_sized_font(
    target_min_h: int,
    text: str,
    max_width: int,
    font_path: str | None,
) -> tuple[ImageFont.FreeTypeFont | ImageFont.ImageFont, str, int, int, int]:
    active_text = text
    font_size = max(target_min_h, 10)

    def _make_font(sz: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
        if font_path:
            return ImageFont.truetype(font_path, sz)
        try:
            return ImageFont.load_default(size=sz)
        except TypeError:
            return ImageFont.load_default()

    font = _make_font(font_size)
    bbox = font.getbbox(active_text)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]

    # Grow font size slightly if actual glyph box height falls short of 0.052 * min_dim
    for _ in range(10):
        if th >= target_min_h:
            break
        font_size = math.ceil(font_size * max(target_min_h / max(th, 1), 1.08))
        font = _make_font(font_size)
        bbox = font.getbbox(active_text)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]

    # Compact to legal short form "AI生成" if full CJK string overflows very narrow assets
    if tw > max_width and active_text != "AI生成":
        active_text = "AI生成"
        bbox = font.getbbox(active_text)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]

    return font, active_text, tw, th, font_size


def _draw_explicit_badge_on_image(
    img: Image.Image,
    label_text: str = "人工智能生成合成",
    font_path: str | None = None,
) -> tuple[Image.Image, int]:
    w, h = img.size
    min_dim = min(w, h)
    margin = max(2, round(0.025 * min_dim))
    target_min_h = math.ceil(0.052 * min_dim)
    max_text_w = max(w - 2 * margin, 16)

    font, chosen_text, tw, th, _font_sz = _load_sized_font(
        target_min_h=target_min_h,
        text=label_text,
        max_width=max_text_w,
        font_path=font_path,
    )
    if th < math.ceil(0.05 * min_dim):
        raise AigcComplianceError(
            f"Rendered explicit label height {th}px is below GB 45438 5% threshold ({math.ceil(0.05 * min_dim)}px)"
        )

    bbox = font.getbbox(chosen_text)
    stroke_w = max(1, round(th * 0.06))
    x = max(margin, w - margin - tw - stroke_w)
    y = max(margin, h - margin - th - stroke_w) - bbox[1]

    if img.mode == "I;16":
        # Composite crisp stroke (0) and highlight text (62000) directly onto 16-bit buffer
        stroke_mask = Image.new("L", (w, h), 0)
        fill_mask = Image.new("L", (w, h), 0)
        ImageDraw.Draw(stroke_mask).text((x, y), chosen_text, font=font, fill=255, stroke_width=stroke_w)
        ImageDraw.Draw(fill_mask).text((x, y), chosen_text, font=font, fill=255, stroke_width=0)

        out = img.copy()
        out_px = out.load()
        s_px = stroke_mask.load()
        f_px = fill_mask.load()
        y0 = max(0, h - margin - th - stroke_w * 4)
        x0 = max(0, w - margin - tw - stroke_w * 4)
        for py in range(y0, h):
            for px in range(x0, w):
                if f_px[px, py] > 16:
                    alpha = f_px[px, py] / 255.0
                    orig = out_px[px, py]
                    out_px[px, py] = int(orig * (1.0 - alpha) + 62000 * alpha)
                elif s_px[px, py] > 16:
                    alpha = (s_px[px, py] / 255.0) * 0.75
                    orig = out_px[px, py]
                    out_px[px, py] = int(orig * (1.0 - alpha))
        return out, th

    base = img.convert("RGBA")
    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    draw.text(
        (x, y),
        chosen_text,
        font=font,
        fill=(255, 255, 255, 232),
        stroke_width=stroke_w,
        stroke_fill=(0, 0, 0, 192),
    )
    composited = Image.alpha_composite(base, overlay)
    if img.mode in ("RGB", "L"):
        return composited.convert(img.mode), th
    return composited, th


def _parse_png_chunks(raw: bytes) -> list[tuple[bytes, bytes]]:
    if not raw.startswith(PNG_SIGNATURE):
        raise AigcComplianceError("Invalid PNG file signature")
    chunks: list[tuple[bytes, bytes]] = []
    pos = 8
    while pos + 12 <= len(raw):
        (length,) = struct.unpack(">I", raw[pos : pos + 4])
        ctype = raw[pos + 4 : pos + 8]
        data = raw[pos + 8 : pos + 8 + length]
        crc_offset = pos + 8 + length
        if crc_offset + 4 > len(raw):
            raise AigcComplianceError(f"Truncated PNG chunk {ctype!r}")
        (expected_crc,) = struct.unpack(">I", raw[crc_offset : crc_offset + 4])
        actual_crc = zlib.crc32(ctype + data) & 0xFFFFFFFF
        if actual_crc != expected_crc:
            raise AigcComplianceError(f"Corrupt PNG CRC in chunk {ctype!r}")
        chunks.append((ctype, data))
        pos = crc_offset + 4
        if ctype == b"IEND":
            break
    return chunks


def _build_png_bytes_with_single_aigc(raw_png: bytes, aigc_json: str) -> bytes:
    chunks = _parse_png_chunks(raw_png)
    filtered: list[tuple[bytes, bytes]] = []
    for ctype, data in chunks:
        if ctype in (b"tEXt", b"iTXt", b"zTXt"):
            kw = data.split(b"\x00", 1)[0]
            if kw.upper() == b"AIGC":
                continue
        if ctype == b"IEND":
            continue
        filtered.append((ctype, data))

    filtered.append((b"tEXt", b"AIGC\x00" + aigc_json.encode("utf-8")))
    filtered.append((b"IEND", b""))

    out = bytearray(PNG_SIGNATURE)
    for ctype, data in filtered:
        out.extend(struct.pack(">I", len(data)))
        out.extend(ctype)
        out.extend(data)
        out.extend(struct.pack(">I", zlib.crc32(ctype + data) & 0xFFFFFFFF))
    return bytes(out)


def _extract_png_aigc_entries(raw: bytes) -> list[str]:
    entries: list[str] = []
    for ctype, data in _parse_png_chunks(raw):
        if ctype not in (b"tEXt", b"iTXt", b"zTXt"):
            continue
        kw, rest = data.split(b"\x00", 1) if b"\x00" in data else (data, b"")
        if kw.upper() != b"AIGC":
            continue
        if ctype == b"tEXt":
            entries.append(rest.decode("utf-8"))
        elif ctype == b"zTXt":
            entries.append(zlib.decompress(rest[1:]).decode("utf-8"))
        else:
            # iTXt: comp_flag(1) + comp_method(1) + lang\0 + trans\0 + text
            comp_flag = rest[0]
            parts = rest[2:].split(b"\x00", 2)
            text_bytes = parts[2] if len(parts) == 3 else rest[2:]
            if comp_flag == 1:
                text_bytes = zlib.decompress(text_bytes)
            entries.append(text_bytes.decode("utf-8"))
    return entries


def _build_xmp_packet(aigc_json: str) -> bytes:
    escaped = html.escape(aigc_json, quote=False)
    xml = (
        '<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>'
        '<x:xmpmeta xmlns:x="adobe:ns:meta/">'
        '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
        '<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/">'
        f"<xmp:AIGC>{escaped}</xmp:AIGC>"
        "</rdf:Description>"
        "</rdf:RDF>"
        "</x:xmpmeta>"
        '<?xpacket end="w"?>'
    )
    return xml.encode("utf-8")


def _extract_xmp_aigc_entries(raw: bytes) -> list[str]:
    decoded = raw.decode("utf-8", errors="ignore")
    return [html.unescape(m) for m in XMP_AIGC_RE.findall(decoded)]


def _ffprobe_json(path: Path) -> dict[str, Any]:
    ffprobe_bin = shutil.which("ffprobe")
    if not ffprobe_bin:
        raise AigcComplianceError("ffprobe binary is required for MP4 compliance verification")
    proc = subprocess.run(
        [ffprobe_bin, "-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", str(path)],
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(proc.stdout)


def _validate_aigc_json_object(raw_json: str) -> dict[str, Any]:
    try:
        parsed = json.loads(raw_json)
    except json.JSONDecodeError as exc:
        raise AigcComplianceError(f"AIGC metadata is not valid JSON: {exc}") from exc
    if not isinstance(parsed, dict) or not isinstance(parsed.get("AIGC"), dict):
        raise AigcComplianceError("Implicit AIGC metadata must contain top-level 'AIGC' object")
    aigc = parsed["AIGC"]
    if str(aigc.get("Label", "")) != "1":
        raise AigcComplianceError(f"AIGC.Label must be '1', got {aigc.get('Label')!r}")
    if not str(aigc.get("ProduceID", "")).strip():
        raise AigcComplianceError("AIGC.ProduceID must be non-empty")
    if not str(aigc.get("ContentProducer", "")).strip():
        raise AigcComplianceError("AIGC.ContentProducer must be non-empty")
    return parsed


def verify_media_compliance(path: str | Path) -> MediaComplianceReport:
    """Independently reads back an image or MP4 file and asserts single valid GB 45438-2025 AIGC metadata."""
    p = Path(path)
    if not p.is_file():
        raise AigcComplianceError(f"Target media file not found: {p}")

    ext = p.suffix.lower()
    if ext == ".png":
        raw = p.read_bytes()
        entries = _extract_png_aigc_entries(raw)
        if len(entries) != 1:
            raise AigcComplianceError(f"Expected exactly 1 PNG AIGC chunk, found {len(entries)}")
        parsed = _validate_aigc_json_object(entries[0])
        with Image.open(p) as im:
            w, h = im.size
        return MediaComplianceReport(
            path=str(p),
            media_kind="png",
            width=w,
            height=h,
            aigc_count=len(entries),
            aigc_payload=parsed,
        )

    if ext in (".jpg", ".jpeg", ".webp"):
        raw = p.read_bytes()
        entries = _extract_xmp_aigc_entries(raw)
        if len(entries) != 1:
            raise AigcComplianceError(f"Expected exactly 1 XMP AIGC tag in {ext}, found {len(entries)}")
        parsed = _validate_aigc_json_object(entries[0])
        with Image.open(p) as im:
            w, h = im.size
        return MediaComplianceReport(
            path=str(p),
            media_kind=ext.lstrip("."),
            width=w,
            height=h,
            aigc_count=len(entries),
            aigc_payload=parsed,
        )

    if ext == ".mp4":
        probe = _ffprobe_json(p)
        fmt = probe.get("format", {})
        streams = probe.get("streams", [])
        v_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
        if not v_stream:
            raise AigcComplianceError(f"No video stream found in {p}")

        aigc_values: list[str] = []
        for tag_map in [fmt.get("tags", {}), *(s.get("tags", {}) for s in streams)]:
            if isinstance(tag_map, dict):
                for k, v in tag_map.items():
                    if str(k).lower() == "aigc" and v is not None:
                        aigc_values.append(str(v))

        if len(aigc_values) != 1:
            raise AigcComplianceError(f"Expected exactly 1 MP4 AIGC metadata tag, found {len(aigc_values)}")
        parsed = _validate_aigc_json_object(aigc_values[0])
        duration_s = float(fmt.get("duration") or v_stream.get("duration") or 0.0)
        return MediaComplianceReport(
            path=str(p),
            media_kind="mp4",
            width=int(v_stream["width"]),
            height=int(v_stream["height"]),
            aigc_count=len(aigc_values),
            aigc_payload=parsed,
            video_duration_s=duration_s,
        )

    raise AigcComplianceError(f"Unsupported media extension for GB 45438 verification: {ext}")


def _escape_ffmpeg_drawtext_arg(value: str) -> str:
    return value.replace("\\", "\\\\").replace(":", "\\:").replace("'", "\\'")


def stamp_and_verify(
    input_path: str | Path,
    output_path: str | Path,
    *,
    produce_id: str,
    content_producer: str = DEFAULT_DEV_PRODUCER_CODE_27,
    label_text: str = "人工智能生成合成",
    font_path: str | Path | None = None,
    video_duration_s: float = 2.2,
    always_on_video: bool = False,
    aigc_envelope: AigcMetadataEnvelope | None = None,
) -> MediaComplianceReport:
    """
    Stamps GB 45438-2025 explicit bottom-right label (>= 5% short side, >= 2s video) and
    exactly one implicit AIGC JSON metadata block, then runs independent readback verification.
    """
    src = Path(input_path)
    dst = Path(output_path)
    dst.parent.mkdir(parents=True, exist_ok=True)

    envelope = aigc_envelope or build_aigc_payload(
        produce_id=produce_id,
        content_producer=content_producer,
    )
    aigc_json = envelope.to_json()
    resolved_font = _resolve_font_path(font_path)
    ext = dst.suffix.lower()

    if ext in (".png", ".jpg", ".jpeg", ".webp"):
        with Image.open(src) as img:
            img.load()
            labeled, font_h = _draw_explicit_badge_on_image(img, label_text=label_text, font_path=resolved_font)
            if ext == ".png":
                with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tmp:
                    tmp_path = Path(tmp.name)
                try:
                    labeled.save(tmp_path, format="PNG")
                    dst.write_bytes(_build_png_bytes_with_single_aigc(tmp_path.read_bytes(), aigc_json))
                finally:
                    tmp_path.unlink(missing_ok=True)
            else:
                xmp_bytes = _build_xmp_packet(aigc_json)
                if ext in (".jpg", ".jpeg"):
                    labeled.convert("RGB").save(dst, format="JPEG", quality=94, xmp=xmp_bytes)
                else:
                    labeled.save(dst, format="WEBP", quality=92, xmp=xmp_bytes)

        report = verify_media_compliance(dst)
        return MediaComplianceReport(
            path=report.path,
            media_kind=report.media_kind,
            width=report.width,
            height=report.height,
            aigc_count=report.aigc_count,
            aigc_payload=report.aigc_payload,
            explicit_font_height_px=font_h,
        )

    if ext == ".mp4":
        ffmpeg_bin = shutil.which("ffmpeg")
        if not ffmpeg_bin:
            raise AigcComplianceError("ffmpeg binary is required for MP4 labeling")
        probe = _ffprobe_json(src)
        v_stream = next((s for s in probe.get("streams", []) if s.get("codec_type") == "video"), None)
        if not v_stream:
            raise AigcComplianceError(f"Source video missing video stream: {src}")
        w = int(v_stream["width"])
        h = int(v_stream["height"])
        min_dim = min(w, h)
        margin = max(4, round(0.025 * min_dim))
        font_px = math.ceil(0.052 * min_dim)
        text_val = label_text if w >= font_px * len(label_text) * 1.15 else "AI生成"

        drawtext_parts = []
        if resolved_font:
            drawtext_parts.append(f"fontfile={_escape_ffmpeg_drawtext_arg(resolved_font)}")
        drawtext_parts.extend(
            [
                f"text='{_escape_ffmpeg_drawtext_arg(text_val)}'",
                f"fontsize={font_px}",
                "fontcolor=white@0.88",
                f"borderw={max(1, round(font_px * 0.06))}",
                "bordercolor=black@0.75",
                f"x=w-tw-{margin}",
                f"y=h-th-{margin}",
            ]
        )
        if not always_on_video:
            dur = max(float(video_duration_s), 2.2)
            drawtext_parts.append(f"enable='between(t,0,{dur:.3f})'")
        vf_expr = "drawtext=" + ":".join(drawtext_parts)

        cmd = [
            ffmpeg_bin,
            "-y",
            "-i",
            str(src),
            "-vf",
            vf_expr,
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "copy",
            "-map_metadata",
            "-1",
            "-movflags",
            "+use_metadata_tags",
            "-metadata",
            f"AIGC={aigc_json}",
            str(dst),
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True)
        if proc.returncode != 0:
            raise AigcComplianceError(f"ffmpeg labeling failed: {proc.stderr[-600:]}")

        report = verify_media_compliance(dst)
        return MediaComplianceReport(
            path=report.path,
            media_kind=report.media_kind,
            width=report.width,
            height=report.height,
            aigc_count=report.aigc_count,
            aigc_payload=report.aigc_payload,
            explicit_font_height_px=font_px,
            video_duration_s=report.video_duration_s,
        )

    raise AigcComplianceError(f"Unsupported output extension for stamping: {ext}")
