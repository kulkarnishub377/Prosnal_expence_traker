#!/usr/bin/env python3
"""
Local zero-dependency HTTP server for Personal Ledger (PWA & mobile testing).
Usage:
    python tools/serve.py
    python tools/serve.py --port 8080 --host 0.0.0.0
"""

import argparse
import http.server
import mimetypes
import os
import socket
import socketserver
import sys

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")


class LedgerHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT_DIR, **kwargs)

    def end_headers(self):
        # Keep development / PWA service worker updates fresh
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


def get_lan_ip() -> str:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Serve Personal Ledger locally")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (use 0.0.0.0 for LAN)")
    parser.add_argument("--port", type=int, default=8080, help="Port number (default: 8080)")
    args = parser.parse_args()

    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer((args.host, args.port), LedgerHandler) as httpd:
        print(f"Serving Personal Ledger from: {ROOT_DIR}")
        print(f"  Desktop URL:    http://127.0.0.1:{args.port}/index.html")
        print(f"  Self-Test URL:  http://127.0.0.1:{args.port}/tests/self-test.html")
        if args.host == "0.0.0.0":
            print(f"  LAN Mobile URL: http://{get_lan_ip()}:{args.port}/index.html")
            print("  Note: For full Android/iOS PWA install, serve via HTTPS (e.g. GitHub Pages) or ADB reverse.")
        print("Press Ctrl+C to stop.")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nStopped.")
            sys.exit(0)


if __name__ == "__main__":
    main()
