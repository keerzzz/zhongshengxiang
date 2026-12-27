#!/usr/bin/env python3
"""Offline ZSX video retake. Run inside a private local folder, with Python 3.10+.

python3 -I zsx-retake.py job.json result.mp4 result.json

Only process jobs you exported yourself. The two videos are embedded in the job.
Source frames [startFrame, endFrame) are replaced from frame 0 of the second video.
"""

import argparse
import base64
from fractions import Fraction
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile


LIMIT = 5 * 1024 * 1024
PREFIX = "data:video/mp4;base64,"


def check(condition, message):
    if not condition:
        raise ValueError(message)


def local_file(name, suffix):
    check(re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_ .()-]*" + re.escape(suffix), name),
          "请在当前目录使用文件名 / Use plain filenames in this folder")
    path = Path(name)
    check(not path.is_symlink() and not path.is_reserved(), "拒绝链接或设备 / Invalid file")
    return path


def run(tool, *args):
    executable = shutil.which(tool)
    check(executable, f"未找到 {tool} / Install {tool} on PATH")
    # Neither the executable nor any filename or filter comes from the job.
    result = subprocess.run([executable, "-v", "error", *args], stdin=subprocess.DEVNULL,
                            capture_output=True, timeout=180,
                            env={k: v for k, v in os.environ.items() if k != "FFREPORT"})
    check(result.returncode == 0 and not result.stderr,
          f"{tool} 解码或处理失败 / Check MP4 integrity and libx264 support")
    return result.stdout


def media(path):
    # Force a local MP4 demuxer, with external media references disabled.
    return ["-protocol_whitelist", "file", "-f", "mov", "-enable_drefs", "0",
            "-use_absolute_path", "0", "-i", path]


def extract(job, role, folder):
    uri = job[role]
    check(isinstance(uri, str) and uri.startswith(PREFIX), "仅限内嵌 MP4 / Embedded MP4 only")
    data = base64.b64decode(uri[len(PREFIX):], validate=True)
    check(len(data) <= LIMIT and data[4:8] == b"ftyp" and
          sha256(data).hexdigest() == job[role + "Sha256"], "文件或摘要不符 / Invalid MP4 or digest")
    path = folder / (role + ".mp4")
    path.write_bytes(data)
    return path


def probe(path, fps):
    info = json.loads(run("ffprobe", *media(path), "-show_streams", "-of", "json"))
    streams = info["streams"]
    videos = [s for s in streams if s["codec_type"] == "video"]
    audio = [s for s in streams if s["codec_type"] == "audio"]
    check(len(videos) == 1 and len(audio) <= 1 and len(streams) == 1 + len(audio),
          "仅限一条画面和可选单音轨 / One video and optional single AAC track only")
    v = videos[0]
    check(v["codec_name"] == "h264" and v["pix_fmt"] == "yuv420p" and
          v.get("field_order") == "progressive" and not v.get("side_data_list") and
          16 <= v["width"] <= 1920 and 16 <= v["height"] <= 1080 and
          v.get("sample_aspect_ratio", "1:1") == "1:1" and not v["disposition"]["attached_pic"],
          "仅限逐行 H.264 / Use square-pixel progressive H.264 yuv420p up to 1920×1080")
    size = (v["width"], v["height"])
    count, clock = int(v["nb_frames"]), Fraction(v["time_base"])
    check(0 < count <= 600 * fps and Fraction(v["avg_frame_rate"]) == fps and
          clock.numerator == 1 and v["start_pts"] == 0 and
          v["duration_ts"] * clock == Fraction(count, fps),
          "帧率或时基不符 / Require project fps, zero start and up to 600 seconds")
    if audio:
        a = audio[0]
        check(a["codec_name"] == "aac" and a["channels"] in (1, 2),
              "仅限单或双声道 AAC / Mono or stereo AAC only")
    # An average rate alone cannot rule out variable frame times or dropped frames.
    pts = json.loads(run("ffprobe", *media(path), "-select_streams", "v:0", "-show_frames",
                         "-show_entries", "frame=pts,width,height,pix_fmt,interlaced_frame",
                         "-of", "json"))["frames"]
    check(len(pts) == count and all(f["pts"] * clock == Fraction(i, fps) and
          (f["width"], f["height"]) == size and f["pix_fmt"] == "yuv420p" and
          not f.get("interlaced_frame") for i, f in enumerate(pts)),
          "帧时间或格式变化 / Non-uniform PTS or format")
    audio_timing = tuple(audio[0][key] for key in (
        "time_base", "start_pts", "duration_ts", "sample_rate", "channels", "nb_frames"
    )) if audio else None
    colors = tuple(v.get(k) for k in ("color_range", "color_space", "color_transfer", "color_primaries"))
    return size, count, clock, audio_timing, colors


def frame_hashes(path, count):
    raw = run("ffmpeg", "-nostdin", "-xerror", *media(path), "-map", "0:v:0", "-vsync", "0",
              "-pix_fmt", "yuv420p", "-threads:v", "1", "-f", "framehash", "-hash", "sha256", "-")
    hashes = [row.split(b",")[-1].strip() for row in raw.splitlines() if not row.startswith(b"#")]
    check(len(hashes) == count and all(re.fullmatch(b"[0-9a-f]{64}", h) for h in hashes),
          "解码帧数或摘要不符 / Frame count or digest mismatch")
    return hashes


def audio_hashes(path):
    args = ["-nostdin", "-xerror", *media(path), "-map", "0:a:0"]
    packets = run("ffmpeg", *args, "-c:a", "copy", "-f", "framehash", "-hash", "sha256", "-")
    pcm = run("ffmpeg", *args, "-c:a", "pcm_s16le", "-f", "hash", "-hash", "sha256", "-")
    return packets, pcm.decode("ascii").strip().removeprefix("SHA256=")


def process(raw, folder):
    job = json.loads(raw)
    check(job["format"] == "zsx-video-job-v1" and job["processingAuthorizationConfirmed"] is True and
          isinstance(job.get("requestId"), list) and len(job["requestId"]) == 4 and
          all(type(n) is int and 0 <= n < 2**32 for n in job["requestId"]) and
          re.fullmatch(r"[0-9a-f]{64}", job.get("targetSha256", "")),
          "请从工作台确认后重新导出 / Export an authorized job")
    fps, ticks, first, last, start, end, offset = (job[key] for key in (
        "fps", "ticksPerSecond", "sourceInFrame", "sourceOutFrame", "startFrame", "endFrame",
        "replacementStartFrame"))
    check(all(type(n) is int for n in (fps, ticks, first, last, start, end, offset)) and
          fps in (24, 25, 30) and 0 < ticks <= 2**53 - 1 and offset == 0 and
          0 <= first <= start < end <= last <= 600 * fps,
          "片段、帧范围或时基不符 / Invalid source range or timebase")
    base = extract(job, "base", folder)
    patch = extract(job, "replacement", folder)
    output = folder / "render.mp4"
    original = probe(base, fps)
    size, count, clock, audio, colors = original
    patch_size, length, _, _, patch_colors = probe(patch, fps)
    check(last <= count and length >= end - start and size == patch_size and colors == patch_colors,
          "请检查片段出点及替换片长度、尺寸和色彩 / Check trim, patch length, size and color tags")
    before, replacement = frame_hashes(base, count), frame_hashes(patch, length)[:end - start]
    changes = sum(a != b for a, b in zip(before[start:end], replacement, strict=True))
    check(changes, "替换画面无变化 / Identical replacement frames")

    # Split on decoded frame numbers. Rebuild timestamps once on the original track clock.
    parts = [(0, 0, start), (1, 0, end - start), (0, end, count)]
    filters, labels = [], []
    for stream, begin, stop in parts:
        if begin == stop:
            continue
        label = f"[p{len(labels)}]"
        filters.append(f"[{stream}:v:0]trim=start_frame={begin}:end_frame={stop},setpts=PTS-STARTPTS{label}")
        labels.append(label)
    filters.append("".join(labels) + f"concat=n={len(labels)}:v=1:a=0,settb=1/{fps},setpts=N[v]")
    run("ffmpeg", "-nostdin", "-n", "-xerror", *media(base), *media(patch),
        "-filter_complex", ";".join(filters), "-map", "[v]", "-map", "0:a:0?", "-c:a", "copy",
        "-map_metadata", "-1", "-map_chapters", "-1", "-c:v", "libx264", "-qp", "0",
        "-threads:v", "2", "-pix_fmt", "yuv420p", "-r", str(fps), "-fps_mode", "cfr",
        "-video_track_timescale", str(clock.denominator), "-fs", str(LIMIT + 1), output)
    check(output.stat().st_size <= LIMIT, "成片超过 5 MiB / Output exceeds 5 MiB")
    check(probe(output, fps) == original, "产物时基或轨道有变化 / Output timing or stream mismatch")
    actual = frame_hashes(output, count)
    check(actual == before[:start] + replacement + before[end:], "画面校验失败 / Frame mismatch")
    pcm = None
    if audio:
        packets, pcm = audio_hashes(base)
        check(audio_hashes(output) == (packets, pcm), "音轨校验失败 / Audio mismatch")
    receipt = {
        "format": "zsx-video-result-v1", "jobSha256": sha256(raw).hexdigest(),
        "baseSha256": job["baseSha256"], "replacementSha256": job["replacementSha256"],
        "outputSha256": sha256(output.read_bytes()).hexdigest(), "frameCount": count,
        "width": size[0], "height": size[1], "fps": fps, "ticksPerSecond": ticks,
        "startFrame": start, "endFrame": end, "changedFrames": changes, "audioPcmSha256": pcm,
    }
    return output, receipt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("job")
    parser.add_argument("output")
    parser.add_argument("receipt")
    args = parser.parse_args()
    try:
        job = local_file(args.job, ".json")
        output = local_file(args.output, ".mp4")
        receipt = local_file(args.receipt, ".json")
        check(not output.exists() and not receipt.exists(), "请使用新文件名 / Output already exists")
        check(job.is_file(), "请选择本地任务文件 / Choose a regular job file")
        with os.fdopen(os.open(job, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)), "rb") as stream:
            check(stat.S_ISREG(os.fstat(stream.fileno()).st_mode), "Invalid job file")
            raw = stream.read(3 * LIMIT + 1)
        check(len(raw) <= 3 * LIMIT, "任务文件过大 / Job too large")
        with tempfile.TemporaryDirectory(dir=".") as tmp:
            folder = Path(tmp)
            rendered, result = process(raw, folder)
            report = folder / "report.json"
            report.write_text(json.dumps(result, indent=2), encoding="utf-8")
            # Publish verified files only, with no overwrite even if a name appeared during processing.
            os.link(rendered, output)
            os.link(report, receipt)
        print(f"逐帧校验通过 / Checked {result['frameCount']} frames, {result['changedFrames']} changed")
    except (OSError, ValueError, KeyError, TypeError, IndexError, ArithmeticError, RecursionError,
            subprocess.TimeoutExpired) as exc:
        parser.exit(1, f"返修中止，保留原片 / Retake stopped. Keep original. {exc}\n")


if __name__ == "__main__":
    main()
