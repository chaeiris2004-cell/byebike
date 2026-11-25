#!/usr/bin/env python3
"""시나리오 결과 JSON 검증 스크립트 (표준 라이브러리만 사용)

사용법
  python validate_scenario.py                       # temp-data/scenario-data.json 또는 scenario-data.json 검사
  python validate_scenario.py 받은파일.json
  python validate_scenario.py 받은파일.json --stations 대여소목록.csv
      (--stations: 대여소번호 또는 '5096. 이름' 형식의 대여소명 열이 있는 CSV. 화면 대여소와의 매칭 수를 확인)

종료 코드: 0 = 오류 없음(경고만 있을 수 있음), 1 = 오류 있음
"""
import argparse
import csv
import json
import math
import re
import statistics
import sys
from collections import Counter, defaultdict
from pathlib import Path

ERR, WARN, INFO = [], [], []


def err(msg):
    ERR.append(msg)


def warn(msg):
    WARN.append(msg)


def info(msg):
    INFO.append(msg)


def is_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def station_number(key):
    m = re.match(r"^\s*(\d+)\s*(?:\.|$)", str(key))
    return m.group(1) if m else None


def find_default_path():
    for cand in ("temp-data/scenario-data.json", "scenario-data.json"):
        if Path(cand).exists():
            return cand
    return "scenario-data.json"


def load_station_numbers(path):
    """CSV에서 대여소번호 집합과 (번호 -> 자치구) 사전을 읽는다."""
    numbers, gu_by_no = set(), {}
    with open(path, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    if not rows:
        return numbers, gu_by_no
    cols = list(rows[0].keys())
    no_col = next((c for c in cols if "번호" in c), None)
    name_col = next((c for c in cols if "대여소명" in c or c.lower() in ("stationname", "name")), None)
    gu_col = next((c for c in cols if "자치구" in c or c.lower() in ("gu", "district")), None)
    for r in rows:
        n = None
        if no_col and str(r.get(no_col, "")).strip().isdigit():
            n = str(int(str(r[no_col]).strip()))
        elif name_col:
            n = station_number(r.get(name_col, ""))
            n = str(int(n)) if n else None
        if n:
            numbers.add(n)
            if gu_col:
                gu_by_no[n] = r.get(gu_col, "")
    return numbers, gu_by_no


def main():
    ap = argparse.ArgumentParser(description="시나리오 결과 JSON 검증")
    ap.add_argument("path", nargs="?", default=find_default_path())
    ap.add_argument("--stations", help="화면(또는 모델) 대여소 목록 CSV")
    ap.add_argument("--max-flow", type=float, default=100, help="순증감 절댓값 경고 기준(대), 기본 100")
    ap.add_argument("--max-stock", type=float, default=300, help="stock0 경고 기준(대), 기본 300")
    args = ap.parse_args()

    p = Path(args.path)
    if not p.exists():
        print(f"[ERROR] 파일이 없습니다: {p}")
        return 1
    try:
        data = json.loads(p.read_text(encoding="utf-8-sig"))
    except Exception as e:  # noqa: BLE001
        print(f"[ERROR] JSON을 읽지 못했습니다: {e}")
        return 1
    info(f"파일: {p} ({p.stat().st_size / 1024 / 1024:.2f} MB)")

    # 1) 최상위 구조
    for k in ("meta", "scenarios", "slots", "frames"):
        if k not in data:
            err(f"최상위 키 '{k}'가 없습니다.")
    if "summary" not in data:
        warn("최상위 키 'summary'가 없습니다(분포 폭 비율 표시가 비게 됩니다).")
    if ERR:
        return report()

    # 2) meta
    meta = data["meta"]
    if meta.get("isMock") is True:
        warn("meta.isMock = true 입니다. 실제 모델 결과라면 false여야 합니다.")
    info(f"기준일 표기: {meta.get('baseDateLabel', '(없음)')}")

    # 3) 시나리오·옵션·시간대 → 기대 프레임 키
    expected = []
    seen_ids = set()
    for s in data["scenarios"]:
        sid = s.get("id")
        if not sid:
            err("scenarios 항목에 id가 없습니다.")
            continue
        if sid in seen_ids:
            err(f"시나리오 id 중복: {sid}")
        seen_ids.add(sid)
        opts = s.get("options") or []
        if not opts:
            err(f"시나리오 '{sid}'에 options가 없습니다.")
        for o in opts:
            for sl in data["slots"]:
                expected.append(f"{sid}|{o.get('id')}|{sl.get('id')}")
    frames = data["frames"]
    missing = [k for k in expected if k not in frames]
    extra = [k for k in frames if k not in set(expected)]
    info(f"프레임: 기대 {len(expected)}개 / 실제 {len(frames)}개")
    if missing:
        err(f"누락된 프레임 {len(missing)}개: {', '.join(missing[:8])}{' ...' if len(missing) > 8 else ''}")
    if extra:
        warn(f"scenarios/slots에 정의되지 않은 프레임 {len(extra)}개: {', '.join(extra[:5])}")

    # 4) summary
    summary = data.get("summary", {})
    for k in expected:
        if summary and k not in summary:
            warn(f"summary에 '{k}'가 없습니다.")
    for k, v in summary.items():
        sr = v.get("spreadRatio") if isinstance(v, dict) else None
        if not is_num(sr) or sr <= 0:
            err(f"summary[{k}].spreadRatio가 숫자(0 초과)가 아닙니다: {sr!r}")

    # 5) 프레임 내용
    station_sets = {}
    bad_records = Counter()
    base_by_slot = defaultdict(dict)  # slot -> station -> base
    base_conflicts = Counter()
    no_effect_frames = []
    for key, frame in frames.items():
        if not isinstance(frame, dict) or not frame:
            err(f"프레임 '{key}'가 비어 있거나 객체가 아닙니다.")
            continue
        slot = key.split("|")[-1]
        stations = set()
        diffs, base_sd, scn_sd = 0, [], []
        for sid, rec in frame.items():
            if station_number(sid) is None:
                bad_records["대여소 키가 숫자 형식이 아님"] += 1
                continue
            stations.add(str(int(station_number(sid))))
            if not isinstance(rec, dict):
                bad_records["레코드가 객체가 아님"] += 1
                continue
            s0, base, scn = rec.get("stock0"), rec.get("base"), rec.get("scn")
            if not is_num(s0):
                bad_records["stock0 없음/비정상"] += 1
            elif s0 < 0:
                bad_records["stock0 음수"] += 1
            elif s0 > args.max_stock:
                bad_records[f"stock0 > {args.max_stock:g}대(경고)"] += 1
            for name, arr in (("base", base), ("scn", scn)):
                if not (isinstance(arr, list) and len(arr) == 3 and all(is_num(x) for x in arr)):
                    bad_records[f"{name}이 숫자 3개 배열이 아님"] += 1
                elif any(abs(x) > args.max_flow for x in arr):
                    bad_records[f"{name} 절댓값 > {args.max_flow:g}대(경고)"] += 1
            if isinstance(base, list) and isinstance(scn, list) and len(base) == 3 and len(scn) == 3 \
                    and all(is_num(x) for x in base + scn):
                if any(abs(a - b) > 1e-9 for a, b in zip(base, scn)):
                    diffs += 1
                base_sd.append(base[0])
                scn_sd.append(scn[0])
                prev = base_by_slot[slot].get(sid)
                if prev is None:
                    base_by_slot[slot][sid] = base
                elif any(abs(a - b) > 1e-6 for a, b in zip(prev, base)):
                    base_conflicts[slot] += 1
        station_sets[key] = stations
        if diffs == 0:
            no_effect_frames.append(key)
        # summary.spreadRatio와 실제 계산값 비교
        sr = summary.get(key, {}).get("spreadRatio") if isinstance(summary.get(key), dict) else None
        if is_num(sr) and len(base_sd) > 2:
            b_sd, s_sd = statistics.pstdev(base_sd), statistics.pstdev(scn_sd)
            if b_sd > 0:
                calc = s_sd / b_sd
                if abs(calc - sr) > 0.1:
                    warn(f"{key}: summary.spreadRatio {sr:.3f} vs 값에서 계산한 t+1 폭 비율 {calc:.3f} (정의가 다를 수 있음)")

    for msg, n in bad_records.items():
        (warn if "경고" in msg else err)(f"{msg}: {n}건")
    if no_effect_frames:
        warn(f"시나리오 값이 평소값과 완전히 같은 프레임 {len(no_effect_frames)}개: {', '.join(no_effect_frames[:5])}")
    if base_conflicts:
        warn("같은 시간대인데 시나리오마다 '평소(base)' 값이 다른 경우가 있습니다: "
             + ", ".join(f"{s}({n}건)" for s, n in base_conflicts.items()))

    # 6) 프레임 간 대여소 집합 일치
    sizes = Counter(len(s) for s in station_sets.values())
    all_stations = set().union(*station_sets.values()) if station_sets else set()
    info(f"대여소 수(합집합): {len(all_stations):,}곳 / 프레임별 대여소 수 분포: {dict(sizes)}")
    if len(sizes) > 1:
        warn("프레임마다 대여소 수가 다릅니다. 프레임 간 대여소 집합이 같아야 비교가 일관됩니다.")

    # 7) 화면(또는 모델) 대여소 목록과 매칭
    if args.stations:
        try:
            nums, gu_by_no = load_station_numbers(args.stations)
        except Exception as e:  # noqa: BLE001
            nums, gu_by_no = set(), {}
            err(f"--stations 파일을 읽지 못했습니다: {e}")
        if nums:
            matched = all_stations & nums
            info(f"대여소 매칭: JSON {len(all_stations):,}곳 중 목록과 일치 {len(matched):,}곳 "
                 f"({len(matched) / max(len(all_stations), 1) * 100:.1f}%), 목록 {len(nums):,}곳 중 JSON에 있는 곳 "
                 f"{len(matched) / max(len(nums), 1) * 100:.1f}%")
            only_json = sorted(all_stations - nums, key=int)
            only_list = sorted(nums - all_stations, key=int)
            if only_json:
                warn(f"JSON에만 있는 대여소 {len(only_json)}곳(예: {', '.join(only_json[:8])})")
            if only_list:
                miss_gu = Counter(gu_by_no.get(n, "?") for n in only_list)
                warn(f"목록에만 있는 대여소 {len(only_list)}곳(예: {', '.join(only_list[:8])}) "
                     f"구별: {dict(miss_gu.most_common(6))}")
            if len(matched) / max(len(all_stations), 1) < 0.9:
                err("매칭률이 90% 미만입니다. 대여소번호 체계(번호 형식)를 확인하세요.")

    return report()


def report():
    print("=" * 60)
    for m in INFO:
        print(f"[INFO ] {m}")
    for m in WARN:
        print(f"[WARN ] {m}")
    for m in ERR:
        print(f"[ERROR] {m}")
    print("=" * 60)
    if ERR:
        print(f"결과: 오류 {len(ERR)}건, 경고 {len(WARN)}건 → 수정 요청이 필요합니다.")
        return 1
    print(f"결과: 오류 없음, 경고 {len(WARN)}건" + (" → 경고 내용을 확인하세요." if WARN else " → 교체해도 좋습니다."))
    return 0


if __name__ == "__main__":
    sys.exit(main())
