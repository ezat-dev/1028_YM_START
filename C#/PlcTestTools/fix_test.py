"""2026-11-09 수정 검증: 1-1 미쓰비시 에러 응답 / 1-4 유휴·삭제 PLC 연결 닫기 / 2-8 [통신중지] 로그 / 2-1 문자열 PLC 시간 제한.
사용법: python -X utf8 fix_test.py setup → restart_server.ps1 → run → cleanup → restart_server.ps1
테스트 PLC(F_*)와 태그(FX ...)를 DB에 넣었다가 cleanup에서 지운다. 시뮬레이터는 이 PC(127.0.0.1)에서만 돈다."""
import json, os, socket, subprocess, sys, time, urllib.parse, urllib.request

SP = os.path.dirname(os.path.abspath(__file__))
SERVER_DIR = os.path.normpath(os.path.join(SP, "..", "PlcApiServer"))
B = "http://127.0.0.1:5050"
LOG = os.path.join(SERVER_DIR, "watchdog.log")
MYSQL = r"C:\Program Files\MariaDB 10.2\bin\mysql.exe"
cfg = json.load(open(os.path.join(SERVER_DIR, "appsettings.json"), encoding="utf-8-sig"))
kv = {k.strip().lower(): v for k, v in (p.split("=", 1) for p in cfg["ConnectionStrings"]["MariaDb"].split(";") if "=" in p)}
ENV = dict(os.environ, MYSQL_PWD=kv.get("password", ""))
USER = kv.get("user id", kv.get("uid", kv.get("user")))
MC, LS, LS_IDLE, LS_DEL = 25000, 22004, 22010, 22012
res = {"pass": 0, "fail": 0}

def check(name, ok, detail=""):
    res["pass" if ok else "fail"] += 1
    print(f"{'PASS' if ok else 'FAIL'} {name}" + (f"  — {detail}" if detail else ""), flush=True)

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

def plc(pid, port, typ, label, enabled=True, **poll):
    return {"plcId": pid, "ip": "127.0.0.1", "port": port, "plcType": typ, "label": label, "enabled": enabled,
            "foldersPollMs": poll.get("f", 2000), "trendPollMs": 30000, "stringPollMs": poll.get("s", 30000), "dwordPollMs": 30000}

def server_conns(port):
    """서버(PlcApiServer.exe)가 127.0.0.1:port로 맺고 있는 연결 수"""
    ps = ("$p=(Get-Process PlcApiServer).Id; @(Get-NetTCPConnection -OwningProcess $p -RemotePort %d -State Established "
          "-ErrorAction SilentlyContinue).Count" % port)
    return int(subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True).stdout.strip() or 0)

def fval(name):
    for t in api("GET", "/api/foldertag/values?folderId=7")["tags"]:
        if t["name"] == name: return t["value"]

def log_since(mark):
    return [l for l in open(LOG, encoding="utf-8-sig", errors="replace").read().splitlines() if l[:19] >= mark]

def wait_until(cond, timeout, step=1.0):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            if cond(): return time.time() - t0
        except Exception: pass
        time.sleep(step)
    return None

step = sys.argv[1]

if step == "setup":
    procs = {}
    for name, args in [("mc", ["mcsim.py", str(MC)]), ("ls", ["lssim.py", str(LS), "30000"]),
                       ("ls_idle", ["lssim.py", str(LS_IDLE), "30000"]), ("ls_del", ["lssim.py", str(LS_DEL), "30000"]),
                       ("silent", ["silent.py", "26000"])]:
        p = subprocess.Popen([sys.executable, "-I", os.path.join(SP, "sim", args[0])] + args[1:],
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=0x08000000)
        procs[name] = p.pid
    json.dump(procs, open(os.path.join(SP, "sim", "pids_fix.json"), "w"))
    # 서버를 재시작하자마자 첫 바퀴에서 남는 로그도 보도록, 로그 확인 시작 시각을 setup 시점으로 저장
    open(os.path.join(SP, "sim", "fix_setup_at.txt"), "w").write(time.strftime("%Y-%m-%d %H:%M:%S"))
    time.sleep(1.5)
    regs = [plc("F_MC", MC, "MITSUBISHI", "수정검증-미쓰"),
            plc("F_IDLE", LS_IDLE, "LS", "수정검증-비활성화할PLC"),
            plc("F_DEL", LS_DEL, "LS", "수정검증-삭제할PLC"),
            plc("F_DOWN", 26999, "LS", "수정검증-끊긴채비활성"),
            plc("F_STR", LS, "LS", "수정검증-문자열빠름", s=2000),
            plc("F_HANG", 26000, "LS", "수정검증-문자열응답없음", s=2000)]
    for b in regs:
        r = api("POST", "/api/admin/plcs", b); print("등록", b["plcId"], r["success"], r.get("error", ""))
    sfid = sql("SELECT COALESCE(MIN(folder_id),4) FROM tb_string_tag;")
    sql(f"""INSERT INTO folders_tags(folder_id,name,address,plc_id,enabled,type) VALUES
 (7,'FX MC D100','D100','F_MC',1,'WORD'),(7,'FX MC D30000','D30000','F_MC',1,'WORD'),(7,'FX MC M100','M100','F_MC',1,'BIT'),
 (7,'FX IDLE D0','D0','F_IDLE',1,'WORD'),(7,'FX DEL D0','D0','F_DEL',1,'WORD'),(7,'FX DOWN D0','D0','F_DOWN',1,'WORD');
INSERT INTO tb_string_tag(folder_id,tag_name,address,plc_id,word_count,byte_order,enabled) VALUES
 ({sfid},'FX STR FAST','D2000','F_STR',2,'HIGH_FIRST',1),({sfid},'FX STR HANG','D0','F_HANG',2,'HIGH_FIRST',1);""")
    print("setup ok", procs)

if step == "run":
    _at = os.path.join(SP, "sim", "fix_setup_at.txt")
    mark = open(_at).read().strip() if os.path.exists(_at) else time.strftime("%Y-%m-%d %H:%M:%S")
    print("== 준비: 폴링 목록 반영 대기")
    t = wait_until(lambda: all(k in {g["plcId"] for g in api("GET", "/api/admin/monitor/pollstatus")["live"]["groups"]}
                               for k in ("F_MC", "F_IDLE", "F_DEL", "F_DOWN")), 45)
    check("테스트 PLC 폴링 시작", t is not None, f"{t:.0f}초" if t else "")

    print("== [1-1] 미쓰비시 — 범위 밖 주소(D30000, 시뮬 범위 20000)가 있어도 응답이 밀리지 않고 연결 유지")
    ctl(MC, "SETW D 100 4321"); ctl(MC, "SETB M 100 1")
    t = wait_until(lambda: fval("FX MC D100") == 4321 and fval("FX MC M100") == 1, 20, 0.5)
    check("D100·M100 정상값 (D30000 거부 뒤에 읽는 M100도 정확)", t is not None, f"{t:.1f}초" if t else f"D100={fval('FX MC D100')}, M100={fval('FX MC M100')}")
    wait_until(lambda: any("[태그이상]" in l and "D30000" in l for l in log_since(mark)), 20)
    lines = log_since(mark)
    check("[태그이상] D30000 1줄 (PLC가 거부한 주소만 폴링에서 뺌)", sum("[태그이상]" in l and "D30000" in l for l in lines) == 1,
          next((l for l in lines if "D30000" in l), "")[:150])
    ok_all = True
    for i, v in enumerate([111, 222, 333]):
        ctl(MC, f"SETW D 100 {v}"); ctl(MC, f"SETB M 100 {i % 2}")
        if wait_until(lambda: fval("FX MC D100") == v and fval("FX MC M100") == i % 2, 6, 0.3) is None: ok_all = False
    check("이후 3바퀴 값 변경도 모두 정확 (응답 밀림 없음)", ok_all)
    g = {x["plcId"]: x for x in api("GET", "/api/admin/monitor/pollstatus")["live"]["groups"]}
    check("F_MC 통신 정상 유지 (lastOk)", g["F_MC"]["lastOk"] is True)
    check("F_MC 통신끊김 로그 없음", not any("[통신끊김] 수정검증-미쓰" in l for l in log_since(mark)))
    r = api("GET", "/api/foldertag/read/by-address?" + urllib.parse.urlencode({"plcId": "F_MC", "address": "D99999"}))
    check("URL로 D99999 읽기 → PLC 에러코드 0xC056으로 실패", not r["success"] and "C056" in r.get("error", ""), r.get("error", ""))
    r2 = api("GET", "/api/foldertag/read/by-address?" + urllib.parse.urlencode({"plcId": "F_MC", "address": "D100"}))
    check("바로 다음 URL 읽기 D100 정상 (연결 유지·응답 정렬)", r2["success"] and r2["value"] == 333, json.dumps(r2, ensure_ascii=False))
    w = api("GET", "/api/foldertag/write/by-address?" + urllib.parse.urlencode({"plcId": "F_MC", "address": "D99999", "value": 1}))
    check("URL로 D99999 쓰기 → 1번만 시도하고 실패 (재시도 안 함)", not w["success"] and "attempt=1/3" in w.get("error", ""), w.get("error", ""))

    print("== [2-1] 문자열 — 응답 없는 PLC가 있어도 다른 PLC 문자열이 2초마다 갱신")
    stamps = []; t0 = time.time()
    while time.time() - t0 < 40:
        lp = api("GET", "/api/admin/stringtags")["lastPollAt"]
        if lp and (not stamps or stamps[-1][1] != lp): stamps.append((time.time(), lp))
        time.sleep(0.25)
    gaps = [round(b[0] - a[0], 1) for a, b in zip(stamps, stamps[1:])]
    check("문자열 바퀴 간격 최대 ≤ 7.5초 (시간 제한 5초 + 주기 2초)", gaps and max(gaps) <= 7.5, f"간격 {gaps}")
    a = None
    ctl(LS, "SETW D 2000 16706"); t1 = time.time()
    a = wait_until(lambda: next(x for x in api("GET", "/api/admin/stringtags")["tags"] if x["tagName"] == "FX STR FAST")["value"] not in (None, ""), 10, 0.2)
    check("빠른 PLC 문자열 값 반영", a is not None, f"{a:.1f}초" if a is not None else "X")

    print("== [1-4]/[2-8] 비활성화 — 폴링을 바로 멈추고 연결을 닫음")
    check(f"F_STR 폴링 중 연결 1개 (127.0.0.1:{LS})", server_conns(LS) == 1, str(server_conns(LS)))
    check("F_DOWN [통신끊김] 기록됨 (접속 거부 PLC)", any("[통신끊김] 수정검증-끊긴채비활성" in l for l in log_since(mark)))
    api("PUT", "/api/admin/plcs/F_STR", plc("F_STR", LS, "LS", "수정검증-문자열빠름", enabled=False, s=2000))
    t = wait_until(lambda: server_conns(LS) == 0, 10, 0.5)
    check("정상 PLC 비활성화 → 바로 연결 닫힘", t is not None, f"{t:.1f}초" if t is not None else "10초 안에 안 닫힘")
    time.sleep(5)
    check("비활성화 뒤 다시 연결하지 않음 (5초 뒤에도 0개)", server_conns(LS) == 0, str(server_conns(LS)))
    api("PUT", "/api/admin/plcs/F_DOWN", plc("F_DOWN", 26999, "LS", "수정검증-끊긴채비활성", enabled=False))
    t = wait_until(lambda: any("[통신중지] 수정검증-끊긴채비활성" in l for l in log_since(mark)), 10, 0.5)
    line = next((l for l in log_since(mark) if "[통신중지]" in l), "")
    check("[2-8] 끊긴 채 비활성화 → [통신중지] 1줄 (끊겨 있던 시간 포함)", t is not None and "끊긴 시각" in line, line[:170])

    print("== [1-4] 삭제 — 바로 연결 닫힘")
    check("F_DEL 폴링 중 연결 1개", server_conns(LS_DEL) == 1)
    sql("DELETE FROM folders_tags WHERE name='FX DEL D0';")
    r = api("DELETE", "/api/admin/plcs/F_DEL")
    check("F_DEL 삭제 API 성공", r["success"], r.get("error", ""))
    t = wait_until(lambda: server_conns(LS_DEL) == 0, 10, 0.5)
    check("삭제 직후 연결 닫힘", t is not None, f"{t:.1f}초" if t is not None else "10초 안에 안 닫힘")
    time.sleep(5)
    check("삭제 뒤 다시 연결하지 않음 (5초 뒤에도 0개)", server_conns(LS_DEL) == 0)

    print("== [1-4] 태그만 지워서 폴링이 멈춘 PLC (사용함 상태 그대로) — 60초 유휴 뒤 자동으로 닫힘")
    check("F_IDLE 폴링 중 연결 1개", server_conns(LS_IDLE) == 1)
    sql("DELETE FROM folders_tags WHERE name='FX IDLE D0';")
    t = wait_until(lambda: server_conns(LS_IDLE) == 0, 150, 2)
    check("태그 삭제 → 연결 자동으로 닫힘 (목록 갱신 30초 + 유휴 60초 + 점검 15초 이내)", t is not None, f"{t:.0f}초" if t else "150초 안에 안 닫힘")
    print(f"\n결과: PASS {res['pass']} / FAIL {res['fail']}")

if step == "cleanup":
    out = sql("""DELETE FROM folders_tags WHERE folder_id=7 AND name LIKE 'FX %'; SELECT ROW_COUNT();
DELETE FROM tb_string_tag WHERE tag_name LIKE 'FX STR %'; SELECT ROW_COUNT();
DELETE FROM tb_plc WHERE plc_id LIKE 'F\\_%'; SELECT ROW_COUNT();
SELECT COUNT(*) FROM folders_tags WHERE folder_id=7;""")
    print("삭제 폴더태그/문자열/PLC, 폴더7 남은:", out.split())
    for pid in json.load(open(os.path.join(SP, "sim", "pids_fix.json"))).values():
        subprocess.run(["taskkill", "/F", "/PID", str(pid)], capture_output=True)
    print("시뮬레이터 종료")
