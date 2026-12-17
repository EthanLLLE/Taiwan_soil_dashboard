"""驗證儀表板資料包與既有 query_soil_in_area 及 soil.sqlite 一致。

先執行 aggregate.py 產出 ../web/public/data。
"""
import json
from decimal import Decimal
import math
import random
import sqlite3
import struct
import unittest
from contextlib import closing
from pathlib import Path

from soil_api import query_soil_in_area
from soil_model import FIELDS

DATA = Path(__file__).resolve().parent.parent / "web" / "public" / "data"
DB = Path(__file__).resolve().parent / "soil-output" / "soil.sqlite"


def load(name):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


class AggregateTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.meta = load("meta.json")
        cls.county = load("county_stats.json")
        cls.district = load("district_stats.json")

    def test_county_stats_match_api_for_fields_without_negatives(self):
        for county in ("臺南市", "南投縣", "臺東縣"):
            api = query_soil_in_area(county=county, indicators=["pH_H2O", "CEC"])["statistics"]
            for key in ("pH_H2O", "CEC"):
                ours = self.county[county][key]
                self.assertEqual(ours["negative"], 0)
                self.assertEqual(ours["valid"], api[key]["valid_count"])
                for a, b in (("p50", "median"), ("p25", "p25"), ("p75", "p75"), ("mean", "mean")):
                    if api[key][b] is None:
                        self.assertIsNone(ours[a])
                    else:
                        self.assertTrue(math.isclose(ours[a], api[key][b], rel_tol=1e-5), (county, key, a))

    def test_negatives_are_the_only_difference_from_api(self):
        api = query_soil_in_area(county="臺南市", indicators=["M3_P", "NH4_K"])["statistics"]
        for key in ("M3_P", "NH4_K"):
            ours = self.county["臺南市"][key]
            self.assertEqual(ours["valid"] + ours["negative"], api[key]["valid_count"])

    def test_counts_add_up(self):
        for key in FIELDS:
            national = self.meta["national"][key]
            total = national["valid"] + national["zero"] + national["missing"] + national["negative"]
            self.assertEqual(total, self.meta["grid_count"])
            self.assertEqual(sum(s[key]["grid_count"] for s in self.district.values())
                             + self.meta["unmatched_grids"], self.meta["grid_count"])

    def test_binary_grid_matches_sqlite(self):
        n = self.meta["grid_count"]
        grid = (DATA / "grid.bin").read_bytes()
        coords = struct.unpack(f"<{2 * n}f", grid[:8 * n])
        district_ids = struct.unpack(f"<{n}H", grid[8 * n:])
        values = {key: struct.unpack(f"<{n}f", (DATA / "fields" / f"{key}.bin").read_bytes())
                  for key in ("pH_H2O", "M3_P", "M3_B")}
        districts = self.meta["districts"]
        with closing(sqlite3.connect(DB.as_uri() + "?mode=ro", uri=True)) as db:
            for index in random.Random(250).sample(range(n), 200):
                lon, lat, district, payload = db.execute(
                    "SELECT lon, lat, district, payload FROM grid WHERE id = ?", (index + 1,)).fetchone()
                self.assertAlmostEqual(coords[2 * index], lon, places=4)
                self.assertAlmostEqual(coords[2 * index + 1], lat, places=4)
                if district:
                    self.assertEqual(districts[district_ids[index]]["district"], district)
                else:
                    self.assertEqual(district_ids[index], 0xFFFF)
                record = json.loads(payload)
                for key, column in values.items():
                    status, expected = record["data_status"][key], record["measurements"][key]
                    if status == "missing":
                        self.assertTrue(math.isnan(column[index]))
                    elif status == "zero_unverified":
                        self.assertEqual(column[index], 0)
                    else:
                        self.assertTrue(math.isclose(column[index], expected, rel_tol=1e-6))

    def test_grid_offsets_reproduce_every_grid_id(self):
        n = self.meta["grid_count"]
        x0, y0 = (Decimal(v) for v in self.meta["grid_origin_twd97"])
        cells = struct.unpack(f"<{2 * n}H", (DATA / "grid_xy.bin").read_bytes())
        with closing(sqlite3.connect(DB.as_uri() + "?mode=ro", uri=True)) as db:
            for index, (grid_id,) in enumerate(db.execute("SELECT grid_id FROM grid ORDER BY id")):
                west = x0 + 250 * cells[2 * index]
                south = y0 + 250 * cells[2 * index + 1]
                self.assertEqual(f"soil_3826_{west:.4f}_{south:.4f}", grid_id)


if __name__ == "__main__":
    unittest.main()
