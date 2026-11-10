"""Accepts TCP connections and never answers (simulates a hung PLC). Test only."""
import socket, sys, threading
port = int(sys.argv[1]) if len(sys.argv) > 1 else 26000
srv = socket.socket(); srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
srv.bind(("127.0.0.1", port)); srv.listen(16)

def drain(c):
    try:
        while c.recv(4096):   # read requests, answer nothing; stop when the client closes
            pass
    except OSError:
        pass
    c.close()

while True:
    conn, _ = srv.accept()
    threading.Thread(target=drain, args=(conn,), daemon=True).start()
