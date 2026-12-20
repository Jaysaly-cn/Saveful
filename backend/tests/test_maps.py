import unittest
from unittest.mock import patch

from fastapi import HTTPException
from pydantic import ValidationError

from app import maps


class MapTests(unittest.TestCase):
    def test_bounded_city_areas_and_coordinates(self):
        for lat, lon in [(30, 120), (48, 2), (-33.87, 151.2), (-23.55, -46.64), (80, -178)]:
            point = maps.Point(lat=lat, lon=lon)
            z, x, y, right, bottom = maps.bounds([point, maps.Point(lat=lat + .035, lon=lon - .01)])
            a, b = maps.project(point, z)
            self.assertTrue(x <= a < right and y <= b < bottom)
            self.assertLessEqual((right-x)*(bottom-y), 6)
        with self.assertRaises(HTTPException):
            maps.bounds([maps.Point(lat=30, lon=120), maps.Point(lat=40, lon=-74)])
        for bad in (90, float('nan'), float('inf')):
            with self.assertRaises(ValidationError):
                maps.Point(lat=bad, lon=40)
        with self.assertRaises(ValidationError):
            maps.Area(points=[dict(lat=1, lon=2)] * 13)

    def test_only_explicit_search_text(self):
        response = {"features": [{"properties": {"name": "Museum", "city": "York"},
                                  "geometry": {"coordinates": [-1.1, 53.9]}}]}
        with patch.object(maps, "_public", return_value=response) as public:
            result = maps.search("Museum York", -20)
            self.assertEqual(result, [dict(name="Museum", address="York", lon=-1.1, lat=53.9)])
            maps.search("Museum York", -20)
            public.assert_called_once_with(maps.PHOTON, "/api/", q="Museum York", limit=6)

    def test_distant_snap_does_not_imply_a_walk(self):
        coords = ((1, 1), (1.01, 1.01))
        with patch.object(maps, "_public", return_value={"code": "Ok", "waypoints": [{}, {"distance": 380}]}):
            self.assertIsNone(maps.walking(coords, -1))

    def test_directions_failure_keeps_real_streets(self):
        with patch.object(maps, "tile_base", return_value="tile"), patch.object(maps, "tile",
                return_value={"paths": {"street": "M0,0 3,5"}, "labels": []}), patch.object(maps, "walking",
                side_effect=maps.requests.Timeout):
            pack = maps.area(maps.Area(points=[dict(lat=30, lon=120), dict(lat=30.01, lon=120)]))
            self.assertIsNone(pack['walk'])
            self.assertTrue(pack['tiles'][0]['paths']['street'])

    def test_tile_host_is_fixed(self):
        with patch.object(maps.requests, "get") as response:
            response.return_value.json.return_value = {"tiles": ["https://example.org/{z}/{x}/{y}.pbf"]}
            with self.assertRaises(ValueError):
                maps.tile_base(-1)
