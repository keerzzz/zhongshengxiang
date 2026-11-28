"""Python parity implementation of @adt/core (adt-shot-rules@0.2, compliance, trajectory)."""
from __future__ import annotations

import math
from typing import Any

COMMERCIAL_RANK = {
    "non_commercial": 0,
    "image_only": 1,
    "allowed_with_conditions": 2,
    "allowed": 3,
}
TIER_RANK = {"free": 0, "pro": 1, "pack": 2}
MINOR_AGE_BANDS = {"infant", "child", "teen"}
CONFLICT_TAGS = {
    "slap", "shove", "fight", "bullying", "sexy", "lingerie",
    "swimwear_revealing", "domineering_ceo", "scheming",
    "扇耳光", "推搡", "打斗", "霸凌", "性感", "擦边",
}


def _sub(a: list[float], b: list[float]) -> list[float]:
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]


def _add(a: list[float], b: list[float]) -> list[float]:
    return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]


def _scale(v: list[float], s: float) -> list[float]:
    return [v[0] * s, v[1] * s, v[2] * s]


def _dot(a: list[float], b: list[float]) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _cross(a: list[float], b: list[float]) -> list[float]:
    return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]


def _norm(v: list[float]) -> float:
    return math.sqrt(v[0] ** 2 + v[1] ** 2 + v[2] ** 2)


def _normalize(v: list[float]) -> list[float]:
    n = _norm(v)
    if n < 1e-9:
        return [0.0, 0.0, 1.0]
    return [v[0] / n, v[1] / n, v[2] / n]


def build_camera_basis(pos: list[float], look_at: list[float], roll_deg: float = 0.0) -> dict[str, list[float]]:
    fwd = _normalize(_sub(look_at, pos))
    right = _cross(fwd, [0.0, 1.0, 0.0])
    right = [1.0, 0.0, 0.0] if _norm(right) < 1e-6 else _normalize(right)
    up = _normalize(_cross(right, fwd))
    if abs(roll_deg) > 1e-6:
        rad = math.radians(roll_deg)
        c, s = math.cos(rad), math.sin(rad)
        r2 = _add(_scale(right, c), _scale(up, s))
        u2 = _add(_scale(right, -s), _scale(up, c))
        right = _normalize(r2)
        up = _normalize(u2)
    return {"pos": list(pos), "right": right, "up": up, "fwd": fwd}


def project_point_to_ndc(
    pt: list[float],
    basis: dict[str, list[float]],
    focal_mm: float,
    effective_mm: tuple[float, float] = (13.5, 24.0),
    near_m: float = 0.05,
) -> dict[str, Any]:
    rel = _sub(pt, basis["pos"])
    x_cam = _dot(rel, basis["right"])
    y_cam = _dot(rel, basis["up"])
    z_cam = _dot(rel, basis["fwd"])
    if z_cam <= near_m:
        return {"nx": 0.0, "ny": 0.0, "z_cam": z_cam, "inside": False}
    w_mm, h_mm = effective_mm
    vfov = 2.0 * math.atan(h_mm / (2.0 * focal_mm))
    f = 1.0 / math.tan(vfov / 2.0)
    aspect = w_mm / h_mm
    ny = (y_cam * f) / z_cam
    nx = (x_cam * f / aspect) / z_cam
    inside = -1.0 <= nx <= 1.0 and -1.0 <= ny <= 1.0
    return {"nx": nx, "ny": ny, "z_cam": z_cam, "inside": inside}


def resolve_effective_gate_mm(
    sensor_mm: list[float], fit: str, explicit: list[float] | None = None
) -> tuple[float, float]:
    if explicit:
        return (float(explicit[0]), float(explicit[1]))
    if fit == "vertical_crop_9x16":
        h = float(sensor_mm[1])
        return (h * 9.0 / 16.0, h)
    return (float(sensor_mm[0]), float(sensor_mm[1]))


def default_landmarks_for_actor(
    actor: dict[str, Any], height_m: float = 1.7, head_to_body: float = 7.5, posture: str = "standing"
) -> dict[str, list[float]]:
    s = float(actor["transform"].get("scale", 1.0))
    h = height_m * s
    head_h = h / max(2.0, head_to_body)
    x, y, z = [float(v) for v in actor["transform"]["pos"]]
    if posture == "sitting":
        return {
            "foot": [x, y, z],
            "knee": [x, y + h * 0.25, z],
            "waist": [x, y + h * 0.46, z],
            "chest": [x, y + h * 0.60, z],
            "shoulder": [x, y + h * 0.69, z],
            "eye": [x, y + h * 0.76, z],
            "top": [x, y + h * 0.88, z],
        }
    neck_y = h - head_h
    return {
        "foot": [x, y, z],
        "knee": [x, y + neck_y * 0.32, z],
        "waist": [x, y + neck_y * 0.69, z],
        "chest": [x, y + neck_y * 0.83, z],
        "shoulder": [x, y + neck_y * 0.945, z],
        "eye": [x, y + h - head_h * 0.45, z],
        "top": [x, y + h, z],
    }


def _classify_shot_size(
    landmarks: dict[str, list[float]], basis: dict[str, list[float]], focal_mm: float, effective_mm: tuple[float, float]
) -> dict[str, Any]:
    proj = {k: project_point_to_ndc(v, basis, focal_mm, effective_mm) for k, v in landmarks.items()}
    if proj["top"]["inside"] and proj["foot"]["inside"]:
        ratio = (proj["top"]["ny"] - proj["foot"]["ny"]) / 2.0
        shot = "FS" if ratio >= 0.5 else ("LS" if ratio >= 0.2 else "ELS")
        return {"shot_size": shot, "lowest_visible_landmark": "foot", "subject_height_in_frame": round(ratio, 4)}
    for key, shot in [("foot", "FS"), ("knee", "MWS"), ("waist", "MS"), ("chest", "MCU"), ("shoulder", "CU")]:
        if proj[key]["inside"]:
            approx = (
                round((proj["top"]["ny"] - proj["foot"]["ny"]) / 2.0, 4)
                if proj["top"]["z_cam"] > 0.05 and proj["foot"]["z_cam"] > 0.05
                else None
            )
            return {"shot_size": shot, "lowest_visible_landmark": key, "subject_height_in_frame": approx}
    if proj["eye"]["inside"] or proj["top"]["inside"]:
        return {"shot_size": "ECU", "lowest_visible_landmark": "head", "subject_height_in_frame": None}
    return {"shot_size": "OUT_OF_FRAME", "lowest_visible_landmark": None, "subject_height_in_frame": None}


def _classify_angle(landmarks: dict[str, list[float]], basis: dict[str, list[float]], roll_deg: float) -> dict[str, Any]:
    eye = landmarks["eye"]
    dxz = math.hypot(basis["pos"][0] - eye[0], basis["pos"][2] - eye[2])
    elev_deg = math.degrees(math.atan2(basis["pos"][1] - eye[1], max(1e-6, dxz)))
    if basis["pos"][1] > 10.0 and elev_deg > 25.0:
        angle = "aerial"
    elif elev_deg > 60.0:
        angle = "overhead"
    elif elev_deg > 10.0:
        angle = "high"
    elif elev_deg < -60.0:
        angle = "worm"
    elif elev_deg < -10.0:
        angle = "low"
    else:
        angle = "eye_level"
    return {"angle": angle, "elevation_deg": round(elev_deg, 2), "dutch": abs(roll_deg) > 8.0}


def _classify_lens(focal_mm: float, effective_mm: tuple[float, float]) -> dict[str, Any]:
    eq = focal_mm * (math.hypot(36.0, 24.0) / math.hypot(effective_mm[0], effective_mm[1]))
    vfov = math.degrees(2.0 * math.atan(effective_mm[1] / (2.0 * focal_mm)))
    band = "ultra_wide" if eq < 18.0 else ("wide" if eq < 35.0 else ("long" if eq > 70.0 else "medium"))
    return {"lens_band": band, "eq_focal_ff_mm": round(eq, 1), "vfov_deg": round(vfov, 2)}


def _speed_from_rate(rate: float, slow_max: float, med_max: float) -> str:
    return "slow" if rate < slow_max else ("medium" if rate < med_max else "fast")


def decompose_camera_motion(
    keyframes: list[dict[str, Any]],
    subj_landmarks: dict[str, list[float]],
    effective_mm: tuple[float, float],
) -> list[dict[str, Any]]:
    if len(keyframes) < 2:
        return [{"primitive": "static", "speed": "slow", "magnitude": 0}]
    k0, k1 = keyframes[0], keyframes[-1]
    dt = max(0.1, float(k1["t_s"]) - float(k0["t_s"]))
    b0 = build_camera_basis(k0["pos"], k0["look_at"], k0.get("roll_deg", 0.0))
    b1 = build_camera_basis(k1["pos"], k1["look_at"], k1.get("roll_deg", 0.0))
    d_pos = _sub(k1["pos"], k0["pos"])
    dist0 = max(0.3, _norm(_sub(subj_landmarks["chest"], k0["pos"])))
    d_fwd = _dot(d_pos, b0["fwd"])
    d_right = _dot(d_pos, b0["right"])
    d_up = _dot(d_pos, b0["up"])
    pan_deg = math.degrees(math.atan2(_dot(b1["fwd"], b0["right"]), _dot(b1["fwd"], b0["fwd"])))
    tilt_deg = math.degrees(math.atan2(_dot(b1["fwd"], b0["up"]), _dot(b1["fwd"], b0["fwd"])))
    d_roll = float(k1.get("roll_deg", 0.0)) - float(k0.get("roll_deg", 0.0))
    zoom_ratio = math.log(float(k1["focal_mm"]) / float(k0["focal_mm"]))

    if (d_fwd > 0.2 and zoom_ratio < -0.15) or (d_fwd < -0.2 and zoom_ratio > 0.15):
        mag = round(abs(d_fwd) / dist0 + abs(zoom_ratio), 2)
        return [{"primitive": "dolly_zoom", "speed": _speed_from_rate(mag / dt, 0.15, 0.4), "magnitude": mag}]

    if abs(d_right) / dist0 > 0.15 and abs(pan_deg) > 8.0 and (d_right * pan_deg) < 0:
        p0 = project_point_to_ndc(subj_landmarks["chest"], b0, k0["focal_mm"], effective_mm)
        p1 = project_point_to_ndc(subj_landmarks["chest"], b1, k1["focal_mm"], effective_mm)
        if abs(p1["nx"] - p0["nx"]) < 0.2:
            mag = round(abs(pan_deg) / 90.0, 2)
            return [{
                "primitive": "arc_right" if d_right > 0 else "arc_left",
                "speed": _speed_from_rate(abs(pan_deg) / dt, 10.0, 28.0),
                "magnitude": mag,
            }]

    moves: list[dict[str, Any]] = []
    if abs(d_fwd) > 0.1:
        mag = round(abs(d_fwd) / dist0, 2)
        moves.append({"primitive": "push_in" if d_fwd > 0 else "pull_out", "speed": _speed_from_rate(mag / dt, 0.12, 0.35), "magnitude": mag})
    if abs(d_right) > 0.1:
        mag = round(abs(d_right) / dist0, 2)
        moves.append({"primitive": "truck_right" if d_right > 0 else "truck_left", "speed": _speed_from_rate(mag / dt, 0.12, 0.35), "magnitude": mag})
    if abs(d_up) > 0.1:
        mag = round(abs(d_up) / dist0, 2)
        moves.append({"primitive": "pedestal_up" if d_up > 0 else "pedestal_down", "speed": _speed_from_rate(mag / dt, 0.1, 0.3), "magnitude": mag})
    if abs(pan_deg) > 3.0:
        mag = round(abs(pan_deg) / 90.0, 2)
        moves.append({"primitive": "pan_right" if pan_deg > 0 else "pan_left", "speed": _speed_from_rate(abs(pan_deg) / dt, 10.0, 28.0), "magnitude": mag})
    if abs(tilt_deg) > 3.0:
        mag = round(abs(tilt_deg) / 45.0, 2)
        moves.append({"primitive": "tilt_up" if tilt_deg > 0 else "tilt_down", "speed": _speed_from_rate(abs(tilt_deg) / dt, 8.0, 22.0), "magnitude": mag})
    if abs(d_roll) > 3.0:
        mag = round(abs(d_roll) / 30.0, 2)
        moves.append({"primitive": "roll_ccw" if d_roll > 0 else "roll_cw", "speed": _speed_from_rate(abs(d_roll) / dt, 6.0, 18.0), "magnitude": mag})
    if abs(zoom_ratio) > 0.05:
        mag = round(abs(zoom_ratio), 2)
        moves.append({"primitive": "zoom_in" if zoom_ratio > 0 else "zoom_out", "speed": _speed_from_rate(mag / dt, 0.08, 0.25), "magnitude": mag})

    if not moves:
        return [{"primitive": "static", "speed": "slow", "magnitude": 0}]
    moves.sort(key=lambda m: m["magnitude"], reverse=True)
    return moves


def evaluate_stage(stage: dict[str, Any], landmarks_by_slot: dict[str, dict[str, list[float]]] | None = None) -> dict[str, Any]:
    resolved = dict(landmarks_by_slot or {})
    for actor in stage["actors"]:
        if actor["slot"] not in resolved:
            resolved[actor["slot"]] = default_landmarks_for_actor(actor)
    subj_lm = resolved[stage["subject_slot"]]
    k0 = stage["camera"]["keyframes"][0]
    k1 = stage["camera"]["keyframes"][-1]
    eff_mm = resolve_effective_gate_mm(
        stage["camera"]["gate"]["sensor_mm"],
        stage["camera"]["gate"]["fit"],
        stage["camera"]["gate"].get("effective_mm"),
    )
    b0 = build_camera_basis(k0["pos"], k0["look_at"], k0.get("roll_deg", 0.0))
    b1 = build_camera_basis(k1["pos"], k1["look_at"], k1.get("roll_deg", 0.0))
    s0 = _classify_shot_size(subj_lm, b0, k0["focal_mm"], eff_mm)
    s1 = _classify_shot_size(subj_lm, b1, k1["focal_mm"], eff_mm)

    visible_count = 0
    has_ots = False
    for actor in stage["actors"]:
        lm = resolved[actor["slot"]]
        vis = sum(1 for k in ("eye", "chest", "waist", "shoulder") if project_point_to_ndc(lm[k], b0, k0["focal_mm"], eff_mm)["inside"])
        if vis >= 2:
            visible_count += 1
            if actor["slot"] != stage["subject_slot"]:
                rad = math.radians(actor["transform"]["rot_y_deg"])
                afwd = [math.sin(rad), 0.0, math.cos(rad)]
                pr = project_point_to_ndc(lm["chest"], b0, k0["focal_mm"], eff_mm)
                if _norm(_sub(lm["chest"], b0["pos"])) < _norm(_sub(subj_lm["chest"], b0["pos"])) * 0.75 and _dot(afwd, b0["fwd"]) > 0.7 and abs(pr["nx"]) > 0.35:
                    has_ots = True
    framing = "ots" if has_ots else ("single" if visible_count <= 1 else ("two_shot" if visible_count == 2 else ("three_shot" if visible_count == 3 else "group")))

    a0 = _classify_angle(subj_lm, b0, k0.get("roll_deg", 0.0))
    a1 = _classify_angle(subj_lm, b1, k1.get("roll_deg", 0.0))
    l0 = _classify_lens(k0["focal_mm"], eff_mm)
    l1 = _classify_lens(k1["focal_mm"], eff_mm)
    moves = decompose_camera_motion(stage["camera"]["keyframes"], subj_lm, eff_mm)

    return {
        "rule_version": "adt-shot-rules@0.2",
        "shot_size_start": s0["shot_size"],
        "shot_size_end": s1["shot_size"],
        "framing": framing,
        "angle_start": a0["angle"],
        "angle_end": a1["angle"],
        "dutch": a0["dutch"] or a1["dutch"],
        "lens_band": l0["lens_band"],
        "moves": moves,
        "metrics": {
            "lowest_visible_landmark": [s0["lowest_visible_landmark"], s1["lowest_visible_landmark"]],
            "subject_height_in_frame": [s0["subject_height_in_frame"], s1["subject_height_in_frame"]],
            "elevation_deg": [a0["elevation_deg"], a1["elevation_deg"]],
            "eq_focal_ff_mm": [l0["eq_focal_ff_mm"], l1["eq_focal_ff_mm"]],
            "vfov_deg": [l0["vfov_deg"], l1["vfov_deg"]],
            "roll_deg": [k0.get("roll_deg", 0.0), k1.get("roll_deg", 0.0)],
        },
    }


def resolve_license(licenses: list[dict[str, Any]]) -> dict[str, Any]:
    if not licenses:
        return {"commercial": "allowed", "redistribute": True, "modification": "allowed", "credit": "optional", "credit_texts": [], "conditions": []}
    min_comm = "allowed"
    redistribute = True
    modification = "allowed"
    credit = "optional"
    credit_texts: list[str] = []
    conditions: list[str] = []
    for lic in licenses:
        if COMMERCIAL_RANK[lic["commercial"]] < COMMERCIAL_RANK[min_comm]:
            min_comm = lic["commercial"]
        if not lic["redistribute"]:
            redistribute = False
        if lic["modification"] == "prohibited":
            modification = "prohibited"
        if lic["credit"] == "required":
            credit = "required"
            if lic.get("credit_text") and lic["credit_text"] not in credit_texts:
                credit_texts.append(lic["credit_text"])
        for c in lic.get("conditions", []):
            if c not in conditions:
                conditions.append(c)
    return {
        "commercial": min_comm,
        "redistribute": redistribute,
        "modification": modification,
        "credit": credit,
        "credit_texts": credit_texts,
        "conditions": conditions,
    }


def run_preflight(target: dict[str, Any], assets_by_id: dict[str, dict[str, Any]], for_commercial_pack: bool = False) -> dict[str, Any]:
    ids: list[str] = []
    if target.get("type") == "recipe":
        slots = target["slots"]
        for k in ("character", "outfit", "style", "camera", "motion", "stage"):
            if slots.get(k):
                ids.append(slots[k])
        for k in ("pose", "scene"):
            v = slots.get(k)
            if isinstance(v, str):
                ids.append(v)
            elif isinstance(v, dict) and v.get("id"):
                ids.append(v["id"])
        ids.extend(slots.get("extra_refs", []))
    else:
        ids.append(target["scene"]["id"])
        if target.get("style"):
            ids.append(target["style"])
        for a in target["actors"]:
            ids.append(a["body"])
            for k in ("character", "outfit", "pose", "expression"):
                if a.get(k):
                    ids.append(a[k])
            if isinstance(a.get("motion"), dict) and a["motion"].get("id"):
                ids.append(a["motion"]["id"])
        for p in target.get("props", []):
            ids.append(p["id"])
    unique_ids = list(dict.fromkeys(ids))

    errors, warnings, resolved = [], [], []
    for aid in unique_ids:
        asset = assets_by_id.get(aid)
        if not asset:
            errors.append({"code": "PF_ERR_MISSING_ASSET", "level": "error", "message": f"Asset not found: {aid}", "asset_id": aid})
            continue
        resolved.append(asset)
        if asset["qc"]["status"] != "pass":
            errors.append({"code": "PF_ERR_QC_NOT_PASS", "level": "error", "message": f"QC not pass: {aid}", "asset_id": aid})

    if any(a["subject"]["age_band"] in MINOR_AGE_BANDS for a in resolved):
        for a in resolved:
            r = a["rating"]
            if not r["minor_safe"] or r["content_rating"] != "general" or r["violence"] != "none":
                errors.append({"code": "PF_ERR_MINOR_UNSAFE", "level": "error", "message": f"Unsafe minor combo: {a['id']}", "asset_id": a["id"]})
            if (a.get("motion") or {}).get("conflict_flag") is True or any(t.lower() in CONFLICT_TAGS for t in a.get("tags", [])):
                errors.append({"code": "PF_ERR_MINOR_CONFLICT_ACTION", "level": "error", "message": f"Minor conflict action: {a['id']}", "asset_id": a["id"]})

    lic_resolved = resolve_license([a["license"] for a in resolved])
    highest_tier = "free"
    for a in resolved:
        if TIER_RANK[a["tier"]] > TIER_RANK[highest_tier]:
            highest_tier = a["tier"]
    if for_commercial_pack and lic_resolved["commercial"] == "non_commercial":
        errors.append({"code": "PF_ERR_NON_COMMERCIAL_PACK", "level": "error", "message": "Non-commercial pack blocked"})
    if lic_resolved["credit"] == "required":
        warnings.append({"code": "PF_WARN_ATTRIBUTION_REQUIRED", "level": "warning", "message": "; ".join(lic_resolved["credit_texts"])})
    return {"ok": len(errors) == 0, "errors": errors, "warnings": warnings, "tier_resolved": highest_tier, "license_resolved": lic_resolved}


def align_wan_frame_count(frames: int) -> int:
    if frames <= 1:
        return 1
    k = max(1, round((frames - 1) / 4))
    return 4 * k + 1
