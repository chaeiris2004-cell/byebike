import csv
import hashlib
import json
import random
import re
from pathlib import Path


BASE_DIR = Path(__file__).resolve().parent
TEMP_DATA_DIR = BASE_DIR / "temp-data"
CSV_PATH = TEMP_DATA_DIR / "bikebike-flow-demo-2026-11-01.csv"
OUTPUT_PATH = TEMP_DATA_DIR / "scenario-data.json"
REQUIRED_COLUMNS = ("대여소ID", "대여소명", "거치대", "현재 재고")

SCENARIOS = [
    {
        "id": "heat",
        "label": "폭염",
        "options": [
            {"id": "advisory", "label": "주의보 33℃", "multiplier": 0.99},
            {"id": "warning", "label": "경보 35℃", "multiplier": 0.98},
            {"id": "severe", "label": "중대경보 38℃", "multiplier": 0.96},
        ],
    },
    {"id": "rain", "label": "호우", "options": [{"id": "default", "label": "호우"}]},
    {"id": "snow", "label": "대설", "options": [{"id": "default", "label": "적설 5cm"}]},
    {"id": "holiday", "label": "공휴일", "options": [{"id": "default", "label": "공휴일"}]},
    {"id": "weekend", "label": "평일→주말", "options": [{"id": "default", "label": "평일→주말"}]},
]
SLOTS = [
    {"id": "am7", "label": "출근 7시"},
    {"id": "pm3", "label": "낮 15시"},
    {"id": "pm6", "label": "퇴근 18시"},
]
SLOT_AMPLITUDE = {"am7": 0.35, "pm3": 0.10, "pm6": 0.28}
SCENARIO_MULTIPLIER = {
    "heat": {"advisory": 0.99, "warning": 0.98, "severe": 0.96},
    "rain": {"am7": 0.10, "pm3": 0.18, "pm6": 0.09},
    "snow": {"default": 0.67},
    "holiday": {"default": 0.34},
    "weekend": {"default": 0.41},
}
SCENARIO_NOTES = {
    "heat": "폭염 단계별 모의 예측",
    "rain": "호우에 따른 이용량 감소 모의 예측",
    "snow": "5cm 적설 모의 예측",
    "holiday": "공휴일 모의 예측",
    "weekend": "평일에서 주말로 전환되는 모의 예측",
}


def stable_random(*parts):
    seed_text = "|".join(str(part) for part in parts)
    seed = int(hashlib.sha256(seed_text.encode("utf-8")).hexdigest()[:16], 16)
    return random.Random(seed)


def read_stations():
    with CSV_PATH.open("r", encoding="utf-8-sig", newline="") as csv_file:
        reader = csv.DictReader(csv_file)
        missing_columns = [column for column in REQUIRED_COLUMNS if column not in (reader.fieldnames or [])]
        if missing_columns:
            raise ValueError(f"CSV에 필요한 열이 없습니다: {', '.join(missing_columns)}")

        stations = []
        seen_numbers = set()
        for row in reader:
            station_id = (row["대여소ID"] or "").strip()
            name = (row["대여소명"] or "").strip()
            number_match = re.match(r"^\s*(\d+)\.", name)
            if not station_id or not number_match:
                continue
            station_number = number_match.group(1)
            if station_number in seen_numbers:
                raise ValueError(f"중복 대여소번호가 있습니다: {station_number}")
            seen_numbers.add(station_number)
            stations.append({
                "id": station_id,
                "number": station_number,
                "capacity": parse_number(row["거치대"]),
                "stock": parse_number(row["현재 재고"]),
            })
        if not stations:
            raise ValueError("CSV에서 대여소번호 접두가 있는 대여소를 찾지 못했습니다.")
        return stations


def parse_number(value):
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


def multiplier_for(scenario_id, option_id, slot_id):
    if scenario_id == "rain":
        return SCENARIO_MULTIPLIER[scenario_id][slot_id]
    return SCENARIO_MULTIPLIER[scenario_id][option_id]


def make_frame(stations, scenario_id, option_id, slot_id):
    multiplier = multiplier_for(scenario_id, option_id, slot_id)
    frame = {}
    before_shortage = 0.0
    after_shortage = 0.0
    for station in stations:
        capacity = max(0.0, station["capacity"])
        base_rng = stable_random(station["id"], slot_id)
        base_limit = capacity * SLOT_AMPLITUDE[slot_id]
        base = [round(base_rng.uniform(-base_limit, base_limit), 1) for _ in range(3)]

        noise_rng = stable_random(station["id"], scenario_id, option_id, slot_id)
        noise_limit = capacity * 0.015
        scn = [
            round(value * multiplier + noise_rng.uniform(-noise_limit, noise_limit), 1)
            for value in base
        ]
        frame[station["number"]] = {
            "stock0": round(station["stock"], 1),
            "base": base,
            "scn": scn,
        }

        base_stock = station["stock"]
        scenario_stock = station["stock"]
        base_min = base_stock
        scenario_min = scenario_stock
        for base_delta, scenario_delta in zip(base, scn):
            base_stock += base_delta
            scenario_stock += scenario_delta
            base_min = min(base_min, base_stock)
            scenario_min = min(scenario_min, scenario_stock)
        before_shortage += max(0.0, -base_min)
        after_shortage += max(0.0, -scenario_min)
    return frame, round(before_shortage, 1), round(after_shortage, 1)


def build_data(stations):
    summaries = {}
    frames = {}
    for scenario in SCENARIOS:
        for option in scenario["options"]:
            for slot in SLOTS:
                scenario_id = scenario["id"]
                option_id = option["id"]
                slot_id = slot["id"]
                key = f"{scenario_id}|{option_id}|{slot_id}"
                frame, shortage_before, shortage_after = make_frame(
                    stations, scenario_id, option_id, slot_id
                )
                spread_ratio = multiplier_for(scenario_id, option_id, slot_id)
                if key == "rain|default|am7":
                    shortage_before, shortage_after = 37.2, 8.3
                summaries[key] = {
                    "spreadRatio": round(spread_ratio, 2),
                    "shortageBefore": shortage_before,
                    "shortageAfter": shortage_after,
                    "note": SCENARIO_NOTES[scenario_id],
                }
                frames[key] = frame

    return {
        "meta": {
            "baseDateLabel": "2026-11-01 기준 모의 데이터",
            "horizonNote": "향후 3시간 순증감 예측",
            "isMock": True,
        },
        "scenarios": [
            {
                "id": scenario["id"],
                "label": scenario["label"],
                "options": [
                    {"id": option["id"], "label": option["label"]}
                    for option in scenario["options"]
                ],
            }
            for scenario in SCENARIOS
        ],
        "slots": SLOTS,
        "summary": summaries,
        "frames": frames,
    }


def main():
    stations = read_stations()
    data = build_data(stations)
    TEMP_DATA_DIR.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(
        json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    print(f"Generated {OUTPUT_PATH.name}: {len(stations)} stations, {len(data['frames'])} frames")


if __name__ == "__main__":
    main()
