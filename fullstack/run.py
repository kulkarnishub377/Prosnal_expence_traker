"""Start the Hishob server:  python run.py [--host 127.0.0.1] [--port 8000]"""
import argparse
import os

import uvicorn

if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8000)
    a = p.parse_args()
    # Host allow-list: loopback only unless you bind publicly (then any Host; set a PIN!).
    public = a.host in ("0.0.0.0", "::")
    os.environ.setdefault("HISHOB_ALLOWED_HOSTS", "*" if public else f"127.0.0.1,localhost,[::1],{a.host}")
    if public:
        print("WARNING: listening on all interfaces. Enable the PIN lock in Settings.")
    uvicorn.run("app.main:get_app", factory=True, host=a.host, port=a.port)
