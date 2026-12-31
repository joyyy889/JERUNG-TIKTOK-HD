"""Reproducible CPU-only synthetic benchmark. Writes JSON to stdout; no TikTok API."""
import json, pathlib, re, subprocess, tempfile, sys

ROOT=pathlib.Path(__file__).resolve().parents[2]
CLI=ROOT/'video-engine/src/cli.js'
def cmd(args):
    result=subprocess.run(args,capture_output=True,text=True)
    if result.returncode:
        raise RuntimeError(f'{args[0]} failed: {result.stderr[-4000:]} {result.stdout[-1000:]}')
    return result
def video(file):
    return json.loads(cmd(['ffprobe','-v','error','-select_streams','v:0','-show_streams','-of','json',str(file)]).stdout)['streams'][0]

with tempfile.TemporaryDirectory(prefix='smart-codec-bench-') as tmp:
    tmp=pathlib.Path(tmp); rows=[]
    for codec in ['h264','hevc']:
        for width,height,fps in [(1920,1080,30),(2560,1440,30),(3840,2160,60)]:
            source=tmp/'source.mp4'
            enc=['-c:v','libx264','-crf','12','-preset','veryfast'] if codec=='h264' else ['-c:v','libx265','-crf','18','-preset','fast','-x265-params','pools=2:frame-threads=2']
            cmd(['ffmpeg','-v','error','-y','-f','lavfi','-i',f'testsrc2=size={width}x{height}:rate={fps}',
                  '-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','0.6',*enc,'-threads','2','-pix_fmt','yuv420p','-c:a','aac','-ac','2',str(source)])
            sv=video(source)
            for mode in ['original','optimized']:
                out=tmp/(mode+'.mp4')
                timer='import resource, subprocess, sys, time; t=time.monotonic(); rc=subprocess.call(sys.argv[1:]); r=resource.getrusage(resource.RUSAGE_CHILDREN); print(f"BENCH {time.monotonic()-t:.3f} {r.ru_utime:.3f} {r.ru_stime:.3f} {r.ru_maxrss}",file=sys.stderr); sys.exit(rc)'
                proc=cmd([sys.executable,'-c',timer,'node',str(CLI),str(source),str(out),'--codec-mode',mode])
                result=json.loads(proc.stdout)
                metrics=re.search(r'BENCH ([\d.]+) ([\d.]+) ([\d.]+) (\d+)',proc.stderr)
                wall,user,system,rss=map(float,metrics.groups())
                ov=video(out)
                ssim=cmd(['ffmpeg','-hide_banner','-threads','2','-i',str(source),'-threads','2','-i',str(out),
                    '-filter_complex_threads','2','-filter_complex','[0:v]settb=AVTB,setpts=PTS-STARTPTS[a];[1:v]settb=AVTB,setpts=PTS-STARTPTS[b];[a][b]ssim=shortest=1',
                    '-an','-f','null','-']).stderr
                row=dict(codec=codec,width=width,height=height,fps=fps,mode=mode,sourceBytes=source.stat().st_size,
                    outputBytes=out.stat().st_size,sourceBitrate=int(sv['bit_rate']),outputBitrate=int(ov['bit_rate']),
                    seconds=wall,cpuSeconds=round(user+system,2),maxRssKiB=int(rss),
                    ssim=float(re.search(r'All:([\d.]+)',ssim).group(1)),frames=int(ov['nb_frames']),
                    sourceFrames=int(sv['nb_frames']),reencoded=result['videoReencoded'],
                    strictDecode=result['integrity']['localDecodePassed'],formula=result['patch']['formulaVersion'])
                rows.append(row);print(json.dumps(row),flush=True)
                out.unlink()
            source.unlink()
