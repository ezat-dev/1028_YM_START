"""Minimal LS XGT FEnet server simulator (test only).
Supports: read/write continuous (0x14) %<A>B<byte>, write individual bit (0x00) %<A>X<bitno>.
Checks the header BCC and counts requests. Control port (port+1) answers 'STATS' with JSON counters."""
import json, re, socket, socketserver, struct, sys, threading

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 22004
MEM = {a: bytearray(400000) for a in "PMKFTCLNDR"}
LIMIT = {"D": 2 * (int(sys.argv[2]) if len(sys.argv) > 2 else 20000)}  # D area end (words)
STATS = {"req": 0, "read": 0, "write": 0, "bitwrite": 0, "bad_bcc": 0, "rejected": 0, "reads": []}
LOCK = threading.Lock()

def resp(invoke, body):
    hdr = bytearray(b"LSIS-XGT\x00\x00")
    hdr += b"\x00\x00"           # plc info
    hdr += b"\xa0\x11"           # cpu info, source of frame (server->client)
    hdr += struct.pack("<HH", invoke, len(body))
    hdr += b"\x00"
    hdr += bytes([sum(hdr) & 0xFF])
    return bytes(hdr) + body

def err_body(cmd, typ, code):
    return struct.pack("<HHHHH", cmd + 1, typ, 0, 0xFFFF, code)

def err_resp(invoke, cmd, typ, code):
    # 실기(XGB) 그대로: 헤더 길이는 8로 적고 에러코드 2바이트를 뒤에 더 붙인다
    body = err_body(cmd, typ, code)
    return resp(invoke, body[:8]) + body[8:]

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
                hdr = recv_exact(s, 20)
                invoke, blen = struct.unpack_from("<HH", hdr, 14)
                body = recv_exact(s, blen)
                with LOCK:
                    STATS["req"] += 1
                    if hdr[19] != (sum(hdr[:19]) & 0xFF): STATS["bad_bcc"] += 1
                cmd, typ, _, nblk = struct.unpack_from("<HHHH", body, 0)
                nlen = struct.unpack_from("<H", body, 8)[0]
                name = body[10:10 + nlen].decode()
                rest = body[10 + nlen:]
                m = re.fullmatch(r"%([A-Z])([BX])(\d+)", name)
                if not m:
                    s.sendall(err_resp(invoke, cmd, typ, 0x11)); continue
                area, kind, num = m.group(1), m.group(2), int(m.group(3))
                mem = MEM[area]
                if cmd == 0x54 and typ == 0x14:
                    size = struct.unpack_from("<H", rest, 0)[0]
                    if num + size > LIMIT.get(area, len(mem)):
                        with LOCK: STATS["rejected"] += 1
                        s.sendall(err_resp(invoke, cmd, typ, 0x11)); continue
                    with LOCK:
                        STATS["read"] += 1; STATS["reads"].append(f"{area}{num//2}x{size//2}")
                    data = bytes(mem[num:num + size])
                    s.sendall(resp(invoke, struct.pack("<HHHHHH", 0x55, typ, 0, 0, 1, size) + data))
                elif cmd == 0x58 and typ == 0x14:
                    size = struct.unpack_from("<H", rest, 0)[0]
                    if num + size > LIMIT.get(area, len(mem)):
                        s.sendall(err_resp(invoke, cmd, typ, 0x11)); continue
                    mem[num:num + size] = rest[2:2 + size]
                    with LOCK: STATS["write"] += 1
                    s.sendall(resp(invoke, struct.pack("<HHHHH", 0x59, typ, 0, 0, 1)))
                elif cmd == 0x58 and typ == 0x00 and kind == "X":
                    size = struct.unpack_from("<H", rest, 0)[0]
                    val = rest[2]
                    if val: mem[num // 8] |= (1 << (num % 8))
                    else:   mem[num // 8] &= ~(1 << (num % 8)) & 0xFF
                    with LOCK: STATS["bitwrite"] += 1
                    s.sendall(resp(invoke, struct.pack("<HHHHH", 0x59, typ, 0, 0, 1)))
                else:
                    s.sendall(err_resp(invoke, cmd, typ, 0x11))
        except (EOFError, ConnectionError):
            pass

class Ctl(socketserver.BaseRequestHandler):
    def handle(self):
        line = self.request.recv(100).decode().strip()
        if line == "RESET":
            with LOCK:
                for k in STATS: STATS[k] = [] if k == "reads" else 0
            self.request.sendall(b"ok")
        elif line.startswith("SETW "):   # SETW D 11153 33797
            _, a, w, v = line.split()
            struct.pack_into("<H", MEM[a], int(w) * 2, int(v)); self.request.sendall(b"ok")
        elif line.startswith("GETW "):
            _, a, w = line.split()
            self.request.sendall(str(struct.unpack_from("<H", MEM[a], int(w) * 2)[0]).encode())
        else:
            with LOCK: self.request.sendall(json.dumps(STATS).encode())

class TS(socketserver.ThreadingTCPServer):
    allow_reuse_address = True; daemon_threads = True

threading.Thread(target=TS(("127.0.0.1", PORT + 1), Ctl).serve_forever, daemon=True).start()
print(f"lssim on {PORT}", flush=True)
TS(("127.0.0.1", PORT), H).serve_forever()
