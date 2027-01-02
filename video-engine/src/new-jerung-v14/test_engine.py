#!/usr/bin/env python3
"""Small standalone unit checks; media end-to-end evidence is in reports/."""
import struct, tempfile, unittest
from pathlib import Path
import mp4_core as n
import shared_audio as s
import new_jerung as e

class TestEngine(unittest.TestCase):
    def test_metadata(self):
        m=n.one(n.children(e.metadata_udta()),b"meta")
        children=n.children(m,4)
        self.assertEqual([k for k,v in children],[b"hdlr",b"keys",b"ilst"])
        vals=n.children(n.one(children,b"ilst"))
        self.assertEqual(n.one(n.children(vals[0][1]),b"data")[8:],b"1")
        self.assertEqual(n.one(n.children(vals[1][1]),b"data")[8:],b" "*13)
    def test_esid_and_config(self):
        asc=bytes.fromhex("119056e500")
        cfg=b"\x40\x15"+bytes(11)+s.desc(5,asc)
        es=bytes(4)+s.desc(3,b"\x00\x01\x00"+s.desc(4,cfg)+s.desc(6,b"\x02"))
        entry=bytes(28)+s.pack_box(b"esds",es)
        new=e.set_esds(entry,e.SIDE_PCE,e.REF_PCE_MAX,e.REF_PCE_AVG)
        raw=n.one(n.children(new,28),b"esds")
        root=n.descriptor_list(raw[4:])[0][1]
        self.assertEqual(root[:3],b"\x00\x02\x00")
        dc=n.descriptor_list(root[3:])[0][1]
        self.assertEqual(n.descriptor_list(dc[13:])[0][1],e.SIDE_PCE)
        self.assertEqual(struct.unpack(">II",dc[5:13]),(259228,240066))
    def test_local_tail(self):
        with tempfile.TemporaryDirectory() as x:
            a,b=e.generate_tail(Path(x))
            self.assertEqual(len(a),18)
            self.assertEqual(list(map(len,a)),[23]+[6]*17)
            self.assertTrue(all(v==b for v in a[1:]))
if __name__=="__main__":unittest.main()
