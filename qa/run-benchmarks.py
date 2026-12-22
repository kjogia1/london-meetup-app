import json, time, urllib.request, urllib.error, socket

BASE = "http://localhost:3000"
FIXTURES = "/workspace/meetup-app/qa/fixtures/london-benchmarks.json"

def post_json(path, body, timeout=45):
    req = urllib.request.Request(
        BASE + path,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8")), time.time() - t0
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            data = json.loads(raw)
        except Exception:
            data = {"raw": raw}
        return e.code, data, time.time() - t0
    except (TimeoutError, socket.timeout, urllib.error.URLError) as e:
        return 0, {"error": str(e)}, time.time() - t0

def patch_json(path, body, timeout=15):
    req = urllib.request.Request(
        BASE + path,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="PATCH",
    )
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8")), time.time() - t0
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        return e.code, {"raw": raw}, time.time() - t0

def get_json(path, timeout=15):
    t0 = time.time()
    try:
        with urllib.request.urlopen(BASE + path, timeout=timeout) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8")), time.time() - t0
    except urllib.error.HTTPError as e:
        return e.code, {"raw": e.read().decode("utf-8", errors="replace")}, time.time() - t0

with open(FIXTURES) as f:
    doc = json.load(f)

POLICY_TIMES = {
    "weekday_peak_1800": "2026-12-23T18:00:00Z",
    "saturday_evening_1900": "2026-12-26T19:00:00Z",
    "sunday_morning_1000": "2026-12-27T10:00:00Z",
    "late_night_0100": "2026-12-27T01:00:00Z",
}

print("=== BENCHMARK RUN AGAINST http://localhost:3000/api/solve ===", flush=True)
passed = 0
failed = 0
slow = []
for sc in doc["scenarios"]:
    sid = sc["id"]
    if not sc.get("participants"):
        continue
    participants = [
        {
            "id": f"p{i+1}",
            "name": p["name"],
            "location": {"lat": p["lat"], "lon": p["lng"]},
            "mode": p["mode"],
        }
        for i, p in enumerate(sc["participants"])
    ]
    body = {
        "participants": participants,
        "objective": sc.get("objective", "fair"),
        "departureTime": POLICY_TIMES.get(sc.get("departure_time_policy"), "2026-12-23T18:00:00Z"),
        "includeVenues": False,
        "maxResults": 5,
    }
    status, data, dt = post_json("/api/solve", body, timeout=45)
    cands = data.get("candidates", []) if isinstance(data, dict) else []
    warns = [w.get("code") for w in data.get("warnings", [])] if isinstance(data, dict) else []
    top = cands[0] if cands else None
    ok = (status == 200 and len(cands) >= 1 and top is not None)
    if dt > 35.0:
        slow.append((sid, round(dt, 2), status))
    if ok:
        passed += 1
        top_name = top.get("name", "?")
        max_m = top.get("maxMinutes", top.get("summary", {}).get("maxMinutes", "?"))
        min_m = top.get("minMinutes", top.get("summary", {}).get("minMinutes", "?"))
        spread = top.get("spreadMinutes", top.get("summary", {}).get("spreadMinutes", "?"))
        sources = sorted(set(pt.get("source", "?") for pt in top.get("times", top.get("personTimes", []))))
        print(f"PASS {sid:7s} | HTTP {status} | {dt:5.2f}s | top={top_name} ({min_m}-{max_m}m, spread={spread}m) | src={sources} | warns={warns}", flush=True)
    else:
        failed += 1
        print(f"FAIL {sid:7s} | HTTP {status} | {dt:5.2f}s | cands={len(cands)} | warns={warns} | body={str(data)[:160]}", flush=True)

print(f"\nSolver summary: {passed} passed, {failed} failed, >35s slow/timeout={slow}", flush=True)

# Geocode & Sessions CRUD smoke test
st_g, dg, dt_g = get_json("/api/geocode?q=Camden+Town")
res_g = dg.get("results", dg if isinstance(dg, list) else [])
print(f"Geocode 'Camden Town': HTTP {st_g} ({dt_g:.2f}s) results={len(res_g)}", flush=True)

st_s, ds, dt_s = post_json("/api/sessions", {
    "title": "QA Smoke Test",
    "participants": [
        {"name": "A", "location": {"lat": 51.53929, "lon": -0.14274}, "mode": "transit"},
        {"name": "B", "location": {"lat": 51.46296, "lon": -0.11453}, "mode": "cycling"},
    ],
})
slug = ds.get("slug") or ds.get("id")
share_url = ds.get("shareUrl")
print(f"Create session: HTTP {st_s} ({dt_s:.2f}s) slug={slug} shareUrl={share_url}", flush=True)
if slug:
    st_r, dr, dt_r = get_json(f"/api/sessions/{slug}")
    print(f"Get session {slug}: HTTP {st_r} ({dt_r:.2f}s) participants={len(dr.get('participants', []))}", flush=True)
    st_p, dp, dt_p = patch_json(f"/api/sessions/{slug}/participants", {
        "op": "add",
        "participant": {"name": "C", "location": {"lat": 51.52338, "lon": -0.07525}, "mode": "driving"},
    })
    print(f"Add participant via PATCH: HTTP {st_p} ({dt_p:.2f}s) participants={len(dp.get('participants', [])) if isinstance(dp, dict) else '?'}", flush=True)
