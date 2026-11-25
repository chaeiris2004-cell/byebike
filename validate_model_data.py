import json
import math
import re
import sys
from pathlib import Path


BASE_DIR = Path(__file__).resolve().parent
MODEL_DIR = BASE_DIR / "temp-data" / "model"
BOUNDARY_PATH = BASE_DIR / "seoul-gu.geojson"
LIVE_REQUIRED = {
    "id", "gu", "stock", "docks", "stock_missing", "status", "net",
    "stock_pred", "status_pred", "alert_3h", "p_short", "p_over",
    "stock_range80",
}
SCENARIO_REQUIRED = {
    "id", "gu", "stock", "docks", "net_base", "net", "diff",
    "stock_pred_base", "stock_pred", "status_pred_base", "status_pred",
    "alert_3h_base", "alert_3h", "p_short_base", "p_short",
}
THRESHOLD_SHORTAGE = 0.2
THRESHOLD_SURPLUS = 1.3


def read_json(path):
    with path.open(encoding="utf-8-sig") as json_file:
        return json.load(json_file)


def inventory_status(stock, docks):
    if not isinstance(stock, (int, float)) or not isinstance(docks, (int, float)):
        return None
    if not math.isfinite(stock) or not math.isfinite(docks) or docks <= 0:
        return None
    ratio = stock / docks
    if ratio <= THRESHOLD_SHORTAGE:
        return "부족"
    if ratio >= THRESHOLD_SURPLUS:
        return "과잉"
    return "기준 내"


def valid_probability(value):
    return isinstance(value, (int, float)) and math.isfinite(value) and 0 <= value <= 1


def check_array(station, key, expected_length, errors, context):
    value = station.get(key)
    if not isinstance(value, list) or len(value) != expected_length:
        errors.append(f"{context}: {key} must have length {expected_length}")
        return None
    return value


def validate_live(live_files, stations_meta):
    errors = []
    hourly_counts = []
    summary_checked = 0
    summary_mismatches = 0
    probability_violations = 0
    negative_predictions = 0
    current_status_mismatches = 0
    forecast_status_mismatches = 0
    live_by_date_hour = {}
    districts = set()

    for path in live_files:
        payload = read_json(path)
        stations = payload.get("stations")
        if not isinstance(stations, list):
            errors.append(f"{path.relative_to(MODEL_DIR)}: stations must be a list")
            continue
        hourly_counts.append(len(stations))
        date = payload.get("date")
        hour = path.stem
        live_by_date_hour[(date, hour)] = {
            str(station.get("id")): station for station in stations
        }

        recomputed_now = {"부족": 0, "기준 내": 0, "과잉": 0}
        for station_index, station in enumerate(stations):
            context = f"{path.relative_to(MODEL_DIR)} station[{station_index}]"
            if not isinstance(station, dict):
                errors.append(f"{context}: station must be an object")
                continue
            missing = LIVE_REQUIRED - station.keys()
            if missing:
                errors.append(f"{context}: missing required fields {sorted(missing)}")
            station_id = str(station.get("id", ""))
            if station_id not in stations_meta:
                errors.append(f"{context}: id missing from stations-meta.json")
            elif not stations_meta[station_id].get("name"):
                errors.append(f"{context}: live station name missing from stations-meta.json")
            if station.get("gu"):
                districts.add(station["gu"])

            for key in ("net", "stock_pred", "status_pred", "p_short", "p_over", "stock_range80"):
                values = check_array(station, key, 3, errors, context)
                if values is None:
                    continue
                if key in ("p_short", "p_over"):
                    probability_violations += sum(not valid_probability(value) for value in values)
                elif key == "stock_pred":
                    negative_predictions += sum(
                        not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0
                        for value in values
                    )

            actual_status = inventory_status(station.get("stock"), station.get("docks"))
            if actual_status is not None:
                recomputed_now[actual_status] += 1
                if station.get("status") != actual_status:
                    current_status_mismatches += 1
            stock_pred = station.get("stock_pred")
            status_pred = station.get("status_pred")
            if isinstance(stock_pred, list) and isinstance(status_pred, list):
                for stock, status in zip(stock_pred, status_pred):
                    expected = inventory_status(stock, station.get("docks"))
                    if expected is not None and status != expected:
                        forecast_status_mismatches += 1

        summary_now = payload.get("summary", {}).get("now", {})
        for status in ("부족", "과잉"):
            if status in summary_now:
                summary_checked += 1
                if summary_now[status] != recomputed_now[status]:
                    summary_mismatches += 1

    return {
        "errors": errors,
        "hourly_counts": hourly_counts,
        "live_by_date_hour": live_by_date_hour,
        "districts": districts,
        "summary_checked": summary_checked,
        "summary_mismatches": summary_mismatches,
        "probability_violations": probability_violations,
        "negative_predictions": negative_predictions,
        "current_status_mismatches": current_status_mismatches,
        "forecast_status_mismatches": forecast_status_mismatches,
    }


def validate_scenarios(
    scenario_files, index_items, live_by_date_hour, stations_meta, expected_date
):
    errors = []
    base_matches = 0
    base_total = 0
    index_matches = 0
    date_mismatches = 0
    probability_violations = 0
    negative_predictions = 0
    status_mismatches = 0
    items_by_file = {item.get("file"): item for item in index_items}

    for path in scenario_files:
        item = items_by_file.get(path.name)
        if item is None:
            errors.append(f"{path.name}: missing from scenario/index.json")
            continue
        payload = read_json(path)
        stations = payload.get("stations")
        if not isinstance(stations, list):
            errors.append(f"{path.name}: stations must be a list")
            continue
        date_mismatches += item.get("date") != expected_date
        live = live_by_date_hour.get((expected_date, f"{int(item.get('slot', -1)):02d}"), {})
        for station_index, station in enumerate(stations):
            context = f"{path.name} station[{station_index}]"
            if not isinstance(station, dict):
                errors.append(f"{context}: station must be an object")
                continue
            missing = SCENARIO_REQUIRED - station.keys()
            if missing:
                errors.append(f"{context}: missing required fields {sorted(missing)}")
            station_id = str(station.get("id", ""))
            if station_id not in stations_meta:
                errors.append(f"{context}: id missing from stations-meta.json")
            for key in (
                "net_base", "net", "diff", "stock_pred_base", "stock_pred",
                "status_pred_base", "status_pred", "p_short_base", "p_short",
            ):
                values = check_array(station, key, 3, errors, context)
                if values is None:
                    continue
                if key in ("p_short_base", "p_short"):
                    probability_violations += sum(not valid_probability(value) for value in values)
                elif key in ("stock_pred_base", "stock_pred"):
                    negative_predictions += sum(
                        not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0
                        for value in values
                    )

            for stock_key, status_key in (
                ("stock_pred_base", "status_pred_base"),
                ("stock_pred", "status_pred"),
            ):
                stocks = station.get(stock_key)
                statuses = station.get(status_key)
                if isinstance(stocks, list) and isinstance(statuses, list):
                    for stock, status in zip(stocks, statuses):
                        expected_status = inventory_status(stock, station.get("docks"))
                        if expected_status is not None and status != expected_status:
                            status_mismatches += 1

            base_total += 1
            live_station = live.get(station_id)
            if (live_station is not None
                    and station.get("stock") == live_station.get("stock")
                    and station.get("net_base") == live_station.get("net")):
                base_matches += 1

        summary = payload.get("summary", {})
        index_matches += int(
            item.get("n") == summary.get("n")
            and item.get("width_ratio") == summary.get("width_ratio")
        )

    return (
        errors,
        base_matches,
        base_total,
        index_matches,
        date_mismatches,
        probability_violations,
        negative_predictions,
        status_mismatches,
    )


def validate_districts(live_districts):
    boundary = read_json(BOUNDARY_PATH)
    boundary_names = {
        feature.get("properties", {}).get("name")
        for feature in boundary.get("features", [])
        if feature.get("properties", {}).get("name")
    }
    return len(live_districts), len(live_districts - boundary_names), sorted(live_districts - boundary_names)


def main():
    meta = read_json(MODEL_DIR / "meta.json")
    stations_meta = read_json(MODEL_DIR / "stations-meta.json")
    live_files = sorted((MODEL_DIR / "live").glob("????-??-??/[0-2][0-9].json"))
    live_files = [path for path in live_files if re.fullmatch(r"(?:[01]\d|2[0-3])\.json", path.name)]
    scenario_index = read_json(MODEL_DIR / "scenario" / "index.json")
    index_items = scenario_index.get("items", [])
    scenario_files = sorted(
        path for path in (MODEL_DIR / "scenario").glob("*.json")
        if path.name != "index.json"
    )

    name_missing = sum(not entry.get("name") for entry in stations_meta.values())
    coordinate_missing = sum(
        entry.get("lat") is None or entry.get("lon") is None
        for entry in stations_meta.values()
    )
    live = validate_live(live_files, stations_meta)
    (
        scenario_errors,
        base_matches,
        base_total,
        index_matches,
        scenario_date_mismatches,
        scenario_probability_violations,
        scenario_negative_predictions,
        scenario_status_mismatches,
    ) = validate_scenarios(
        scenario_files,
        index_items,
        live["live_by_date_hour"],
        stations_meta,
        meta.get("date"),
    )
    district_count, district_mismatches, district_names = validate_districts(live["districts"])
    errors = live["errors"] + scenario_errors
    expected_live_count = len(meta.get("dates", [])) * len(meta.get("hours", []))
    if len(live_files) != expected_live_count:
        errors.append(f"expected {expected_live_count} live files, found {len(live_files)}")
    if len(scenario_files) != 33 or len(index_items) != 33:
        errors.append(
            f"expected 33 scenario files/items, found {len(scenario_files)}/{len(index_items)}"
        )

    print(f"Live 파일: {len(live_files)}/{len(meta.get('dates', [])) * len(meta.get('hours', []))}")
    print(f"Scenario 파일: {len(scenario_files)}/{len(index_items)}")
    print(f"스키마/ID 오류: {len(errors)}")
    if errors:
        for error in errors[:20]:
            print(f"  - {error}")
    print(f"stations-meta 대여소: {len(stations_meta)}")
    print(f"이름 누락: {name_missing}")
    print(f"좌표 결측: {coordinate_missing}")
    print(
        "시간별 대여소 수 min/max: "
        f"{min(live['hourly_counts'], default=0)}/{max(live['hourly_counts'], default=0)}"
    )
    print(
        "summary.now 부족/과잉 재계산 불일치: "
        f"{live['summary_mismatches']}/{live['summary_checked']}"
    )
    print(f"p_short/p_over 범위 위반: {live['probability_violations']}")
    print(f"stock_pred 음수/비수치: {live['negative_predictions']}")
    print(f"status 불일치(현재): {live['current_status_mismatches']}")
    print(f"status_pred 불일치(+1~+3): {live['forecast_status_mismatches']}")
    print(f"INFO 시나리오 live 기준 일치: {base_matches}/{base_total}")
    print(f"INFO 시나리오 날짜와 모델 시연일 불일치: {scenario_date_mismatches}/{len(index_items)}")
    print(f"index n·width_ratio 일치: {index_matches}/{len(index_items)}")
    print(f"시나리오 p_short 범위 위반: {scenario_probability_violations}")
    print(f"시나리오 stock_pred 음수/비수치: {scenario_negative_predictions}")
    print(f"시나리오 status_pred 불일치: {scenario_status_mismatches}")
    print(
        f"자치구 GeoJSON 일치: {district_count - district_mismatches}/{district_count}"
        + (f" (불일치: {', '.join(district_names)})" if district_names else "")
    )

    if (errors or coordinate_missing or live["summary_mismatches"]
            or live["probability_violations"] or live["negative_predictions"]
            or live["current_status_mismatches"] or live["forecast_status_mismatches"]
            or scenario_probability_violations or scenario_negative_predictions
            or scenario_status_mismatches
            or index_matches != len(index_items)
            or district_mismatches):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
