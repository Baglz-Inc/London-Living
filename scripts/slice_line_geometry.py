#!/usr/bin/env python3
"""Slice rail legs from ordered, merged, per-branch line geometry."""

from __future__ import annotations

import math
from typing import Iterable

Coord = list[float]


def haversine_km(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    radius = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * radius * math.asin(min(1.0, math.sqrt(a)))


def path_length(coords: list[Coord]) -> float:
    return sum(
        haversine_km(left[0], left[1], right[0], right[1])
        for left, right in zip(coords, coords[1:])
    )


def _clean(coords: Iterable[Coord], min_km: float = 0.002) -> list[Coord]:
    cleaned: list[Coord] = []
    for point in coords:
        item = [round(float(point[0]), 5), round(float(point[1]), 5)]
        if cleaned and haversine_km(cleaned[-1][0], cleaned[-1][1], item[0], item[1]) < min_km:
            continue
        cleaned.append(item)
    return cleaned


def _endpoint_distance(left: list[Coord], right: list[Coord], left_end: str, right_end: str) -> float:
    a = left[0] if left_end == "start" else left[-1]
    b = right[0] if right_end == "start" else right[-1]
    return haversine_km(a[0], a[1], b[0], b[1])


def _heading(start: Coord, end: Coord) -> float:
    return math.atan2(end[0] - start[0], end[1] - start[1])


def _heading_delta(left: float, right: float) -> float:
    return abs((right - left + math.pi) % (2 * math.pi) - math.pi)


def _oriented(branch: list[Coord], end: str) -> list[Coord]:
    return list(reversed(branch)) if end == "start" else branch


def _point_along(branch: list[Coord], from_start: bool, distance_km: float) -> Coord:
    if from_start:
        walked = 0.0
        for left, right in zip(branch, branch[1:]):
            span = haversine_km(left[0], left[1], right[0], right[1])
            if walked + span >= distance_km:
                return right
            walked += span
        return branch[-1]
    walked = 0.0
    for right, left in zip(reversed(branch), reversed(branch[:-1])):
        span = haversine_km(left[0], left[1], right[0], right[1])
        if walked + span >= distance_km:
            return left
        walked += span
    return branch[0]


def _arrive_heading(branch: list[Coord]) -> float:
    start = _point_along(branch, False, 0.08)
    return _heading(start, branch[-1])


def _depart_heading(branch: list[Coord]) -> float:
    end = _point_along(branch, True, 0.08)
    return _heading(branch[0], end)


def _trim_reverse_stubs(branch: list[Coord]) -> list[Coord]:
    trimmed = list(branch)
    for _ in range(8):
        if len(trimmed) < 4:
            break
        ahead = _point_along(trimmed[1:], True, 0.18)
        if _heading_delta(_heading(trimmed[0], trimmed[1]), _heading(trimmed[1], ahead)) > math.radians(120):
            trimmed = trimmed[1:]
            continue
        break
    for _ in range(8):
        if len(trimmed) < 4:
            break
        behind = _point_along(trimmed[:-1], False, 0.18)
        if _heading_delta(_heading(behind, trimmed[-2]), _heading(trimmed[-2], trimmed[-1])) > math.radians(120):
            trimmed = trimmed[:-1]
            continue
        break
    return trimmed


def _split_retraces(branch: list[Coord]) -> list[list[Coord]]:
    if len(branch) < 8:
        return [branch]
    along = [0.0]
    for left, right in zip(branch, branch[1:]):
        along.append(along[-1] + haversine_km(left[0], left[1], right[0], right[1]))
    total = along[-1]
    cuts = [0]
    for index in range(1, len(branch) - 2):
        if along[index] < 0.45 or total - along[index] < 0.45:
            continue
        for earlier in range(index - 1):
            if along[index] - along[earlier] < 0.45:
                continue
            if haversine_km(branch[index][0], branch[index][1], branch[earlier][0], branch[earlier][1]) <= 0.035:
                if index - cuts[-1] >= 4:
                    cuts.append(index)
                break
    cuts.append(len(branch) - 1)
    pieces = []
    for start, end in zip(cuts, cuts[1:]):
        piece = branch[start : end + 1]
        if len(piece) >= 2 and path_length(piece) >= 0.04:
            pieces.append(piece)
    return pieces or [branch]


def merge_branches(fragments: list[list[Coord]], join_km: float = 0.04) -> list[list[Coord]]:
    branches = []
    for fragment in fragments:
        cleaned = _trim_reverse_stubs(_clean(fragment))
        if len(cleaned) < 2 or path_length(cleaned) < 0.04:
            continue
        branches.append(cleaned)
    changed = True
    while changed:
        changed = False
        best: tuple[float, int, int, str, str] | None = None
        for i in range(len(branches)):
            for j in range(i + 1, len(branches)):
                for left_end in ("start", "end"):
                    for right_end in ("start", "end"):
                        dist = _endpoint_distance(branches[i], branches[j], left_end, right_end)
                        if dist > join_km:
                            continue
                        left = _oriented(branches[i], left_end)
                        right = branches[j] if right_end == "start" else list(reversed(branches[j]))
                        if len(left) < 2 or len(right) < 2:
                            continue
                        arrive = _arrive_heading(left)
                        depart = _depart_heading(right)
                        if _heading_delta(arrive, depart) > math.radians(75):
                            continue
                        if best is None or dist < best[0]:
                            best = (dist, i, j, left_end, right_end)
        if best is None:
            break
        _dist, i, j, left_end, right_end = best
        left = _oriented(branches[i], left_end)
        right = branches[j] if right_end == "start" else list(reversed(branches[j]))
        branches[i] = _trim_reverse_stubs(_clean([*left, *right]))
        del branches[j]
        changed = True
    closed: list[list[Coord]] = []
    for branch in branches:
        if (
            len(branch) >= 8
            and haversine_km(branch[0][0], branch[0][1], branch[-1][0], branch[-1][1]) <= join_km
            and _heading_delta(_arrive_heading(branch), _depart_heading(branch))
            <= math.radians(75)
        ):
            branch = _clean([*branch, branch[0]])
        closed.append(branch)
    return closed


def project_candidates(
    shape: list[Coord],
    lon: float,
    lat: float,
    max_km: float,
) -> list[tuple[float, float, Coord, int]]:
    hits: list[tuple[float, float, Coord, int]] = []
    walked = 0.0
    for index, (start, end) in enumerate(zip(shape, shape[1:])):
        span = haversine_km(start[0], start[1], end[0], end[1])
        lat0 = math.radians((start[1] + end[1]) / 2)
        x1 = start[0] * math.cos(lat0)
        y1 = start[1]
        x2 = end[0] * math.cos(lat0)
        y2 = end[1]
        x = lon * math.cos(lat0)
        y = lat
        dx = x2 - x1
        dy = y2 - y1
        denom = dx * dx + dy * dy
        t = 0.0 if denom == 0 else max(0.0, min(1.0, ((x - x1) * dx + (y - y1) * dy) / denom))
        point = [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t]
        km = haversine_km(lon, lat, point[0], point[1])
        hits.append((km, walked + span * t, point, index))
        walked += span
    candidates = []
    for index, hit in enumerate(hits):
        left = hits[index - 1][0] if index else 1e9
        right = hits[index + 1][0] if index + 1 < len(hits) else 1e9
        if hit[0] <= max_km and hit[0] <= left and hit[0] <= right:
            candidates.append(hit)
    if not candidates and hits:
        best = min(hits, key=lambda item: item[0])
        if best[0] <= max_km:
            candidates.append(best)
    return candidates


def project(shape: list[Coord], lon: float, lat: float) -> tuple[float, float, Coord, int]:
    best_km = 1e9
    best_along = 0.0
    best_point: Coord = shape[0]
    best_index = 0
    walked = 0.0
    for index, (start, end) in enumerate(zip(shape, shape[1:])):
        span = haversine_km(start[0], start[1], end[0], end[1])
        lat0 = math.radians((start[1] + end[1]) / 2)
        x1 = start[0] * math.cos(lat0)
        y1 = start[1]
        x2 = end[0] * math.cos(lat0)
        y2 = end[1]
        x = lon * math.cos(lat0)
        y = lat
        dx = x2 - x1
        dy = y2 - y1
        denom = dx * dx + dy * dy
        t = 0.0 if denom == 0 else max(0.0, min(1.0, ((x - x1) * dx + (y - y1) * dy) / denom))
        point = [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t]
        km = haversine_km(lon, lat, point[0], point[1])
        if km < best_km:
            best_km = km
            best_along = walked + span * t
            best_point = point
            best_index = index
        walked += span
    return best_km, best_along, best_point, best_index


def _slice_forward(shape: list[Coord], start_along: float, end_along: float) -> list[Coord]:
    coords: list[Coord] = []
    walked = 0.0
    start_point = None
    end_point = None
    for index, point in enumerate(shape):
        if index > 0:
            prev = shape[index - 1]
            span = haversine_km(prev[0], prev[1], point[0], point[1])
            if start_point is None and walked <= start_along <= walked + span + 1e-9:
                t = 0.0 if span == 0 else (start_along - walked) / span
                start_point = [prev[0] + (point[0] - prev[0]) * t, prev[1] + (point[1] - prev[1]) * t]
            if end_point is None and walked <= end_along <= walked + span + 1e-9:
                t = 0.0 if span == 0 else (end_along - walked) / span
                end_point = [prev[0] + (point[0] - prev[0]) * t, prev[1] + (point[1] - prev[1]) * t]
            walked += span
        if start_along < walked < end_along:
            coords.append(point)
    if start_point is None:
        start_point = shape[0]
    if end_point is None:
        end_point = shape[-1]
    return _clean([start_point, *coords, end_point])


def slice_branch(shape: list[Coord], start: dict, end: dict, ring: bool) -> list[Coord] | None:
    start_hits = project_candidates(shape, start["lon"], start["lat"], 0.42)
    end_hits = project_candidates(shape, end["lon"], end["lat"], 0.42)
    if not start_hits or not end_hits:
        return None
    direct = haversine_km(start["lon"], start["lat"], end["lon"], end["lat"])
    total = path_length(shape)
    chosen = None
    for start_hit in start_hits:
        for end_hit in end_hits:
            span = abs(end_hit[1] - start_hit[1])
            if ring and total > 0:
                span = min(span, max(0.0, total - span))
            if span < 0.004:
                continue
            if direct > 0.15 and span > max(direct * 2.8, direct + 1.6):
                continue
            score = start_hit[0] + end_hit[0] + span * 0.02
            if chosen is None or score < chosen[0]:
                chosen = (score, start_hit, end_hit)
    if chosen is None:
        return None
    _score, start_hit, end_hit = chosen
    start_km, start_along, _sp, _si = start_hit
    end_km, end_along, _ep, _ei = end_hit
    total = path_length(shape)
    if ring and total > 0:
        forward = (end_along - start_along) % total
        backward = (start_along - end_along) % total
        if forward <= backward:
            if end_along >= start_along:
                coords = _slice_forward(shape, start_along, end_along)
            else:
                first = _slice_forward(shape, start_along, total)
                second = _slice_forward(shape, 0.0, end_along)
                coords = _clean([*first, *second])
        else:
            if start_along >= end_along:
                coords = list(reversed(_slice_forward(shape, end_along, start_along)))
            else:
                first = _slice_forward(shape, end_along, total)
                second = _slice_forward(shape, 0.0, start_along)
                coords = list(reversed(_clean([*first, *second])))
    else:
        if abs(end_along - start_along) < 0.004:
            return None
        if start_along <= end_along:
            coords = _slice_forward(shape, start_along, end_along)
        else:
            coords = list(reversed(_slice_forward(shape, end_along, start_along)))
    if len(coords) < 2:
        return None
    coords[0] = [round(start["lon"], 5), round(start["lat"], 5)]
    coords[-1] = [round(end["lon"], 5), round(end["lat"], 5)]
    coords = _clean(coords, 0.004)
    if len(coords) < 2:
        return None
    # Drop a short stub that leaves the station and immediately doubles back.
    if len(coords) >= 3:
        first = haversine_km(coords[0][0], coords[0][1], coords[1][0], coords[1][1])
        second = haversine_km(coords[1][0], coords[1][1], coords[2][0], coords[2][1])
        if first < 0.03 and second < 0.03:
            coords = _clean([coords[0], *coords[2:]], 0.004)
    if len(coords) >= 3:
        last = haversine_km(coords[-1][0], coords[-1][1], coords[-2][0], coords[-2][1])
        prev = haversine_km(coords[-2][0], coords[-2][1], coords[-3][0], coords[-3][1])
        if last < 0.03 and prev < 0.03:
            coords = _clean([*coords[:-2], coords[-1]], 0.004)
    coords = drop_hooks(coords)
    return coords if len(coords) >= 2 else None


def drop_hooks(coords: list[Coord], max_km: float = 0.18) -> list[Coord]:
    cleaned = list(coords)
    changed = True
    while changed and len(cleaned) >= 3:
        changed = False
        kept = [cleaned[0]]
        index = 1
        while index < len(cleaned) - 1:
            prev = kept[-1]
            cur = cleaned[index]
            nxt = cleaned[index + 1]
            first = haversine_km(prev[0], prev[1], cur[0], cur[1])
            second = haversine_km(cur[0], cur[1], nxt[0], nxt[1])
            turn = _heading_delta(_heading(prev, cur), _heading(cur, nxt))
            if turn > math.radians(140) and first <= max_km and second <= max_km:
                changed = True
                index += 1
                continue
            kept.append(cur)
            index += 1
        kept.append(cleaned[-1])
        cleaned = _clean(kept, 0.004)
    return cleaned


def slice_leg(
    fragments: list[list[Coord]],
    start: dict,
    end: dict,
    via: list[dict] | None = None,
    branches: list[list[Coord]] | None = None,
) -> list[Coord] | None:
    branches = branches if branches is not None else merge_branches(fragments)
    stops = [start, *(via or []), end]
    best: tuple[float, list[Coord]] | None = None
    for branch in branches:
        ring = (
            len(branch) >= 4
            and haversine_km(branch[0][0], branch[0][1], branch[-1][0], branch[-1][1]) <= 0.03
        )
        coords: list[Coord] = []
        ok = True
        snap = 0.0
        for left, right in zip(stops, stops[1:]):
            piece = slice_branch(branch, left, right, ring)
            if not piece:
                ok = False
                break
            start_km, _along, _point, _index = project(branch, left["lon"], left["lat"])
            end_km, _along, _point, _index = project(branch, right["lon"], right["lat"])
            snap += start_km + end_km
            if coords and piece:
                coords = drop_hooks(_clean([*coords, *piece], 0.004))
            else:
                coords = piece
        if not ok or len(coords) < 2:
            continue
        length = path_length(coords)
        direct = haversine_km(start["lon"], start["lat"], end["lon"], end["lat"])
        if direct > 0.15 and length > max(direct * 2.8, direct + 1.6):
            continue
        score = snap + length * 0.01
        if best is None or score < best[0]:
            best = (score, coords)
    return None if best is None else best[1]
