#!/usr/bin/env python3
"""
Local HTTPS static server for testing LottoHelper Phase 1 PWA (app/dist) on phones over Wi-Fi.
Mobile browsers require HTTPS to grant camera access (getUserMedia).
"""
import http.server
import os
import socket
import ssl
import subprocess
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8444
APP_DIR = os.path.dirname(os.path.abspath(__file__))
DIST_DIR = os.path.join(APP_DIR, "dist")
CERT_FILE = os.path.join(APP_DIR, ".dev_cert.pem")
KEY_FILE = os.path.join(APP_DIR, ".dev_key.pem")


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
    if not os.path.isdir(DIST_DIR):
        print("❌ 找不到 app/dist 目錄，請先於 app/ 執行 npm run build")
        sys.exit(1)

    ip = get_lan_ip()
    ensure_cert(ip)
    os.chdir(DIST_DIR)

    handler = http.server.SimpleHTTPRequestHandler
    httpd = http.server.HTTPServer(("0.0.0.0", PORT), handler)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(certfile=CERT_FILE, keyfile=KEY_FILE)
    httpd.socket = ctx.wrap_socket(httpd.socket, server_side=True)

    print("=" * 60)
    print("🚀 LottoHelper Phase 1 MVP 本機 HTTPS 伺服器已啟動！")
    print("📱 請用手機瀏覽器（連同一個 Wi-Fi）開啟：")
    print(f"   https://{ip}:{PORT}")
    print("💻 或於本機瀏覽器開啟：")
    print(f"   https://localhost:{PORT}")
    print("ℹ️  首次看到自簽憑證提示時，點「進階」→「繼續前往網站」即可使用相機。")
    print("⏹  按 Ctrl+C 停止伺服器")
    print("=" * 60)

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止伺服器。")


if __name__ == "__main__":
    main()
