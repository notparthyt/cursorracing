import importlib.util, tempfile, unittest, zipfile, struct
from pathlib import Path
spec=importlib.util.spec_from_file_location("convert", Path(__file__).with_name("convert.py"))
c=importlib.util.module_from_spec(spec); spec.loader.exec_module(c)

class PipelineTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.root=Path(self.temp.name)
    def tearDown(self): self.temp.cleanup()
    def test_zip_and_traversal(self):
        z=self.root/"bike.pkz"
        with zipfile.ZipFile(z,"w") as f: f.writestr("bike/model.obj","v 0 0 0")
        self.assertEqual(c.unpack(z,self.root/"out")["files"],1)
        with zipfile.ZipFile(z,"w") as f: f.writestr("../escape","bad")
        with self.assertRaises(ValueError): c.unpack(z,self.root/"bad")
        self.assertFalse((self.root/"escape").exists())
    def test_unknown_pkz(self):
        p=self.root/"bike.pkz"; p.write_bytes(b"opaque")
        with self.assertRaises(ValueError): c.unpack(p,self.root/"out")
    def test_pnt_and_dds(self):
        header=bytearray(128); header[:4]=b"DDS "
        struct.pack_into("<7I",header,4,124,0,4,4,8,0,1)
        struct.pack_into("<4I",header,76,32,4,int.from_bytes(b"DXT1","little"),0)
        p=self.root/"paint.pnt"; p.write_bytes(b"PNT\0Example\0"+header+bytes(8))
        self.assertEqual(c.extract_pnt(p,self.root/"out")["extracted_dds"],1)
    def test_mesh(self):
        p=self.root/"mesh.obj"; p.write_text("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n")
        out=self.root/"mesh.glb"; c.convert_mesh(p,out)
        self.assertEqual(out.read_bytes()[:4],b"glTF")

if __name__ == "__main__": unittest.main()
