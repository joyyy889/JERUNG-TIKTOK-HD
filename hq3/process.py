"""Dispatch immutable upstream algorithms using only local files."""
import importlib
import json
import shutil
import sys
from pathlib import Path

method, src, dst, raw_options = sys.argv[1:]
options = json.loads(raw_options)
vendor = Path(__file__).parent / "vendor"
sys.path.insert(0, str(vendor / "tk"))


class StageLog:
    def info(self, message, *args, **kwargs):
        print(message, flush=True)

    warning = success = error = step = dim = info


def main():
    if method in {"trace", "trace-bitrate", "bitrate", "stealth", "shadow"}:
        from tk_optimize import method_patch, method_stream, workflow
        from tk_optimize.config import Config, DeliveryConfig
        from tk_optimize.ffmpeg import FFmpegRunner
        log = StageLog()
        if method in {"bitrate", "trace-bitrate"}:
            profile = DeliveryConfig(crf=options["crf"], preset=options["preset"],
                                     target_mbps=options["mbps"], maxrate_mbps=options["mbps"],
                                     bufsize_mbps=options["mbps"])
        if method in {"trace", "trace-bitrate"}:
            delivery = method == "trace-bitrate"
            config = Config(optimize_bitrate=delivery, delivery=profile if delivery else None)
            workflow.process_file(src, dst, config=config, confirm=lambda *_: True, log=log.info)
        elif method == "bitrate":
            from tk_optimize.preprocess import delivery_encode, verify_delivery
            runner = FFmpegRunner()
            print("Delivery encode", flush=True)
            props = delivery_encode(runner, src, dst, profile.encode_config(),
                                    profile.maxrate_mbps, profile.bufsize_mbps)
            verify_delivery(runner, dst, props)
        elif method == "stealth":
            method_stream.run(src, dst, audio_bitrate=options["audioBitrate"], log=log)
        else:
            method_patch.run(src, dst, video_bitrate=options["videoBitrate"],
                             audio_bitrate=options["audioBitrate"], fps=options["fps"], log=log)
    elif method == "silent-tail":
        from vendor.oqm import silent_tail
        silent_tail.patch(src, dst)
        ok, details = silent_tail.audio_tail_check(src, dst)
        if not ok:
            raise ValueError(details)
    elif method == "ut0ku":
        from vendor.ut0ku.patch import patch
        Path(dst).write_bytes(patch(bytearray(Path(src).read_bytes()), options["fps"]))
    elif method == "luis":
        from vendor.luis.patcher import patch_mp4
        patch_mp4(src, dst, scale_factor=options.get("scale"))
        if Path(src).read_bytes() == Path(dst).read_bytes():
            raise ValueError("The upstream patch did not change any timing headers")
    else:
        package = "buwryme" if method == "dummy-audio" else "tikutils"
        module = importlib.import_module(f"vendor.{package}.tiktok_lossless_patch")
        # Freeze repository defaults instead of fetching an unpinned configuration.
        module._PATCHER_CONFIG = module._builtin_patcher_defaults()
        mode = "obx" if method == "dummy-audio" else method.removeprefix("tikutils-")
        config = module.get_config({"re_encode": False})
        config["method"] = mode
        if mode in {"encode", "remux"}:
            if Path(src).suffix != ".mov":
                raise ValueError("This upstream preprocessing path is used for MOV sources")
            ok = (module.encode_for_tiktok(src, dst, options["crf"], options["codec"])
                  if mode == "encode" else module.remux_for_tiktok(src, dst))
            if not ok or not module.patch_mp4(dst, {**config, "method": "obx"}, src):
                raise ValueError("Upstream preprocessing or OBX patch failed")
            return
        if mode == "legacy":
            config.update(options)
        shutil.copyfile(src, dst)
        if not module.patch_mp4(dst, config, src):
            raise RuntimeError("Upstream MP4 patch failed")


if __name__ == "__main__":
    main()
