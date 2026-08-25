"""Build a compact, browser-friendly NYC subway graph from official MTA data.

Inputs are intentionally kept out of Git:
  data-source/gtfs_subway.zip
  data-source/mta-subway-stations.csv

The output is deterministic for a given feed and is committed so the app works
without an API key or a runtime MTA download.
"""

from __future__ import annotations

import argparse
import csv
import json
import statistics
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from zipfile import ZipFile


BOROUGHS = {
    "M": "Manhattan",
    "Bk": "Brooklyn",
    "Q": "Queens",
    "Bx": "The Bronx",
    "SI": "Staten Island",
}
GTFS_URL = "https://rrgtfsfeeds.s3.amazonaws.com/gtfs_subway.zip"
STATIONS_URL = "https://data.ny.gov/resource/39hk-dx4f.csv?$limit=5000"


def download(url: str, destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_suffix(destination.suffix + ".download")
    request = urllib.request.Request(url, headers={"User-Agent": "Pintu-NYC-transit-builder/1.0"})
    with urllib.request.urlopen(request, timeout=90) as response, temporary.open("wb") as output:
        while chunk := response.read(1024 * 1024):
            output.write(chunk)
    temporary.replace(destination)
    print(f"Downloaded {url} -> {destination}")


def seconds(value: str) -> int | None:
    try:
        hour, minute, second = (int(part) for part in value.split(":"))
        return hour * 3600 + minute * 60 + second
    except (AttributeError, TypeError, ValueError):
        return None


def weighted_median(counter: Counter[int]) -> int:
    total = sum(counter.values())
    cursor = 0
    for value in sorted(counter):
        cursor += counter[value]
        if cursor * 2 >= total:
            return value
    raise ValueError("Cannot take the median of an empty counter")


def csv_rows(archive: ZipFile, name: str):
    with archive.open(name) as raw:
        lines = (line.decode("utf-8-sig") for line in raw)
        yield from csv.DictReader(lines)


def read_station_metadata(path: Path):
    parent_to_complex: dict[str, str] = {}
    metadata: dict[str, list[dict[str, str]]] = defaultdict(list)
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        for row in csv.DictReader(handle):
            parent = row["gtfs_stop_id"].strip()
            complex_id = row["complex_id"].strip() or parent
            parent_to_complex[parent] = complex_id
            metadata[complex_id].append(row)
    return parent_to_complex, metadata


def build(gtfs_path: Path, metadata_path: Path) -> dict:
    parent_to_complex, station_metadata = read_station_metadata(metadata_path)

    with ZipFile(gtfs_path) as archive:
        feed_info = next(csv_rows(archive, "feed_info.txt"), {})
        route_info = {}
        for row in csv_rows(archive, "routes.txt"):
            route = row["route_id"]
            route_info[route] = {
                "name": row.get("route_short_name") or route,
                "longName": row.get("route_long_name") or "",
                "color": "#" + (row.get("route_color") or "626262"),
                "textColor": "#" + (row.get("route_text_color") or "FFFFFF"),
            }

        parents = {}
        child_to_parent = {}
        for row in csv_rows(archive, "stops.txt"):
            stop_id = row["stop_id"]
            parent = row.get("parent_station", "").strip()
            if parent:
                child_to_parent[stop_id] = parent
            else:
                parents[stop_id] = row

        # Ensure every GTFS parent is represented even if the metadata export is
        # briefly behind the static feed.
        for parent in parents:
            parent_to_complex.setdefault(parent, parent)

        trip_routes = {
            row["trip_id"]: row["route_id"]
            for row in csv_rows(archive, "trips.txt")
        }

        edge_samples: dict[tuple[str, str, str], Counter[int]] = defaultdict(Counter)
        station_routes: dict[str, set[str]] = defaultdict(set)
        active_trip = None
        active_route = None
        previous = None

        for row in csv_rows(archive, "stop_times.txt"):
            trip_id = row["trip_id"]
            if trip_id != active_trip:
                active_trip = trip_id
                active_route = trip_routes.get(trip_id)
                previous = None

            stop_id = row["stop_id"]
            parent = child_to_parent.get(stop_id, stop_id)
            complex_id = parent_to_complex.get(parent)
            arrival = seconds(row.get("arrival_time", ""))
            departure = seconds(row.get("departure_time", ""))
            if complex_id and active_route:
                station_routes[complex_id].add(active_route)
                if previous and previous[0] != complex_id and arrival is not None:
                    duration = arrival - previous[1]
                    # Remove corrupt/non-passenger movements while retaining long
                    # express hops and the Rockaway segment.
                    if 20 <= duration <= 30 * 60:
                        edge_samples[(previous[0], complex_id, active_route)][duration] += 1
                if departure is not None:
                    previous = (complex_id, departure)
            else:
                previous = None

    grouped_parents: dict[str, list[dict[str, str]]] = defaultdict(list)
    for parent, row in parents.items():
        grouped_parents[parent_to_complex[parent]].append(row)

    stations = []
    for complex_id, rows in grouped_parents.items():
        meta_rows = station_metadata.get(complex_id, [])
        all_rows = meta_rows or rows
        names = sorted({(row.get("stop_name") or "").strip() for row in all_rows if row.get("stop_name")})
        if not names:
            continue

        def name_rank(name: str):
            matching = [row for row in meta_rows if row.get("stop_name") == name]
            route_count = max((len((row.get("daytime_routes") or "").split()) for row in matching), default=0)
            return (-route_count, len(name), name)

        name = sorted(names, key=name_rank)[0]
        lats = [float(row.get("gtfs_latitude") or row.get("stop_lat")) for row in all_rows]
        lngs = [float(row.get("gtfs_longitude") or row.get("stop_lon")) for row in all_rows]
        borough_code = next((row.get("borough", "") for row in meta_rows if row.get("borough")), "")
        ada_values = {row.get("ada", "0") for row in meta_rows}
        if "1" in ada_values:
            accessibility = "full"
        elif "2" in ada_values:
            accessibility = "partial"
        else:
            accessibility = "none"

        routes = set(station_routes.get(complex_id, set()))
        for row in meta_rows:
            routes.update((row.get("daytime_routes") or "").split())
        stations.append({
            "id": complex_id,
            "name": name,
            "aliases": [alias for alias in names if alias != name],
            "lat": round(statistics.fmean(lats), 6),
            "lng": round(statistics.fmean(lngs), 6),
            "borough": BOROUGHS.get(borough_code, borough_code or "New York City"),
            "lines": sorted(routes),
            "accessibility": accessibility,
        })

    station_ids = {station["id"] for station in stations}
    edges = []
    for (origin, destination, route), samples in sorted(edge_samples.items()):
        if origin not in station_ids or destination not in station_ids:
            continue
        median_seconds = weighted_median(samples)
        edges.append({
            "from": origin,
            "to": destination,
            "route": route,
            "minutes": round(median_seconds / 60, 1),
        })

    used_routes = sorted({edge["route"] for edge in edges})
    route_info = {route: route_info.get(route, {
        "name": route,
        "longName": "",
        "color": "#626262",
        "textColor": "#FFFFFF",
    }) for route in used_routes}

    return {
        "meta": {
            "source": "MTA New York City Transit static GTFS and MTA Subway Stations",
            "sourceUrl": "https://www.mta.info/open-data",
            "feedVersion": feed_info.get("feed_version", ""),
            "feedStartDate": feed_info.get("feed_start_date", ""),
            "feedEndDate": feed_info.get("feed_end_date", ""),
            "generatedAt": datetime.now(timezone.utc).date().isoformat(),
            "method": "Median scheduled time for each directed route segment",
        },
        "routes": route_info,
        "stations": sorted(stations, key=lambda station: (station["name"], station["id"])),
        "edges": edges,
    }


def main() -> None:
    root = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser()
    parser.add_argument("--gtfs", type=Path, default=root / "data-source" / "gtfs_subway.zip")
    parser.add_argument("--stations", type=Path, default=root / "data-source" / "mta-subway-stations.csv")
    parser.add_argument("--output", type=Path, default=root / "data" / "nyc-subway-graph.json")
    parser.add_argument("--refresh", action="store_true", help="Redownload both official source snapshots before building")
    args = parser.parse_args()

    if args.refresh or not args.gtfs.exists():
        download(GTFS_URL, args.gtfs)
    if args.refresh or not args.stations.exists():
        download(STATIONS_URL, args.stations)

    graph = build(args.gtfs, args.stations)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(graph, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    print(
        f"Built {args.output} with {len(graph['stations'])} stations, "
        f"{len(graph['edges'])} directed route edges, and {len(graph['routes'])} routes."
    )


if __name__ == "__main__":
    main()
