"""把 soil.sqlite 轉成儀表板用的靜態資料包。

有效值定義：data_status 為 reported 且數值 > 0。
零值（zero_unverified）、缺值（missing）與負值（物理上不合理）一律排除於統計與地圖，
並分別計數供資料品質頁使用。
"""
import argparse
import io
import json
import math
import sqlite3
import struct
import sys
from collections import defaultdict
from contextlib import closing
from pathlib import Path
from zipfile import ZipFile

import shapefile
from shapely import make_valid, unary_union
from shapely.geometry import mapping, shape

from soil_model import FIELDS, LIMITATION, SOURCE

ROOT = Path(__file__).resolve().parent
PRIORITY = ["pH_H2O", "OM_OMU", "M3_P", "NH4_K"]
ALTERNATES = {"pH_H2O": ["pH_CACL2"], "NH4_K": ["M3_K"], "M3_P": [], "OM_OMU": []}
GROUPS = {"基本性質": ["pH_H2O", "pH_CACL2", "CEC", "OM_OMU", "OM_WATER"],
          "醋酸銨萃取": [k for k in FIELDS if k.startswith("NH4_")],
          "孟立克三號萃取": [k for k in FIELDS if k.startswith("M3_")]}
UNRELIABLE = {"OM_WATER": "欄義未確認", "NH4_ION": "欄義未確認",
              "M3_B": "約 4 成測值為負，數值可信度低"}
CLASS_EDGES = (0.2, 0.4, 0.6, 0.8)
MIN_VALID = 30          # 排名所需最少有效網格數
NO_DISTRICT = 0xFFFF


def quantile(sorted_values, q):
    """inclusive 線性插值，與 statistics.quantiles(method='inclusive') 一致。"""
    if not sorted_values:
        return None
    pos = (len(sorted_values) - 1) * q
    low = math.floor(pos)
    high = min(low + 1, len(sorted_values) - 1)
    return sorted_values[low] + (sorted_values[high] - sorted_values[low]) * (pos - low)


def classify(value, breaks):
    for index, edge in enumerate(breaks):
        if value < edge:
            return index
    return len(breaks)


def summarize(values, grid_count, counts, breaks=None):
    values = sorted(values)
    n = len(values)
    result = dict(grid_count=grid_count, valid=n, coverage=n / grid_count if grid_count else 0,
                  zero=counts["zero"], missing=counts["missing"], negative=counts["negative"],
                  mean=sum(values) / n if n else None,
                  min=values[0] if n else None, max=values[-1] if n else None,
                  **{f"p{int(q * 100):02d}": quantile(values, q)
                     for q in (0.02, 0.1, 0.25, 0.5, 0.75, 0.9, 0.98)},
                  rankable=n >= MIN_VALID)
    if breaks is not None:
        shares = [0] * (len(breaks) + 1)
        for value in values:
            shares[classify(value, breaks)] += 1
        result["class_share"] = [s / n for s in shares] if n else None
    return result


def round_floats(value, digits=6):
    if isinstance(value, float):
        return float(f"{value:.{digits}g}")
    if isinstance(value, dict):
        return {k: round_floats(v, digits) for k, v in value.items()}
    if isinstance(value, list):
        return [round_floats(v, digits) for v in value]
    return value


def write_json(path, data):
    path.write_text(json.dumps(round_floats(data), ensure_ascii=False, separators=(",", ":")),
                    encoding="utf-8")


def load_grids(db_path):
    with closing(sqlite3.connect(Path(db_path).resolve().as_uri() + "?mode=ro", uri=True)) as db:
        rows = db.execute("SELECT id, county, district, lon, lat, west, south, payload FROM grid ORDER BY id")
        for grid_id, county, district, lon, lat, west, south, payload in rows:
            record = json.loads(payload)
            yield dict(id=grid_id, county=county, district=district,
                       town_code=record["metadata"]["town_code"], lon=lon, lat=lat, west=west, south=south,
                       measurements=record["measurements"], status=record["data_status"])


def raw_value(g, key):
    """缺值 NaN、零值 0、其餘（含負值）原值；前端以 > 0 判定有效。"""
    status = g["status"][key]
    if status == "missing":
        return math.nan
    if status == "zero_unverified":
        return 0.0
    return g["measurements"][key]


def boundaries(towns_zip, layer, used_codes, tolerance):
    with ZipFile(towns_zip) as source:
        stem = next(Path(n).with_suffix("").as_posix() for n in source.namelist()
                    if Path(n).stem == layer and n.lower().endswith(".shp"))
        with shapefile.Reader(shp=io.BytesIO(source.read(stem + ".shp")),
                              dbf=io.BytesIO(source.read(stem + ".dbf"))) as reader:
            towns = []
            for row in reader.iterShapeRecords():
                values = row.record.as_dict()
                towns.append((values["COUNTYNAME"].strip(), values["TOWNNAME"].strip(),
                              values["TOWNCODE"].strip(), make_valid(shape(row.shape.__geo_interface__))))
    district_features, by_county = [], defaultdict(list)
    for county, town, code, geometry in towns:
        by_county[county].append(geometry)
        district_features.append(dict(type="Feature", properties=dict(county=county, district=town, code=code,
                                                                      has_data=code in used_codes),
                                      geometry=mapping(geometry.simplify(tolerance, preserve_topology=True))))
    county_features = [dict(type="Feature", properties=dict(county=county),
                            geometry=mapping(unary_union(parts).simplify(tolerance, preserve_topology=True)))
                       for county, parts in by_county.items()]

    def collection(features):
        return round_floats(dict(type="FeatureCollection", features=features), 7)

    return collection(county_features), collection(district_features)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", type=Path, default=ROOT / "soil-output" / "soil.sqlite")
    parser.add_argument("--townships", type=Path, required=True)
    parser.add_argument("--out", type=Path, default=ROOT.parent / "web" / "public" / "data")
    parser.add_argument("--simplify", type=float, default=0.0003, help="界線簡化容許值（度）")
    args = parser.parse_args()
    manifest = json.loads((args.db.parent / "manifest.json").read_text(encoding="utf-8"))
    out = args.out
    (out / "fields").mkdir(parents=True, exist_ok=True)

    grids = list(load_grids(args.db))
    n = len(grids)
    print(f"讀取 {n} 格", file=sys.stderr)

    # 行政區索引
    districts = sorted({(g["county"], g["district"], g["town_code"]) for g in grids if g["county"]},
                       key=lambda t: t[2])
    district_index = {t[2]: i for i, t in enumerate(districts)}
    counties = sorted({t[0] for t in districts}, key=lambda c: min(t[2] for t in districts if t[0] == c))

    # 全國分位與分級門檻
    national, breaks = {}, {}
    status_counts = {}
    for key in FIELDS:
        counts = dict(zero=0, missing=0, negative=0)
        values = []
        for g in grids:
            value, status = g["measurements"][key], g["status"][key]
            if status == "zero_unverified":
                counts["zero"] += 1
            elif status == "missing":
                counts["missing"] += 1
            elif value < 0:
                counts["negative"] += 1
            else:
                values.append(value)
        status_counts[key] = counts
        values.sort()
        breaks[key] = [quantile(values, q) for q in CLASS_EDGES]
        national[key] = summarize(values, n, counts, breaks[key])

    # 縣市、鄉鎮統計
    def area_stats(key_of):
        groups = defaultdict(list)
        for g in grids:
            area = key_of(g)
            if area is not None:
                groups[area].append(g)
        result = {}
        for area, members in groups.items():
            stats = {}
            for key in FIELDS:
                counts = dict(zero=0, missing=0, negative=0)
                values = []
                for g in members:
                    value, status = g["measurements"][key], g["status"][key]
                    if status == "zero_unverified":
                        counts["zero"] += 1
                    elif status == "missing":
                        counts["missing"] += 1
                    elif value < 0:
                        counts["negative"] += 1
                    else:
                        values.append(value)
                stats[key] = summarize(values, len(members), counts, breaks[key])
            result[area] = stats
        return result

    county_stats = area_stats(lambda g: g["county"])
    district_stats = area_stats(lambda g: g["town_code"])

    # 網格座標與行政區（每格 lon/lat float32 + 行政區 uint16）
    with (out / "grid.bin").open("wb") as stream:
        stream.write(struct.pack(f"<{2 * n}f", *(c for g in grids for c in (g["lon"], g["lat"]))))
        stream.write(struct.pack(f"<{n}H", *(district_index.get(g["town_code"], NO_DISTRICT) for g in grids)))
    # 網格 TWD97 西南角相對原點的格位（col, row），可還原 grid_id
    x0 = min(g["west"] for g in grids)
    y0 = min(g["south"] for g in grids)
    cells = [(round((g["west"] - x0) / 250), round((g["south"] - y0) / 250)) for g in grids]
    if max(max(c) for c in cells) > 0xFFFF:
        raise ValueError("網格範圍超出 uint16")
    with (out / "grid_xy.bin").open("wb") as stream:
        stream.write(struct.pack(f"<{2 * n}H", *(v for c in cells for v in c)))
    # 各指標原始數值：缺值 NaN、零值 0、負值保留
    for key in FIELDS:
        with (out / "fields" / f"{key}.bin").open("wb") as stream:
            stream.write(struct.pack(f"<{n}f", *(raw_value(g, key) for g in grids)))

    county_geo, district_geo = boundaries(args.townships, manifest["boundary_layer"],
                                          set(district_index), args.simplify)
    write_json(out / "counties.geojson", county_geo)
    write_json(out / "districts.geojson", district_geo)

    fields = [dict(code=key, label=label, method=method, unit=unit,
                   group=next(g for g, keys in GROUPS.items() if key in keys),
                   priority=key in PRIORITY, unreliable=UNRELIABLE.get(key))
              for key, (label, method, unit) in FIELDS.items()]
    write_json(out / "meta.json", dict(
        grid_count=n, cell_size_m=250, area_km2=n * 0.0625, grid_origin_twd97=[f"{x0:.4f}", f"{y0:.4f}"],  # 字串以保留完整精度
        county_count=len(counties), district_count=len(districts),
        unmatched_grids=sum(1 for g in grids if not g["county"]),
        fields=fields, priority=PRIORITY, alternates=ALTERNATES, groups=GROUPS,
        counties=counties,
        districts=[dict(county=c, district=d, code=code) for c, d, code in districts],
        class_edges=CLASS_EDGES, breaks=breaks, national=national, min_valid=MIN_VALID,
        validity="有效值：原始值為非零正數；零值、缺值與負值不列入統計",
        source=SOURCE, boundary_layer=manifest["boundary_layer"], limitation=LIMITATION))
    write_json(out / "county_stats.json", county_stats)
    write_json(out / "district_stats.json", district_stats)
    print(out.resolve())


if __name__ == "__main__":
    main()
