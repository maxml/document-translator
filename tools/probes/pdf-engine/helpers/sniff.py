#!/usr/bin/env python3
import json
import signal
import socket
import time

stopping = False
observations = {}


def stop(_signum, _frame):
    global stopping
    stopping = True


def add(kind, **fields):
    key = (kind, tuple(sorted(fields.items())))
    if key in observations:
        observations[key]["count"] += 1
    else:
        observations[key] = {
            "kind": kind, "first_t": round(time.time(), 3), "count": 1, **fields
        }


def tls_name(data):
    try:
        if data[0] != 0x16 or data[5] != 0x01:
            return None
        i = 9 + 2 + 32
        i += 1 + data[i]
        i += 2 + int.from_bytes(data[i:i + 2], "big")
        i += 1 + data[i]
        ext_len = int.from_bytes(data[i:i + 2], "big")
        i += 2
        end = i + ext_len
        while i + 4 <= end:
            kind = int.from_bytes(data[i:i + 2], "big")
            size = int.from_bytes(data[i + 2:i + 4], "big")
            if i + 4 + size > end:
                return None
            if kind == 0:
                name_len = int.from_bytes(data[i + 7:i + 9], "big")
                if i + 9 + name_len > i + 4 + size:
                    return None
                return data[i + 9:i + 9 + name_len].decode("ascii")
            i += 4 + size
        return None
    except Exception:
        return None


def dns_question(data):
    try:
        i, labels = 12, []
        while True:
            length = data[i]
            if length == 0:
                i += 1
                break
            if length & 0xC0:
                i += 2
                break
            i += 1
            labels.append(data[i:i + length].decode("ascii"))
            i += length
        return ".".join(labels), int.from_bytes(data[i:i + 2], "big")
    except Exception:
        return None


def inspect(frame):
    if len(frame) < 14:
        return
    ethertype = int.from_bytes(frame[12:14], "big")
    if ethertype == 0x0800:
        if len(frame) < 34:
            return
        ihl = (frame[14] & 0x0F) * 4
        if ihl < 20 or len(frame) < 14 + ihl:
            return
        proto = frame[23]
        dst = socket.inet_ntoa(frame[30:34])
        data = frame[14 + ihl:]
    elif ethertype == 0x86DD:
        if len(frame) < 54:
            return
        proto = frame[20]
        dst = socket.inet_ntop(socket.AF_INET6, frame[38:54])
        data = frame[54:]
    else:
        return
    if proto == 6:
        if len(data) < 20:
            return
        port, flags = int.from_bytes(data[2:4], "big"), data[13]
        if flags & 0x02 and not flags & 0x10:
            add("tcp", dst=dst, port=port)
        offset = (data[12] >> 4) * 4
        if offset >= 20 and len(data) > offset:
            host = tls_name(data[offset:])
            if host:
                add("sni", host=host, dst=dst, port=port)
    elif proto == 17:
        if len(data) < 8:
            return
        port = int.from_bytes(data[2:4], "big")
        payload = data[8:]
        if (port == 53 or dst == "127.0.0.11") and len(payload) > 12:
            question = dns_question(payload)
            if question is not None:
                add("dns", qname=question[0], qtype=question[1], server=dst)
                return
        if dst.startswith("127."):
            add("loopback-udp", dst=dst)
        else:
            add("udp", dst=dst, port=port)
    else:
        add("other", proto=proto, dst=dst)


signal.signal(signal.SIGTERM, stop)
signal.signal(signal.SIGINT, stop)
sock = socket.socket(socket.AF_PACKET, socket.SOCK_RAW, socket.htons(3))
sock.settimeout(0.5)
print("sniffer ready", flush=True)
try:
    while not stopping:
        try:
            frame, addr = sock.recvfrom(65535)
        except socket.timeout:
            continue
        if len(addr) > 2 and addr[2] == 4:
            inspect(frame)
finally:
    sock.close()
for entry in observations.values():
    print("CAPTURE " + json.dumps(entry))
print("sniffer done %d entries" % len(observations))
