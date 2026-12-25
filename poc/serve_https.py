#!/usr/bin/env python3
"""
Local HTTPS static server for testing LottoHelper Phase 0 PoC on Android phones over Wi-Fi.
Android Chrome requires HTTPS to grant camera access (getUserMedia).
"""
import http.server
import os
import socket
import ssl
import subprocess
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8443
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CERT_FILE = os.path.join(BASE_DIR, ".dev_cert.pem")
KEY_FILE = os.path.join(BASE_DIR, ".dev_key.pem")


def get_lan_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


def ensure_cert(ip: str) -> None:
    if os.path.exists(CERT_FILE) and os.path.exists(KEY_FILE):
        return
    print("🔐 產生本機測試用自簽 HTTPS 憑證...")
    subprocess.run(
        [
            "openssl", "req", "-x509", "-newkey", "rsa:2048",
            "-keyout", KEY_FILE,
            "-out", CERT_FILE,
            "-days", "365",
            "-nodes",
            "-subj", f"/CN={ip}",
            "-addext", f"subjectAltName=IP:{ip},IP:127.0.0.1,DNS:localhost",
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def main() -> None:
    ip = get_lan_ip()
    ensure_cert(ip)
    os.chdir(BASE_DIR)

    handler = http.server.SimpleHTTPRequestHandler
    httpd = http.server.HTTPServer(("0.0.0.0", PORT), handler)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(certfile=CERT_FILE, keyfile=KEY_FILE)
    httpd.socket = ctx.wrap_socket(httpd.socket, server_side=True)

    print("=" * 56)
    print("🚀 LottoHelper Phase 0 掃條碼實測伺服器已啟動！")
    print(f"📱 請用 Android 手機 Chrome（連同一個 Wi-Fi）開啟：")
    print(f"   https://{ip}:{PORT}")
    print("ℹ️  首次開啟看到「連線不是私人連線」時：")
    print("   點「進階」→「繼續前往網站」即可使用相機掃描。")
    print("⏹  按 Ctrl+C 停止伺服器")
    print("=" * 56)

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止伺服器。")


if __name__ == "__main__":
    main()
