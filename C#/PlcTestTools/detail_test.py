"""Detailed per-PLC poll interval test. Usage: detail_test.py setup|pending|run|add|after|cleanup"""
import json, os, socket, subprocess, sys, time, urllib.request

SP = os.path.dirname(os.path.abspath(__file__))
SERVER_DIR = os.path.normpath(os.path.join(SP, "..", "PlcApiServer"))   # C#/PlcApiServer
B = "http://127.0.0.1:5050"
LOG = os.path.join(SERVER_DIR, "watchdog.log")
MYSQL = r"C:\Program Files\MariaDB 10.2\bin\mysql.exe"
cfg = json.load(open(os.path.join(SERVER_DIR, "appsettings.json"), encoding="utf-8-sig"))
kv = {k.strip().lower(): v for k, v in (p.split("=", 1) for p in cfg["ConnectionStrings"]["MariaDb"].split(";") if "=" in p)}
ENV = dict(os.environ, MYSQL_PWD=kv.get("password", ""))
USER = kv.get("user id", kv.get("uid", kv.get("user")))
LS, MC = 22004, 25000
STATE = os.path.join(SP, "detail_state.json")
res = json.load(open(STATE)) if os.path.exists(STATE) and sys.argv[1] != "setup" else {"pass": 0, "fail": 0, "fails": []}

def check(group, name, ok, detail=""):
    res["pass" if ok else "fail"] += 1
    if not ok: res["fails"].append(f"[{group}] {name} — {detail}")
    print(f"{'PASS' if ok else 'FAIL'} [{group}] {name}" + (f"  — {detail}" if detail else ""), flush=True)

def save(): json.dump(res, open(STATE, "w"), ensure_ascii=False)

def sql(text):
    path = os.path.join(SP, "_tmp.sql"); open(path, "w", encoding="utf-8").write(text)
    r = subprocess.run([MYSQL, "-h", "127.0.0.1", "-u", USER, "ez_scada", "--default-character-set=utf8mb4", "-N", "-e",
                        "source " + path.replace("\\", "/")], env=ENV, capture_output=True, text=True, encoding="utf-8")
    if r.returncode: raise RuntimeError(r.stderr)
    return r.stdout.strip()

def api(method, path, body=None):
    req = urllib.request.Request(B + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Content-Type": "application/json"})
    return json.loads(urllib.request.urlopen(req, timeout=30).read().decode("utf-8"))

def ctl(port, cmd):
    s = socket.create_connection(("127.0.0.1", port + 1), timeout=5); s.sendall(cmd.encode()); out = b""
    while True:
        c = s.recv(65536)
        if not c: break
        out += c
    s.close(); return out.decode()

def plcs(): return {p["plcId"]: p for p in api("GET", "/api/admin/plcs")["plcs"]}
def status(): return api("GET", "/api/admin/monitor/pollstatus")
def groups(): return {g["plcId"]: g for g in status()["live"]["groups"]}

def body(pid, port, typ, label, enabled=True, f=None, t=None, s=None, d=None, ip="127.0.0.1"):
    return {"plcId": pid, "ip": ip, "port": port, "plcType": typ, "label": label, "enabled": enabled,
            "foldersPollMs": f, "trendPollMs": t, "stringPollMs": s, "dwordPollMs": d}

def count_cycles(ids, seconds):
    seen = {k: set() for k in ids}; t0 = time.time()
    while time.time() - t0 < seconds:
        g = groups()
        for k in ids:
            if k in g and g[k]["lastPollAt"]: seen[k].add(g[k]["lastPollAt"])
        time.sleep(0.05)
    return {k: len(v) for k, v in seen.items()}

def latency(listpath, key, name, port, cmd, limit=40):
    def val(): return next(t for t in api("GET", listpath)["tags"] if t[key] == name)["value"]
    before = val(); ctl(port, cmd); t0 = time.time()
    while time.time() - t0 < limit:
        if val() != before: return time.time() - t0
        time.sleep(0.2)
    return None

step = sys.argv[1]

if step == "setup":
    print("== [A] DB 기본값")
    rows = sql("SELECT plc_id, folders_poll_ms, trend_poll_ms, string_poll_ms, dword_poll_ms FROM tb_plc;").splitlines()
    ok = all(r.split("\t")[1:] == ["2000", "30000", "30000", "30000"] for r in rows)
    check("A", f"기존 PLC {len(rows)}대 모두 2000/30000/30000/30000", ok, "; ".join(rows) if not ok else "")
    defs = sql("SELECT COLUMN_NAME, COLUMN_DEFAULT FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='tb_plc' AND COLUMN_NAME LIKE '%poll_ms' ORDER BY ORDINAL_POSITION;")
    check("A", "컬럼 기본값 2000/30000/30000/30000", defs.split() == ["folders_poll_ms", "2000", "trend_poll_ms", "30000", "string_poll_ms", "30000", "dword_poll_ms", "30000"], defs.replace("\n", ", "))
    # 주기 컬럼을 모르는 다른 등록 경로(Spring·구버전 API)로 넣어도 기본값이 들어가는지
    sql("INSERT INTO tb_plc(plc_id, ip, port, plc_type, label, enabled) VALUES ('T_LEGACY','127.0.0.1',1,'LS','구경로',0);")
    r = sql("SELECT folders_poll_ms, trend_poll_ms, string_poll_ms, dword_poll_ms FROM tb_plc WHERE plc_id='T_LEGACY';")
    check("A", "주기 컬럼 없이 INSERT(Spring 등) → 기본값 자동", r.split() == ["2000", "30000", "30000", "30000"], r)

    print("== [B] API 입력 검증")
    for desc, b in [("알람·폴더 50ms(최소 100 미만)", body("T_X", 1, "LS", "x", False, f=50)),
                    ("트렌드 500ms(최소 1000 미만)", body("T_X", 1, "LS", "x", False, t=500)),
                    ("문자열 4,000,000ms(최대 1시간 초과)", body("T_X", 1, "LS", "x", False, s=4000000)),
                    ("더블워드 음수", body("T_X", 1, "LS", "x", False, d=-1000))]:
        r = api("POST", "/api/admin/plcs", b)
        check("B", f"거부: {desc}", not r["success"], r.get("error", ""))
    check("B", "거부된 요청은 DB에 안 들어감", sql("SELECT COUNT(*) FROM tb_plc WHERE plc_id='T_X';") == "0")

    procs = {}
    for name, args in [("ls", ["lssim.py", "22004", "30000"]), ("mc", ["mcsim.py", "25000"]), ("silent", ["silent.py", "26000"])]:
        p = subprocess.Popen([sys.executable, "-I", os.path.join(SP, "sim", args[0])] + args[1:],
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=0x08000000)
        procs[name] = p.pid
    json.dump(procs, open(os.path.join(SP, "sim", "pids.json"), "w"))
    time.sleep(1.5)
    regs = [body("T_A", LS, "LS", "테스트A-빠름", f=500, t=5000, s=2000, d=3000),
            body("T_Q", LS, "LS", "테스트Q-아주빠름(A와 같은 포트)", f=250, t=30000, s=30000, d=30000),
            body("T_B", MC, "MITSUBISHI", "테스트B-느림", f=5000, t=30000, s=30000, d=30000),
            body("T_NULL", MC, "MITSUBISHI", "테스트N-비움(B와 같은 포트)", f=None, t=None, s=None, d=None),
            body("T_DEAD", 26000, "LS", "테스트D-응답없음", f=1000, t=30000, s=30000, d=30000),
            body("T_OFF", 26999, "LS", "테스트OFF-비활성", enabled=False, f=100, t=1000, s=1000, d=1000)]
    for b in regs:
        r = api("POST", "/api/admin/plcs", b)
        check("B", f"등록 {b['plcId']} ({b['foldersPollMs']}/{b['trendPollMs']}/{b['stringPollMs']}/{b['dwordPollMs']})", r["success"], r.get("error", ""))
    r = api("PUT", "/api/admin/plcs/T_A", body("T_A", LS, "LS", "테스트A-빠름", f=500, t=5000, s=2000, d=3000))
    check("B", "PUT 수정 저장", r["success"])
    p = plcs()
    check("B", "GET이 저장값 그대로 돌려줌 (T_A)", (p["T_A"]["foldersPollMs"], p["T_A"]["trendPollMs"], p["T_A"]["stringPollMs"], p["T_A"]["dwordPollMs"]) == (500, 5000, 2000, 3000))
    check("B", "비운 값은 NULL로 저장 (T_NULL)", p["T_NULL"]["foldersPollMs"] is None and p["T_NULL"]["trendPollMs"] is None)
    check("B", "0.25초(250ms) 저장 허용 (T_Q)", p["T_Q"]["foldersPollMs"] == 250)

    sfid = sql("SELECT COALESCE(MIN(folder_id),4) FROM tb_string_tag;"); dfid = sql("SELECT COALESCE(MIN(folder_id),1) FROM dw_folders_tags;")
    sql(f"""INSERT INTO folders_tags(folder_id,name,address,plc_id,enabled,type) VALUES
 (7,'DT A D1000','D1000','T_A',1,'WORD'),(7,'DT Q D1001','D1001','T_Q',1,'WORD'),(7,'DT B D100','D100','T_B',1,'WORD'),
 (7,'DT N D101','D101','T_NULL',1,'WORD'),(7,'DT DEAD D0','D0','T_DEAD',1,'WORD'),(7,'DT OFF D0','D0','T_OFF',1,'WORD');
INSERT INTO tb_string_tag(folder_id,tag_name,address,plc_id,word_count,byte_order,enabled) VALUES
 ({sfid},'DT STR A','D2000','T_A',2,'HIGH_FIRST',1),({sfid},'DT STR B','D300','T_B',2,'HIGH_FIRST',1);
INSERT INTO dw_folders_tags(folder_id,name,address,plc_id,word_count,word_order,signed_val,enabled) VALUES
 ({dfid},'DT DW A','D2100','T_A',2,'0,1',1,1),({dfid},'DT DW B','D400','T_B',2,'0,1',1,1);""")
    print("setup ok", procs)

if step == "pending":
    print("== [C] 재시작 전 — 저장만 되고 아직 적용 안 됨")
    p = plcs()
    for pid in ("T_A", "T_Q", "T_B", "T_DEAD", "T_OFF"):
        check("C", f"{pid} '재시작 후 적용' 표시", p[pid]["pollPendingRestart"] is True)
    check("C", "값이 비어 있는 T_NULL은 표시 없음 (기본값 그대로)", p["T_NULL"]["pollPendingRestart"] is False)
    check("C", "기존 PLC default는 표시 없음", p["default"]["pollPendingRestart"] is False)

if step == "run":
    mark_lines = [l for l in open(LOG, encoding="utf-8-sig").read().splitlines() if "[주기설정]" in l][-12:]
    print("== [C] 재시작 후")
    p = plcs()
    check("C", "재시작 후 '재시작 후 적용' 모두 사라짐", not any(x["pollPendingRestart"] for x in p.values()),
          ",".join(k for k, x in p.items() if x["pollPendingRestart"]))
    for l in mark_lines: print("   LOG", l)
    want = {"T_A": "알람·폴더 0.5초, 트렌드 5초, 문자열 2초, 더블워드 3초", "T_Q": "알람·폴더 0.25초",
            "T_B": "알람·폴더 5초", "T_NULL": "알람·폴더 기본, 트렌드 기본", "default": "알람·폴더 2초, 트렌드 30초"}
    DEF_ON = p.get("default", {}).get("enabled") not in (False, 0)   # 실기 LS(default)가 비활성이면 그 검사는 건너뜀
    if not DEF_ON: want.pop("default"); print("SKIP 실기 LS(default) 비활성 — default 관련 검사 건너뜀")
    for pid, frag in want.items():
        check("C", f"시작 로그에 {pid} 주기 기록", any(f"] {pid} — " in l and frag in l for l in mark_lines), frag)
    check("C", "비활성 PLC(T_OFF 등)는 로그에 개별 기록 안 함", not any("] T_OFF — " in l for l in mark_lines))

    print("== [D] 알람·폴더 — PLC별 주기 (20초 관찰)")
    t0 = time.time()
    while not all(k in groups() for k in ("T_A", "T_Q", "T_B", "T_NULL", "T_DEAD")) and time.time() - t0 < 40: time.sleep(1)
    time.sleep(3)
    n = count_cycles(["T_Q", "T_A", "default", "T_NULL", "T_B", "T_DEAD"], 20)
    g = groups()
    exp = {"T_Q": (72, 82, 250), "T_A": (36, 42, 500), "default": (9, 11, 2000), "T_NULL": (9, 11, 2000), "T_B": (3, 5, 5000)}
    if not DEF_ON: exp.pop("default")
    for pid, (lo, hi, iv) in exp.items():
        check("D", f"{pid} {iv / 1000:g}초 → 20초에 {lo}~{hi}바퀴", lo <= n[pid] <= hi, f"{n[pid]}바퀴")
        check("D", f"{pid} 폴링 상태 API 주기 {iv}ms", g[pid]["intervalMs"] == iv, str(g[pid]["intervalMs"]))
        check("D", f"{pid} 통신 정상", g[pid]["lastOk"] is True)
    check("D", "비활성 T_OFF는 폴링 안 함", "T_OFF" not in g)

    print("== [H] 같은 IP·포트(시뮬 1대)를 쓰는 PLC 2대가 각자 주기 유지")
    check("H", "T_A(0.5초)와 T_Q(0.25초)가 같은 연결을 써도 각자 주기", n["T_Q"] >= 1.8 * n["T_A"], f"T_Q {n['T_Q']} / T_A {n['T_A']}")
    check("H", "T_B(5초)와 T_NULL(기본 2초)도 각자 주기", n["T_NULL"] >= 2 * n["T_B"], f"T_NULL {n['T_NULL']} / T_B {n['T_B']}")

    print("== [I] 장애 격리 — 응답 없는 PLC(1초 주기)가 있어도 다른 PLC 정상")
    check("I", "T_DEAD 통신 실패로 표시", g["T_DEAD"]["lastOk"] is False, f"연속 {g['T_DEAD']['failStreak']}회")
    if DEF_ON: check("I", "T_DEAD 때문에 default 주기 안 늘어남", 9 <= n["default"] <= 11, f"{n['default']}바퀴")
    else: check("I", "T_DEAD 때문에 T_NULL(2초) 주기 안 늘어남", 9 <= n["T_NULL"] <= 11, f"{n['T_NULL']}바퀴")
    for pid, port, cmd, name in [("T_A", LS, "SETW D 1000 7001", "DT A D1000"), ("T_B", MC, "SETW D 100 7002", "DT B D100")]:
        t0 = time.time(); want_v = int(cmd.split()[-1]); ctl(port, cmd); hit = None
        while time.time() - t0 < 8:
            v = next(t for t in api("GET", "/api/foldertag/values?folderId=7")["tags"] if t["name"] == name)["value"]
            if v == want_v: hit = time.time() - t0; break
            time.sleep(0.1)
        lim = 0.5 + 0.6 if pid == "T_A" else 5.0 + 0.6
        check("I", f"{pid} 값 변경 → 화면 반영 ≤ {lim:.1f}초 (자기 주기 이내)", hit is not None and hit <= lim, f"{hit:.2f}s" if hit else "X")

    print("== [E] 트렌드 — 사용 중인 PLC 중 가장 짧은 값 (비활성 T_OFF의 1초는 제외)")
    st = status()
    check("E", "트렌드 저장 주기 5000ms (T_A)", st["temp"]["intervalMs"] == 5000, str(st["temp"]["intervalMs"]))
    seen = set(); t0 = time.time()
    while time.time() - t0 < 21:
        seen.add(status()["temp"]["lastPollAt"]); time.sleep(0.3)
    seen.discard(None)
    check("E", "21초 동안 트렌드 4~6회 실행 (5초 간격, 관찰 시작 때 이미 있던 1회 포함)", 4 <= len(seen) <= 6, f"{len(seen)}회")

    print("== [F] 문자열 / 더블워드")
    time.sleep(2)
    a = latency("/api/admin/stringtags", "tagName", "DT STR A", LS, "SETW D 2000 16706")
    check("F", "문자열 T_A(2초) 값 반영 ≤ 2.6초", a is not None and a <= 2.6, f"{a:.1f}s" if a else "X")
    b = latency("/api/admin/dwtags", "name", "DT DW A", LS, "SETW D 2100 4321")
    check("F", "더블워드 T_A(3초) 값 반영 ≤ 3.6초", b is not None and b <= 3.6, f"{b:.1f}s" if b else "X")
    if 30 - (time.time() % 30) < 8: time.sleep(9)
    c = latency("/api/admin/stringtags", "tagName", "DT STR B", MC, "SETW D 300 16707")
    check("F", "문자열 T_B(30초) — 30초 경계에서 반영 (3초보다 늦고 31초 이내)", c is not None and 3 < c <= 31, f"{c:.1f}s" if c else "X")
    d = latency("/api/admin/dwtags", "name", "DT DW B", MC, "SETW D 400 999")
    check("F", "더블워드 T_B(30초) — 30초 이내 반영", d is not None and d <= 31, f"{d:.1f}s" if d else "X")

if step == "add":
    print("== [G] 서버가 도는 중에 추가한 PLC")
    r = api("POST", "/api/admin/plcs", body("T_NEW", LS, "LS", "테스트NEW-실행중추가", f=500, t=30000, s=30000, d=30000))
    sql("INSERT INTO folders_tags(folder_id,name,address,plc_id,enabled,type) VALUES (7,'DT NEW D1002','D1002','T_NEW',1,'WORD');")
    check("G", "실행 중 등록 성공", r["success"])
    t0 = time.time()
    while "T_NEW" not in groups() and time.time() - t0 < 40: time.sleep(1)
    g = groups()
    check("G", "30초 안팎에 폴링 시작", "T_NEW" in g, f"{time.time() - t0:.0f}초")
    check("G", "재시작 전이라 기본 2초로 돎 (설정 0.5초는 아직 미적용)", g.get("T_NEW", {}).get("intervalMs") == 2000, str(g.get("T_NEW", {}).get("intervalMs")))
    check("G", "목록에 '재시작 후 적용' 표시", plcs()["T_NEW"]["pollPendingRestart"] is True)

if step == "after":
    print("== [G] 재시작 후")
    t0 = time.time()
    while "T_NEW" not in groups() and time.time() - t0 < 40: time.sleep(1)
    time.sleep(2)
    n = count_cycles(["T_NEW"], 10)
    g = groups()
    check("G", "재시작 후 T_NEW 0.5초 적용", g["T_NEW"]["intervalMs"] == 500 and 18 <= n["T_NEW"] <= 21, f"{g['T_NEW']['intervalMs']}ms, 10초에 {n['T_NEW']}바퀴")
    check("G", "'재시작 후 적용' 사라짐", plcs()["T_NEW"]["pollPendingRestart"] is False)

if step == "cleanup":
    out = sql("""DELETE FROM folders_tags WHERE folder_id=7 AND name LIKE 'DT %'; SELECT ROW_COUNT();
DELETE FROM tb_string_tag WHERE tag_name LIKE 'DT STR %'; SELECT ROW_COUNT();
DELETE FROM dw_folders_tags WHERE name LIKE 'DT DW %'; SELECT ROW_COUNT();
DELETE FROM tb_plc WHERE plc_id IN ('T_A','T_Q','T_B','T_NULL','T_DEAD','T_OFF','T_NEW','T_LEGACY','T_X'); SELECT ROW_COUNT();
SELECT COUNT(*) FROM folders_tags WHERE folder_id=7; SELECT COUNT(*) FROM tb_plc;""")
    print("삭제 폴더태그/문자열/더블워드/PLC, 폴더7 남은 태그, PLC 수:", out.split())
    for pid in json.load(open(os.path.join(SP, "sim", "pids.json"))).values():
        subprocess.run(["taskkill", "/F", "/PID", str(pid)], capture_output=True)
    print("시뮬레이터 종료")

if step != "cleanup":
    save()
    print(f"-- 누적: PASS {res['pass']} / FAIL {res['fail']}")
    if step == "after" and res["fails"]:
        print("실패 목록:"); [print("  ", f) for f in res["fails"]]
