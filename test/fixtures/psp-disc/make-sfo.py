"""Write a PARAM.SFO with the keys given on the command line.

The layout is the PSP's system file object as the PlayStation development
wiki documents it (psdevwiki.com, "PARAM.SFO"): a 20-byte header (`\\0PSF`,
version 1.1, the key table's offset, the data table's offset, the entry
count), one 16-byte index entry per key (key offset, data format, data length,
data maximum length, data offset), the NUL-terminated keys padded to four
bytes, then each value in a slot of its maximum length. Keys are sorted, as
the PSP's own files keep them.

    make-sfo.py OUT KEY=VALUE ...   (a value of digits is an int32)
"""

import struct
import sys

UTF8 = 0x0204
INT32 = 0x0404


def build(pairs):
    entries = []
    for key in sorted(pairs):
        value = pairs[key]
        if value.isdigit():
            data = struct.pack("<I", int(value))
            entries.append((key, INT32, data, 4))
        else:
            data = value.encode("utf-8") + b"\0"
            entries.append((key, UTF8, data, (len(data) + 3) & ~3))
    keys = b""
    key_offsets = []
    for key, *_ in entries:
        key_offsets.append(len(keys))
        keys += key.encode("ascii") + b"\0"
    keys += b"\0" * (-len(keys) % 4)
    key_table = 20 + 16 * len(entries)
    data_table = key_table + len(keys)
    index = b""
    data = b""
    for (key, fmt, value, size), key_offset in zip(entries, key_offsets):
        index += struct.pack("<HHIII", key_offset, fmt, len(value), size, len(data))
        data += value + b"\0" * (size - len(value))
    header = b"\0PSF" + struct.pack("<IIII", 0x0101, key_table, data_table, len(entries))
    return header + index + keys + data


if __name__ == "__main__":
    pairs = dict(arg.split("=", 1) for arg in sys.argv[2:])
    with open(sys.argv[1], "wb") as out:
        out.write(build(pairs))
