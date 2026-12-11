#!/usr/bin/env python3
import socket
import time

socket.setdefaulttimeout(6)


def check(label, fn):
    start = time.monotonic()
    try:
        result = fn()
        print("%s: OK %s (%.1fs)" % (label, result, time.monotonic() - start))
    except Exception as exc:
        print("%s: FAIL %s: %s (%.1fs)" %
              (label, type(exc).__name__, exc, time.monotonic() - start))


def connect(host, port):
    with socket.create_connection((host, port)):
        return "connected"


check("dns example.com", lambda: socket.gethostbyname("example.com"))
check("dns huggingface.co", lambda: socket.gethostbyname("huggingface.co"))
check("dns lt", lambda: socket.gethostbyname("lt"))
check("tcp 1.1.1.1:443", lambda: connect("1.1.1.1", 443))
check("tcp 8.8.8.8:53", lambda: connect("8.8.8.8", 53))
check("tcp lt:5000", lambda: connect("lt", 5000))
