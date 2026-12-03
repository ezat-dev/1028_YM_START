"""Full integration test against the running PlcApiServer (127.0.0.1:5050).
PLCs: real LS 'default' (read only), LS simulator 'LOGTEST' (127.0.0.1:22004), MC simulator 'MCTEST' (127.0.0.1:25000).
Test tags go to folder 7 with name prefix MIX/LOAD and are deleted at the end (cleanup step)."""
import json, os, re, socket, statistics, subprocess, sys, threading, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

SP = os.path.dirname(os.path.abspath(__file__))
SERVER_DIR = os.path.normpath(os.path.join(SP, "..", "PlcApiServer"))   # C#/PlcApiServer
B = "http://127.0.0.1:5050"
LOG = os.path.join(SERVER_DIR, "watchdog.log")
MYSQL = r"C:\Program Files\MariaDB 10.2\bin\mysql.exe"
cfg = json.load(open(os.path.join(SERVER_DIR, "appsettings.json"), encoding="utf-8-sig"))
kv = dict(p.split("=", 1) for p in cfg["ConnectionStrings"]["MariaDb"].split(";") if "=" in p)
kv = {k.strip().lower(): v for k, v in kv.items()}
ENV = dict(os.environ, MYSQL_PWD=kv.get("password", kv.get("pwd", "")))
USER = kv.get("user id", kv.get("uid", kv.get("user")))
results = []

def check(name, ok, detail=""):
    ok = bool(ok)
    results.append((ok, name, detail))
    print(("PASS " if ok else "FAIL ") + name + (f"  — {detail}" if detail else ""), flush=True)

def sql(text):
    path = os.path.join(SP, "_tmp.sql")
    open(path, "w", encoding="utf-8").write(text)
    r = subprocess.run([MYSQL, "-h", "127.0.0.1", "-u", USER, "ez_scada", "--default-character-set=utf8mb4", "-N", "-e",
                        "source " + path.replace("\\", "/")], env=ENV, capture_output=True, text=True, encoding="utf-8")
    if r.returncode: raise RuntimeError(r.stderr)
    return r.stdout

def get(p, timeout=20):
    return json.loads(urllib.request.urlopen(B + p, timeout=timeout).read().decode("utf-8"))

def q(**k): return urllib.parse.urlencode(k)

def ctl(port, cmd):
    s = socket.create_connection(("127.0.0.1", port + 1), timeout=5); s.sendall(cmd.encode())
    out = b""
    while True:
        c = s.recv(65536)
        if not c: break
        out += c
    s.close(); return out.decode()

def group(pid):
    st = get("/api/admin/monitor/pollstatus")
    g = [x for x in st["live"]["groups"] if x["plcId"] == pid]
    return (g[0] if g else None), st

def folder_values():
    return {t["name"]: t for t in get("/api/foldertag/values?folderId=7", timeout=60)["tags"]}

def log_tail_since(mark):
    lines = open(LOG, encoding="utf-8-sig", errors="replace").read().splitlines()
    return [l for l in lines if l[:19] >= mark]

LS, MC = 22004, 25000
step = sys.argv[1] if len(sys.argv) > 1 else "all"

if step in ("setup", "all"):
    print("== 준비: MCTEST 등록 + 혼합/부하 태그 생성")
    sql("INSERT INTO tb_plc(plc_id,ip,port,plc_type,label,enabled,created_at,updated_at) "
        "VALUES ('MCTEST','127.0.0.1',25000,'MITSUBISHI','미쓰시뮬',1,NOW(),NOW()),('LOGTEST','127.0.0.1',22004,'LS','로그테스트',1,NOW(),NOW()) ON DUPLICATE KEY UPDATE enabled=1;")
    mix_ls = ["D100", "D100.A", "D101.F", "M0010A", "M10", "P0002F", "P00021", "K00013", "L00003", "T5", "C5", "N10", "R10"]
    mix_mc = ["D100", "M100", "M101", "X1F", "Y0A1", "B1F", "W10", "R10", "L3", "TN5", "CN3"]
    rows = [f"(7,'MIX LS {a}','{a}','LOGTEST',1,'{'BIT' if ('.' in a or re.match(r'^[PMKFL]0*\d{4}[0-9A-F]$', a)) else 'WORD'}')" for a in mix_ls]
    rows += [f"(7,'MIX MC {a}','{a}','MCTEST',1,'{'BIT' if a[0] in 'MXYBL' else 'WORD'}')" for a in mix_mc]
    rows += [f"(7,'LOAD LS D{a}','D{a}','LOGTEST',1,'WORD')" for a in range(1000, 4000)]                 # 3000 워드
    rows += [f"(7,'LOAD LS D{5000 + i // 16}.{i % 16:X}','D{5000 + i // 16}.{i % 16:X}','LOGTEST',1,'BIT')" for i in range(2000)]  # 2000 비트
    rows += [f"(7,'LOAD MC D{a}','D{a}','MCTEST',1,'WORD')" for a in range(1000, 3000)]                  # 2000 워드
    rows += [f"(7,'LOAD MC M{a}','M{a}','MCTEST',1,'BIT')" for a in range(2000, 2500)]                   # 500 비트
    sql("INSERT INTO folders_tags(folder_id,name,address,plc_id,enabled,type) VALUES\n" + ",\n".join(rows) + ";")
    print("추가 태그", len(rows))
    # 시뮬레이터 띄우기 (LS 22004 · 미쓰비시 25000) — comm 단계가 미쓰비시를 껐다 켜므로 pid를 파일로 남긴다
    for name, args in [("ls", ["lssim.py", "22004", "20000"]), ("mc", ["mcsim.py", "25000"])]:
        p = subprocess.Popen([sys.executable, "-I", os.path.join(SP, "sim", args[0])] + args[1:],
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=0x08000000)
        open(os.path.join(SP, "sim", f"{name}pid.txt"), "w").write(str(p.pid))
    time.sleep(1.5)
    print("시뮬레이터 시작")

if step in ("mixed", "all"):
    print("== 1. 태그 반영 대기")
    for _ in range(40):
        gl, _ = group("LOGTEST"); gm, _ = group("MCTEST"); gd, st = group("default")
        if gl and gm and gl["folderTagCount"] >= 5013 and gm["folderTagCount"] >= 2511: break
        time.sleep(3)
    check("폴링 그룹 — LS시뮬 태그 수", gl and gl["folderTagCount"] >= 5013, str(gl))
    check("폴링 그룹 — 미쓰시뮬 태그 수", gm and gm["folderTagCount"] >= 2511, str(gm))
    if gd is None: print("SKIP 폴링 그룹 — 실기 LS(default) 비활성이라 건너뜀")
    else: check("폴링 그룹 — 실기 LS(default) 그대로", gd["folderTagCount"] == 1052 and gd["chunkFail"] == 0, str(gd))

    print("== 2. 디바이스 영역 / 같은 주소 문자열을 LS·미쓰비시가 각자 규칙대로 읽는지")
    for area, w, v in [("D", 100, 0x0400), ("D", 101, 0x8000), ("M", 10, 0x0401), ("P", 2, 0x8002), ("K", 1, 0x0008),
                       ("L", 0, 0x0008), ("T", 5, 555), ("C", 5, 66), ("N", 10, 1010), ("R", 10, 1111)]:
        ctl(LS, f"SETW {area} {w} {v}")
    for cmd in ["SETW D 100 4321", "SETW W 16 77", "SETW W 10 55", "SETW R 10 99", "SETW TN 5 50", "SETW CN 3 3",
                "SETB M 100 1", "SETB M 101 0", "SETB X 1F 1", "SETB Y 0A1 1", "SETB B 1F 1", "SETB L 3 1"]:
        ctl(MC, cmd)
    time.sleep(5)
    fv = folder_values()
    exp = {"MIX LS D100": 1024, "MIX LS D100.A": 1, "MIX LS D101.F": 1, "MIX LS M0010A": 1, "MIX LS M10": 1025,
           "MIX LS P0002F": 1, "MIX LS P00021": 1, "MIX LS K00013": 1, "MIX LS L00003": 1, "MIX LS T5": 555,
           "MIX LS C5": 66, "MIX LS N10": 1010, "MIX LS R10": 1111,
           "MIX MC D100": 4321, "MIX MC M100": 1, "MIX MC M101": 0, "MIX MC X1F": 1, "MIX MC Y0A1": 1, "MIX MC B1F": 1,
           "MIX MC W10": 77,  # GX Works 표기 W10 = 16진 → W16(77). 10진으로 읽으면 55
           "MIX MC R10": 99, "MIX MC L3": 1, "MIX MC TN5": 50, "MIX MC CN3": 3}
    for n, e in exp.items():
        got = fv.get(n, {}).get("value")
        check(f"폴링값 {n}", got == e, f"기대 {e}, 실제 {got}")

    print("== 3. URL 읽기·쓰기 (by-address) — 두 종류 PLC")
    for pid, a, e in [("LOGTEST", "D100.A", 1), ("LOGTEST", "M0010A", 1), ("LOGTEST", "R10", 1111),
                      ("MCTEST", "M100", 1), ("MCTEST", "X1F", 1), ("MCTEST", "W10", 77), ("MCTEST", "D100.A", None)]:
        r = get("/api/foldertag/read/by-address?" + q(plcId=pid, address=a))
        if e is None: check(f"읽기 {pid} {a} → 미쓰비시는 D 비트 표기 거부", not r["success"], r.get("error", ""))
        else: check(f"읽기 {pid} {a}", r["success"] and r["value"] == e, json.dumps(r, ensure_ascii=False))
    for pid, a, v, verify in [("LOGTEST", "D100.3", 1, lambda: int(ctl(LS, "GETW D 100")) == 0x0408),
                              ("LOGTEST", "M0010F", 1, lambda: int(ctl(LS, "GETW M 10")) == 0x8401),
                              ("LOGTEST", "R10", 2222, lambda: int(ctl(LS, "GETW R 10")) == 2222),
                              ("MCTEST", "M101", 1, lambda: ctl(MC, "GETB M 101") == "1"),
                              ("MCTEST", "Y0A1", 0, lambda: ctl(MC, "GETB Y 0A1") == "0"),
                              ("MCTEST", "D200", 1234, lambda: ctl(MC, "GETW D 200") == "1234")]:
        r = get("/api/foldertag/write/by-address?" + q(plcId=pid, address=a, value=v))
        check(f"쓰기 {pid} {a}={v}", r["success"] and verify(), json.dumps(r, ensure_ascii=False))

if step in ("load", "all"):
    print("== 4. 부하 — 폴링 주기 / 요청 수")
    time.sleep(4)
    gl, st = group("LOGTEST"); gm, _ = group("MCTEST"); gd, _ = group("default")
    if gd is None: gd = {"chunkTotal": "비활성", "chunkFail": 0}   # 실기 LS가 꺼져 있으면 시뮬 두 대만 본다
    hist = [h["ms"] for h in st["live"]["durationHistory"]][-10:]
    total = sum(g["folderTagCount"] for g in st["live"]["groups"])
    print(f"   전체 태그 {total}개, PLC별 요청: LS시뮬 {gl['chunkTotal']}, 미쓰시뮬 {gm['chunkTotal']}, 실기LS {gd['chunkTotal']}")
    check("부하 — 한 주기 소요시간(최근 10회 최대) < 1000ms", max(hist) < 1000, f"{hist} ms")
    check("부하 — 청크 실패 0", gl["chunkFail"] == 0 and gm["chunkFail"] == 0 and gd["chunkFail"] == 0,
          f"LS {gl['chunkFail']}, MC {gm['chunkFail']}, 실기 {gd['chunkFail']}")
    fv = folder_values()
    ls_load = [t for n, t in fv.items() if n.startswith("LOAD LS D") and "." not in n]
    mc_load = [t for n, t in fv.items() if n.startswith("LOAD MC")]
    check("부하 — 값 비어있는 부하 태그 0", all(t["value"] is not None for t in ls_load + mc_load),
          f"null {sum(t['value'] is None for t in ls_load + mc_load)}")

    print("== 5. 부하 — 폴링 중 URL 동시 요청 (20개 동시 × 300건)")
    targets = [("LOGTEST", lambda i: f"D{1000 + i % 3000}"), ("MCTEST", lambda i: f"D{1000 + i % 2000}")]
    if group("default")[0] is not None: targets.append(("default", lambda i: "D15000"))   # 실기 LS가 꺼져 있으면 뺀다
    def one(i):
        pid, af = targets[i % len(targets)]; a = af(i)
        t0 = time.time()
        try:
            r = get("/api/foldertag/read/by-address?" + q(plcId=pid, address=a))
            return (time.time() - t0) * 1000, r.get("success", False), pid
        except Exception as e:
            return (time.time() - t0) * 1000, False, pid
    with ThreadPoolExecutor(20) as ex:
        res = list(ex.map(one, range(300)))
    lat = sorted(r[0] for r in res)
    fails = [r for r in res if not r[1]]
    check("동시 요청 — 실패 0", not fails, f"실패 {len(fails)}건 " + str({p: sum(1 for f in fails if f[2] == p) for p in {f[2] for f in fails}}))
    check("동시 요청 — 95% 응답 < 500ms", lat[int(len(lat) * 0.95)] < 500,
          f"중간값 {statistics.median(lat):.0f}ms, 95% {lat[int(len(lat)*0.95)]:.0f}ms, 최대 {lat[-1]:.0f}ms")
    _, st = group("default")
    hist2 = [h["ms"] for h in st["live"]["durationHistory"]][-5:]
    print(f"   동시 요청 중 폴링 주기: {hist2} ms")

if step in ("comm", "all"):
    print("== 6. 통신 상태 — 미쓰비시 시뮬 중지 → LS 쪽 영향 없는지, 로그, 복구")
    mark = time.strftime("%Y-%m-%d %H:%M:%S")
    pid = int(open(os.path.join(SP, "sim", "mcpid.txt")).read())
    subprocess.run(["taskkill", "/F", "/PID", str(pid)], capture_output=True)
    ctl(LS, "SETW D 1000 31337")
    time.sleep(12)
    gl, st = group("LOGTEST"); gd, _ = group("default")
    fv = folder_values()
    check("미쓰비시 끊긴 동안 LS 시뮬 값 갱신 계속", fv["LOAD LS D1000"]["value"] == 31337, str(fv["LOAD LS D1000"]["value"]))
    if gd is None: print("SKIP 미쓰비시 끊긴 동안 실기 LS — default 비활성이라 건너뜀")
    else: check("미쓰비시 끊긴 동안 실기 LS 청크 실패 0", gd["chunkFail"] == 0, str(gd))
    hist = [h["ms"] for h in st["live"]["durationHistory"]][-5:]
    check("미쓰비시 끊긴 동안 한 주기 < 5000ms", max(hist) < 5000, f"{hist} ms")
    newp = subprocess.Popen([sys.executable, "-I", os.path.join(SP, "sim", "mcsim.py"), "25000"],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=0x08000000)
    open(os.path.join(SP, "sim", "mcpid.txt"), "w").write(str(newp.pid))
    time.sleep(40)
    lines = log_tail_since(mark)
    for l in lines: print("   LOG", l)
    check("로그 — 미쓰비시 통신끊김 1줄", sum("[통신끊김] 미쓰시뮬" in l for l in lines) == 1)
    check("로그 — 미쓰비시 통신복구 1줄(걸린 시간 포함)", sum("[통신복구] 미쓰시뮬" in l and "끊겨 있던 시간" in l for l in lines) == 1)
    check("로그 — LS 쪽 끊김 없음", not any("[통신끊김]" in l and "미쓰시뮬" not in l for l in lines))

if step in ("cleanup", "all"):
    print("== 정리")
    out = sql("DELETE FROM folders_tags WHERE folder_id=7 AND (name LIKE 'MIX %' OR name LIKE 'LOAD %' OR name LIKE 'LOGTEST %'); SELECT ROW_COUNT();"
              "DELETE FROM tb_plc WHERE plc_id IN ('MCTEST','LOGTEST'); SELECT ROW_COUNT(); SELECT COUNT(*) FROM folders_tags WHERE folder_id=7;")
    print("삭제 태그 / 삭제 PLC / 폴더7 남은 태그:", out.split())
    for name in ("ls", "mc"):
        f = os.path.join(SP, "sim", f"{name}pid.txt")
        if os.path.exists(f):
            subprocess.run(["taskkill", "/F", "/PID", open(f).read().strip()], capture_output=True)
    print("시뮬레이터 종료")

print(f"\n결과: PASS {sum(r[0] for r in results)} / FAIL {sum(not r[0] for r in results)}")
