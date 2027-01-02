# Runtime adapter ONLY. All V1.4 media algorithms remain in the byte-identical
# vendored source. No OS subprocesses in WASM: call same-worker FFmpeg core.
import os, sys, json, types
from jerung_wasm_host import run as wasm_run

class ReadMapping(bytes):
    def __enter__(self):
        return self
    def __exit__(self, *exc):
        return False

def map_read(fd, length, *, access):
    if access != 1 or length != 0:
        raise ValueError("Only read-only full file mapping supported in lab")
    position = os.lseek(fd, 0, os.SEEK_CUR)
    try:
        size = os.fstat(fd).st_size
        if size > 64 * 1024 * 1024:
            raise ValueError("WASM mapping budget exceeded")
        os.lseek(fd, 0, os.SEEK_SET)
        chunks=[]
        while True:
            part=os.read(fd, min(1024*1024, size))
            if not part:
                break
            chunks.append(part)
        return ReadMapping(b"".join(chunks))
    finally:
        os.lseek(fd, position, os.SEEK_SET)

# Python mmap is not guaranteed on Emscripten. The buffer semantics used by
# the parser are supported by this bounded read-only memory snapshot.
mapping = types.SimpleNamespace(mmap=map_read, ACCESS_READ=1)
try:
    import mmap
except ImportError:
    sys.modules["mmap"] = mapping

sys.path.insert(0, "/engine")
import new_jerung, mp4_core, shared_audio, video_normalization
for module in (new_jerung,mp4_core,shared_audio,video_normalization):
    module.mmap = mapping

def command(args):
    result=wasm_run(json.dumps(args))
    return bytes(result.to_py())

mp4_core.run=command
