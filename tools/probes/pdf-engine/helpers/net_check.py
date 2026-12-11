#!/usr/bin/env python3
"""Container network probe: DNS and TCP reachability checks."""
import socket

socket.setdefaulttimeout(6)


def check(label, fn):
    try:
        fn()
    except Exception as exc:
        print(f"{label}: FAIL {type(exc).__name__}: {exc}")
    else:
        print(f"{label}: OK")


def tcp(host, port):
    socket.create_connection((host, port)).close()


CHECKS = [
    ("dns example.com", lambda: socket.gethostbyname("example.com")),
    ("dns huggingface.co", lambda: socket.gethostbyname("huggingface.co")),
    ("dns lt", lambda: socket.gethostbyname("lt")),
    ("tcp 1.1.1.1:443", lambda: tcp("1.1.1.1", 443)),
    ("tcp 8.8.8.8:53", lambda: tcp("8.8.8.8", 53)),
    ("tcp lt:5000", lambda: tcp("lt", 5000)),
]


if __name__ == "__main__":
    for label, fn in CHECKS:
        check(label, fn)
