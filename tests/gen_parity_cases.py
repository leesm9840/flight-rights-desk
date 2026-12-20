"""Generate random trips, run the Python engine (Hold the Line engine/rules.py) on each,
and write cases + expected findings to tests/parity_cases.json.
Usage: python3 tests/gen_parity_cases.py /path/to/hold-the-line [count] [seed]"""
import json, random, sys
from dataclasses import asdict
sys.path.insert(0, sys.argv[1])
from engine.rules import Trip, assess, CARRIER_REGION

n = int(sys.argv[2]) if len(sys.argv) > 2 else 5000
rnd = random.Random(int(sys.argv[3]) if len(sys.argv) > 3 else 20261220)
# airports across all regimes, including band edges
AIRPORTS = ["FRA", "CDG", "MAD", "LHR", "MAN", "DUB", "AMS", "ZRH", "OSL", "KEF", "ATH", "LIS", "HEL",
            "JFK", "LAX", "ORD", "SFO", "MIA", "BOS", "YYZ", "YVR", "YUL", "YYC", "ICN", "NRT", "HND",
            "SIN", "DXB", "IST", "BKK", "SYD", "GRU", "MEX", "CPT", "TLV", "CAI", "LPA", "TFS", "BCN", "FCO"]
CARRIERS = sorted(CARRIER_REGION) + ["EK", "QR", "SQ", "TK", "JL", "NH", "XX"]
EVENTS = ["delay", "cancellation", "denied_boarding", "schedule_change"]
def maybe(p, v): return v if rnd.random() < p else None
cases = []
for i in range(n):
    o, d = rnd.sample(AIRPORTS, 2)
    t = dict(origin=o, destination=d, carrier=rnd.choice(CARRIERS), event=rnd.choice(EVENTS),
             arrival_delay_min=rnd.choice([0, 59, 60, 119, 120, 121, 179, 180, 181, 210, 239, 240, 241, 299, 300, 359, 360, 361, 539, 540, 600, rnd.randint(0, 900)]),
             departure_shift_min=rnd.choice([0, 0, 179, 180, 359, 360, rnd.randint(0, 600)]),
             notice_days=maybe(0.7, rnd.choice([0, 3, 6, 7, 10, 13, 14, 15, 20])),
             rerouted=rnd.random() < 0.4,
             reroute_depart_early_min=rnd.choice([0, 30, 60, 61, 120, 121, 200]),
             accepted_alternative=rnd.random() < 0.2,
             extraordinary=rnd.choice([None, True, False]),
             within_control=rnd.choice([None, True, False]),
             voluntary=rnd.random() < 0.2,
             fare_paid=maybe(0.6, rnd.choice([99.0, 250.5, 1200.0, 0.0])),
             currency=rnd.choice(["", "", "USD", "EUR"]),
             flight_date=maybe(0.5, rnd.choice(["2026-12-20", "2027-10-21", "2027-10-22", "2027-10-23", "2028-03-01"])))
    out = [asdict(f) for f in assess(Trip(**t))]
    cases.append({"trip": t, "expected": out})
json.dump(cases, open("tests/parity_cases.json", "w"))
print(len(cases), "cases")
