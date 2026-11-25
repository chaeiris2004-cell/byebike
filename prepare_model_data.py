import argparse
import csv
import json
import shutil
from pathlib import Path


BASE_DIR = Path(__file__).resolve().parent
DEFAULT_SOURCE = BASE_DIR.parent / "타팀원" / "모델" / "연동용"
OUTPUT_DIR = BASE_DIR / "temp-data" / "model"


def load_station_names(source_root):
    csv_path = source_root / "대여소 파일" / "대여소_번호.csv"
    with csv_path.open(encoding="cp949", newline="") as csv_file:
        rows = csv.DictReader(csv_file)
        if not rows.fieldnames or len(rows.fieldnames) < 2:
            raise ValueError(f"Station CSV has unexpected headers: {csv_path}")
        id_field, name_field = rows.fieldnames[:2]
        return {
            str(row[id_field]).strip(): str(row[name_field]).strip()
            for row in rows
            if row.get(id_field) and row.get(name_field)
        }


def build_stations_meta(source_root, names):
    stations_path = source_root / "json 파일" / "대여소 파일" / "stations.json"
    stations = json.loads(stations_path.read_text(encoding="utf-8-sig"))
    if isinstance(stations, dict):
        stations = stations.get("stations", [])
    if not isinstance(stations, list):
        raise ValueError("stations.json must contain a station list")

    metadata = {}
    missing_names = 0
    missing_coordinates = 0
    for station in stations:
        station_id = str(station["id"])
        name = names.get(station_id)
        lat = station.get("lat")
        lon = station.get("lon")
        if name is None:
            missing_names += 1
        if lat is None or lon is None:
            missing_coordinates += 1
        metadata[station_id] = {
            "name": name,
            "gu": station.get("gu"),
            "lat": lat,
            "lon": lon,
            "docks": station.get("docks"),
        }
    return metadata, missing_names, missing_coordinates


def copy_if_changed(source, destination):
    if destination.is_file():
        source_stat = source.stat()
        destination_stat = destination.stat()
        if (source_stat.st_size == destination_stat.st_size
                and source_stat.st_mtime_ns == destination_stat.st_mtime_ns):
            return False
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, destination)
    return True


def prepare_model_data(source_root):
    source_json = source_root / "json 파일"
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    files = [source_json / "meta.json"]
    files.extend(sorted((source_json / "live").rglob("*")))
    files.extend(sorted((source_json / "scenario").rglob("*")))
    files = [path for path in files if path.is_file()]
    copied_count = 0
    for source in files:
        relative = source.relative_to(source_json)
        copied_count += copy_if_changed(source, OUTPUT_DIR / relative)

    names = load_station_names(source_root)
    stations_meta, missing_names, missing_coordinates = build_stations_meta(source_root, names)
    stations_meta_path = OUTPUT_DIR / "stations-meta.json"
    stations_meta_path.write_text(
        json.dumps(stations_meta, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )

    output_files = [path for path in OUTPUT_DIR.rglob("*") if path.is_file()]
    total_bytes = sum(path.stat().st_size for path in output_files)
    print(f"복사 파일 수(이번 실행): {copied_count}")
    print(f"모델 데이터 파일 수(전체): {len(output_files)}")
    print(f"총 용량(전체): {total_bytes:,} bytes")
    print(f"이름 누락 수: {missing_names}")
    print(f"좌표 결측 수: {missing_coordinates}")
    return copied_count


def main():
    parser = argparse.ArgumentParser(description="Prepare local v15 model dashboard data.")
    parser.add_argument(
        "source",
        nargs="?",
        type=Path,
        default=DEFAULT_SOURCE,
        help="Original model delivery directory",
    )
    args = parser.parse_args()
    prepare_model_data(args.source.resolve())


if __name__ == "__main__":
    main()
