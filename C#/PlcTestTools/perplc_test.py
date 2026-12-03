"""Per-PLC polling test against the running PlcApiServer. Usage: perplc_test.py setup|run|cleanup"""
import json, os, socket, subprocess, sys, time, urllib.parse, urllib.request

SP = os.path.dirname(os.path.abspath(__file__))
SERVER_DIR = os.path.normpath(os.path.join(SP, "..", "PlcApiServer"))   # C#/PlcApiServer
B = "http://127.0.0.1:5050"
LOG = os.path.join(SERVER_DIR, "watchdog.log")
MYSQL = r"C:\Program Files\MariaDB 10.2\bin\mysql.exe"
cfg = json.load(open(os.path.join(SERVER_DIR, "appsettings.json"), encoding="utf-8-sig"))
kv = {k.strip().lower(): v for k, v in (p.split("=", 1) for p in cfg["ConnectionStrings"]["MariaDb"].split(";") if "=" in p)}
ENV = dict(os.environ, MYSQL_PWD=kv.get("password", ""))
USER = kv.get("user id", kv.get("uid", kv.get("user")))
results = []
LS, MC = 22004, 25000

def check(name, ok, detail=""):
    results.append(ok); print(("PASS " if ok else "FAIL ") + name + (f"  — {detail}" if detail else ""), flush=True)

def sql(text):
    path = os.path.join(SP, "_tmp.sql"); open(path, "w", encoding="utf-8").write(text)
    r = subprocess.run([MYSQL, "-h", "127.0.0.1", "-u", USER, "ez_scada", "--default-character-set=utf8mb4", "-N", "-e",
                        "source " + path.replace("\\", "/")], env=ENV, capture_output=True, text=True, encoding="utf-8")
    if r.returncode: raise RuntimeError(r.stderr)
    return r.stdout.strip()

def get(p): return json.loads(urllib.request.urlopen(B + p, timeout=30).read().decode("utf-8"))

def ctl(port, cmd):
    s = socket.create_connection(("127.0.0.1", port + 1), timeout=5); s.sendall(cmd.encode()); out = b""
    while True:
        c = s.recv(65536)
        if not c: break
        out += c
    s.close(); return out.decode()

def groups(): return {g["plcId"]: g for g in get("/api/admin/monitor/pollstatus")["live"]["groups"]}

def fval(name):
    for t in get("/api/foldertag/values?folderId=7")["tags"]:
        if t["name"] == name: return t["value"]

def wait_for(cond, timeout, step=0.5):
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
    for name, args in [("ls", ["lssim.py", "22004", "30000"]), ("mc", ["mcsim.py", "25000"]), ("silent", ["silent.py", "26000"])]:
        p = subprocess.Popen([sys.executable, "-I", os.path.join(SP, "sim", args[0])] + args[1:],
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=0x08000000)
        procs[name] = p.pid
    json.dump(procs, open(os.path.join(SP, "sim", "pids.json"), "w"))
    time.sleep(1.5)
    sql("""INSERT INTO tb_plc(plc_id,ip,port,plc_type,label,enabled,created_at,updated_at) VALUES
 ('LOGTEST','127.0.0.1',22004,'LS','LS시뮬',1,NOW(),NOW()),
 ('MCTEST','127.0.0.1',25000,'MITSUBISHI','미쓰시뮬',1,NOW(),NOW()),
 ('SILENT','127.0.0.1',26000,'LS','응답없는PLC',1,NOW(),NOW()),
 ('REFUSED','127.0.0.1',25999,'LS','접속거부PLC',1,NOW(),NOW());
INSERT INTO folders_tags(folder_id,name,address,plc_id,enabled,type) VALUES
 (7,'PP LS D1000','D1000','LOGTEST',1,'WORD'),(7,'PP LS D1001.3','D1001.3','LOGTEST',1,'BIT'),
 (7,'PP MC D100','D100','MCTEST',1,'WORD'),(7,'PP MC M100','M100','MCTEST',1,'BIT'),
 (7,'PP SILENT D0','D0','SILENT',1,'WORD'),(7,'PP REFUSED D0','D0','REFUSED',1,'WORD');
INSERT INTO tb_alarm_tag(folder_id,tag_name,address,plc_id,alarm_msg,level,enabled) VALUES (42,'PP 테스트 알람','D300.0','LOGTEST','PLC별 폴링 테스트 알람',1,1);""")
    print("setup ok", procs)

if step == "run":
    mark = time.strftime("%Y-%m-%d %H:%M:%S")
    print("== 1. 태그 목록 반영 대기 (최대 35초)")
    t = wait_for(lambda: all(k in groups() for k in ("LOGTEST", "MCTEST", "SILENT", "REFUSED")), 40)
    check("새 PLC 4대가 폴링 목록에 들어옴", t is not None, f"{t:.0f}초" if t else "")
    time.sleep(14)   # 응답 없는 PLC가 10초 타임아웃을 한 번 이상 겪게 둔다
    OK = [p for p in ("default", "LOGTEST", "MCTEST") if p in groups()]   # 실기 LS(default)가 비활성이면 뺀다
    if "default" not in OK: print("SKIP 실기 LS(default) 비활성 — 시뮬레이터 PLC만 검사")

    print("== 2. PLC별 상태")
    g = groups()
    for pid in OK + ["SILENT", "REFUSED"]:
        x = g[pid]; print(f"   {pid:8} ok={x['lastOk']} streak={x['failStreak']} cycle={x['lastCycleMs']}ms last={x['lastPollAt']}")
    check(f"정상 PLC {len(OK)}대 lastOk", all(g[p]["lastOk"] for p in OK))
    check("문제 PLC 2대 lastOk=false", not g["SILENT"]["lastOk"] and not g["REFUSED"]["lastOk"],
          f"SILENT {g['SILENT']['failStreak']}회, REFUSED {g['REFUSED']['failStreak']}회")

    print("== 3. 문제 PLC가 있어도 정상 PLC가 2초 주기를 지키는지 (20초 관찰)")
    seen = {p: set() for p in OK + ["SILENT"]}
    t0 = time.time()
    while time.time() - t0 < 20:
        g = groups()
        for p in seen: seen[p].add(g[p]["lastPollAt"])
        time.sleep(0.25)
    for p in OK:
        n = len(seen[p]); check(f"{p}: 20초 동안 {n}바퀴 (2초 주기면 약 10)", 9 <= n <= 11, f"{n}바퀴")
    print(f"   참고: 응답 없는 PLC는 20초 동안 {len(seen['SILENT'])}바퀴 (자기만 느림)")

    print("== 4. 값이 바뀌고 화면값에 반영되기까지 (5회)")
    lats = []
    for i in range(5):
        v = 5000 + i
        ctl(LS, f"SETW D 1000 {v}")
        t = wait_for(lambda: fval("PP LS D1000") == v, 6, 0.1)
        lats.append(t)
        time.sleep(0.7)
    check("LS 시뮬 값 반영 ≤ 2.5초 (5회 모두)", all(x is not None and x <= 2.5 for x in lats), ", ".join(f"{x:.1f}s" if x else "X" for x in lats))
    ctl(MC, "SETW D 100 777")
    t = wait_for(lambda: fval("PP MC D100") == 777, 6, 0.1)
    check("미쓰비시 시뮬 값 반영 ≤ 2.5초", t is not None and t <= 2.5, f"{t:.1f}s" if t else "X")

    print("== 5. 알람 기록 (D300.0 ON → OFF)")
    tag_id = sql("SELECT tag_id FROM tb_alarm_tag WHERE tag_name='PP 테스트 알람';")
    ctl(LS, "SETW D 300 1")
    t = wait_for(lambda: sql(f"SELECT COUNT(*) FROM tb_alarm_history WHERE tag_id={tag_id} AND clear_time IS NULL;") == "1", 8)
    check("알람 ON → tb_alarm_history 발생 기록", t is not None, f"{t:.1f}초" if t else "")
    ctl(LS, "SETW D 300 0")
    t = wait_for(lambda: sql(f"SELECT COUNT(*) FROM tb_alarm_history WHERE tag_id={tag_id} AND clear_time IS NOT NULL;") == "1", 8)
    check("알람 OFF → 해제 시각 기록", t is not None, f"{t:.1f}초" if t else "")

    print("== 6. PLC 비활성화 → 폴링 중지, 다시 활성화 → 재개")
    sql("UPDATE tb_plc SET enabled=0 WHERE plc_id='MCTEST';")
    t = wait_for(lambda: "MCTEST" not in groups(), 40)
    check("MCTEST 비활성화 → 30초 안팎에 폴링 목록에서 빠짐", t is not None, f"{t:.0f}초" if t else "")
    g = groups(); check("그동안 LS 시뮬 정상", g["LOGTEST"]["lastOk"])
    sql("UPDATE tb_plc SET enabled=1 WHERE plc_id='MCTEST';")
    ctl(MC, "SETW D 100 888")
    t = wait_for(lambda: fval("PP MC D100") == 888, 40)
    check("MCTEST 다시 활성화 → 폴링 재개, 값 갱신", t is not None, f"{t:.0f}초" if t else "")

    print("== 7. 로그 (상태가 바뀔 때만)")
    lines = [l for l in open(LOG, encoding="utf-8-sig", errors="replace").read().splitlines() if l[:19] >= mark]
    for l in lines: print("   LOG", l)
    check("응답없는PLC 통신끊김 1줄", sum("[통신끊김] 응답없는PLC" in l for l in lines) == 1)
    check("접속거부PLC 통신끊김 1줄", sum("[통신끊김] 접속거부PLC" in l for l in lines) == 1)
    check("정상 PLC 끊김 없음", not any("[통신끊김]" in l and ("LS시뮬" in l or "미쓰시뮬" in l or "LS-1" in l) for l in lines))
    print(f"\n결과: PASS {sum(results)} / FAIL {len(results) - sum(results)}")

if step == "cleanup":
    out = sql("""DELETE h FROM tb_alarm_history h JOIN tb_alarm_tag t ON t.tag_id=h.tag_id WHERE t.tag_name='PP 테스트 알람'; SELECT ROW_COUNT();
DELETE FROM tb_alarm_tag WHERE tag_name='PP 테스트 알람'; SELECT ROW_COUNT();
DELETE FROM folders_tags WHERE folder_id=7 AND name LIKE 'PP %'; SELECT ROW_COUNT();
DELETE FROM tb_plc WHERE plc_id IN ('LOGTEST','MCTEST','SILENT','REFUSED'); SELECT ROW_COUNT();
SELECT COUNT(*) FROM folders_tags WHERE folder_id=7;""")
    print("삭제 알람이력/알람태그/폴더태그/PLC, 폴더7 남은 태그:", out.split())
    for pid in json.load(open(os.path.join(SP, "sim", "pids.json"))).values():
        subprocess.run(["taskkill", "/F", "/PID", str(pid)], capture_output=True)
    print("시뮬레이터 종료")
