"""Minimal Mitsubishi MC protocol 3E binary server simulator (test only).
Supports 0x0401 batch read (sub 0x0000 word / 0x0001 bit nibble) and 0x1401 batch write.
Rejects more than 80 points or out-of-range addresses (>= DEV_LIMIT) with 0xC056.
Error responses carry the 9-byte error information after the end code, like a real MC 3E PLC.
Control port (port+1): SETW/GETW/SETB/GETB/STATS/RESET."""
import json, socket, socketserver, struct, sys, threading

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 25000
WORD_DEV = {0xA8: "D", 0xB4: "W", 0xAF: "R", 0xC2: "TN", 0xC5: "CN"}
BIT_DEV = {0x90: "M", 0x92: "L", 0x9C: "X", 0x9D: "Y", 0xA0: "B", 0x98: "S", 0xC1: "TS", 0xC4: "CS"}
DEV_LIMIT = 20000   # 이 주소 이상은 범위 초과로 거부 (예: D30000) — 폴링 묶음은 65535까지만 만들므로 그 안의 값으로 시험
WORDS = {n: [0] * 70000 for n in WORD_DEV.values()}
BITS = {n: bytearray(70000) for n in BIT_DEV.values()}
STATS = {"req": 0, "read": 0, "write": 0, "err": 0}
LOCK = threading.Lock()

def resp(end, data=b""):
    return struct.pack("<HBBHBHH", 0x00D0, 0, 0xFF, 0x03FF, 0, 2 + len(data), end) + data

def err(end, body):
    # 실제 PLC처럼 종료코드 뒤에 에러 정보 9바이트(네트워크·PC번호·I/O번호·국번·요구 명령·서브명령)를 붙인다
    info = struct.pack("<BBHB", 0, 0xFF, 0x03FF, 0) + body[2:6]
    return resp(end, info)

def recv_exact(s, n):
    b = b""
    while len(b) < n:
        c = s.recv(n - len(b))
        if not c: raise EOFError
        b += c
    return b

class H(socketserver.BaseRequestHandler):
    def handle(self):
        s = self.request
        try:
            while True:
                hdr = recv_exact(s, 9)
                dlen = struct.unpack_from("<H", hdr, 7)[0]
                body = recv_exact(s, dlen)
                cmd, sub = struct.unpack_from("<HH", body, 2)
                addr = body[6] | (body[7] << 8) | (body[8] << 16)
                dev = body[9]
                pts = struct.unpack_from("<H", body, 10)[0]
                with LOCK: STATS["req"] += 1
                if pts > 80 or addr + pts > DEV_LIMIT:
                    with LOCK: STATS["err"] += 1
                    s.sendall(err(0xC056, body)); continue
                if cmd == 0x0401 and sub == 0 and dev in WORD_DEV:
                    w = WORDS[WORD_DEV[dev]]
                    with LOCK: STATS["read"] += 1
                    s.sendall(resp(0, b"".join(struct.pack("<H", w[addr + i]) for i in range(pts))))
                elif cmd == 0x0401 and sub == 1 and dev in BIT_DEV:
                    b = BITS[BIT_DEV[dev]]; out = bytearray((pts + 1) // 2)
                    for i in range(pts):
                        if b[addr + i]: out[i // 2] |= 0x10 if i % 2 == 0 else 0x01
                    with LOCK: STATS["read"] += 1
                    s.sendall(resp(0, bytes(out)))
                elif cmd == 0x1401 and sub == 0 and dev in WORD_DEV:
                    w = WORDS[WORD_DEV[dev]]
                    for i in range(pts): w[addr + i] = struct.unpack_from("<H", body, 12 + 2 * i)[0]
                    with LOCK: STATS["write"] += 1
                    s.sendall(resp(0))
                elif cmd == 0x1401 and sub == 1 and dev in BIT_DEV:
                    b = BITS[BIT_DEV[dev]]
                    for i in range(pts):
                        byte = body[12 + i // 2]
                        b[addr + i] = 1 if ((byte >> 4) if i % 2 == 0 else byte) & 0x0F else 0
                    with LOCK: STATS["write"] += 1
                    s.sendall(resp(0))
                else:
                    with LOCK: STATS["err"] += 1
                    s.sendall(err(0xC059, body))
        except (EOFError, ConnectionError):
            pass

class Ctl(socketserver.BaseRequestHandler):
    def handle(self):
        p = self.request.recv(100).decode().split()
        if p[0] == "SETW": WORDS[p[1]][int(p[2])] = int(p[3]); r = "ok"
        elif p[0] == "GETW": r = str(WORDS[p[1]][int(p[2])])
        elif p[0] == "SETB": BITS[p[1]][int(p[2], 16 if p[1] in ("X", "Y", "B") else 10)] = int(p[3]); r = "ok"
        elif p[0] == "GETB": r = str(BITS[p[1]][int(p[2], 16 if p[1] in ("X", "Y", "B") else 10)])
        elif p[0] == "RESET":
            with LOCK:
                for k in STATS: STATS[k] = 0
            r = "ok"
        else:
            with LOCK: r = json.dumps(STATS)
        self.request.sendall(r.encode())

class TS(socketserver.ThreadingTCPServer):
    allow_reuse_address = True; daemon_threads = True

threading.Thread(target=TS(("127.0.0.1", PORT + 1), Ctl).serve_forever, daemon=True).start()
print(f"mcsim on {PORT}", flush=True)
TS(("127.0.0.1", PORT), H).serve_forever()
