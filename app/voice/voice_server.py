"""Live voice typing engine for the Claude Code app.

Talks JSON lines over stdin/stdout:
  in : {"cmd":"start"} {"cmd":"stop"} {"cmd":"quit"}
  out: {"type":"ready","device":...,"model":...}  {"type":"listening"}
       {"type":"partial","text":...}   words so far in the current phrase (changes as you talk)
       {"type":"final","text":...}     a finished phrase (after you pause)  {"type":"stopped"}
       {"type":"level","v":0..1}       mic level for the button animation   {"type":"error","msg":...}

Engine: faster-whisper (CTranslate2) + Silero VAD (bundled with faster-whisper).
GPU (CUDA) when available, CPU otherwise. Test without a mic: voice_server.py --file some.wav
"""
import os, sys, json, glob, site, time, threading, queue

def emit(**o):
    sys.stdout.write(json.dumps(o) + "\n"); sys.stdout.flush()

# CUDA runtime DLLs shipped as pip wheels (nvidia-cublas-cu12 / nvidia-cudnn-cu12)
for root in [site.getusersitepackages(), *site.getsitepackages()]:
    for d in glob.glob(os.path.join(root, "nvidia", "*", "bin")):
        try: os.add_dll_directory(d)
        except Exception: pass
        os.environ["PATH"] = d + os.pathsep + os.environ.get("PATH", "")

try:
    import numpy as np
    from faster_whisper import WhisperModel
    from faster_whisper.vad import get_speech_timestamps, VadOptions
except Exception as e:
    emit(type="error", msg="Voice typing needs Python packages: pip install faster-whisper sounddevice numpy (" + str(e) + ")")
    sys.exit(1)

SR = 16000
TICK = 0.25          # seconds between live updates
END_SIL = 0.7        # pause that ends a phrase
MAX_PHRASE = 25.0    # force a final after this long
PROMPT = "Claude, Claude Code, GitHub, terminal, Python, PowerShell, Roblox, Opus, Sonnet."

def load_model():
    tries = [("distil-large-v3", "cuda", "float16"), ("small.en", "cuda", "float16"),
             ("small.en", "cpu", "int8"), ("base.en", "cpu", "int8")]
    for name, dev, ct in tries:
        try:
            m = WhisperModel(name, device=dev, compute_type=ct)
            m.transcribe(np.zeros(SR // 2, np.float32), language="en")   # warm up kernels
            return m, f"{name} ({dev})"
        except Exception:
            continue
    raise RuntimeError("no speech model could be loaded")

def pick_mic():
    import sounddevice as sd
    devs = sd.query_devices()
    try: hostapis = sd.query_hostapis()
    except Exception: hostapis = []
    def ok(i, d):
        n = d["name"].lower()
        return d["max_input_channels"] > 0 and "voicemod" not in n and "stereo mix" not in n
    # prefer the Corsair / headset mic on the MME host API (index order), else default input
    for pref in ("corsair", "headset"):
        for i, d in enumerate(devs):
            if ok(i, d) and pref in d["name"].lower():
                return i, d["name"]
    try:
        i = sd.default.device[0]
        return i, devs[i]["name"]
    except Exception:
        return None, "default"

class Dictation:
    def __init__(self, model):
        self.model = model
        self.vad = VadOptions(min_silence_duration_ms=300, speech_pad_ms=150)
        self.on = False
        self.lock = threading.Lock()
        self.buf = np.zeros(0, np.float32)
        self.last_partial = ""

    def norm(self, a):
        p = float(np.max(np.abs(a))) if len(a) else 0.0
        return (a / p * 0.9).astype(np.float32) if p > 1e-4 else a

    def transcribe(self, a, final):
        segs, _ = self.model.transcribe(self.norm(a), language="en", beam_size=5 if final else 1,
                                        condition_on_previous_text=False, initial_prompt=PROMPT,
                                        without_timestamps=True, vad_filter=False)
        return " ".join(s.text.strip() for s in segs).strip()

    def feed(self, chunk):
        with self.lock:
            self.buf = np.concatenate([self.buf, chunk])

    def step(self, force_final=False):
        with self.lock:
            a = self.buf.copy()
        if len(a) < SR * 0.3:
            return
        pk = float(np.max(np.abs(a)))
        g = min(30.0, 0.5 / pk) if pk > 1e-5 else 1.0   # quiet mics: boost before voice detection
        speech = get_speech_timestamps((a * g).astype(np.float32), self.vad)
        if not speech:
            # nothing said: keep only the last second so the buffer never grows
            with self.lock:
                if len(self.buf) > SR * 1.5: self.buf = self.buf[-SR:]
            return
        dur = len(a) / SR
        last_end = speech[-1]["end"] / SR
        ended = (dur - last_end) >= END_SIL or dur >= MAX_PHRASE or force_final
        if ended:
            text = self.transcribe(a[: min(len(a), speech[-1]["end"] + int(SR * 0.2))], final=True)
            with self.lock:
                self.buf = self.buf[len(a):]          # keep audio that arrived meanwhile
            self.last_partial = ""
            if text: emit(type="final", text=text)
            else: emit(type="partial", text="")
        else:
            text = self.transcribe(a, final=False)
            if text and text != self.last_partial:
                self.last_partial = text
                emit(type="partial", text=text)

def run_mic(dic):
    import sounddevice as sd
    dev, dev_name = pick_mic()
    stop_evt = threading.Event()
    levels = {"t": 0.0}

    def cb(indata, frames, t, status):
        if not dic.on: return
        x = indata[:, 0].copy()
        dic.feed(x)
        now = time.time()
        if now - levels["t"] > 0.08:
            levels["t"] = now
            emit(type="level", v=min(1.0, float(np.sqrt(np.mean(x ** 2))) * 70))

    stream = sd.InputStream(samplerate=SR, channels=1, dtype="float32", device=dev, blocksize=int(SR * 0.05), callback=cb)
    return stream, dev_name

def main():
    file_mode = "--file" in sys.argv
    try:
        model, mname = load_model()
    except Exception as e:
        emit(type="error", msg=str(e)); return
    dic = Dictation(model)

    if file_mode:   # feed a wav file in real time, as if spoken
        import wave
        path = sys.argv[sys.argv.index("--file") + 1]
        with wave.open(path, "rb") as wf:
            sr = wf.getframerate(); raw = wf.readframes(wf.getnframes())
        a = np.frombuffer(raw, np.int16).astype(np.float32) / 32768
        if sr != SR: a = a[(np.arange(int(len(a) * SR / sr)) * sr / SR).astype(int)]
        a = np.concatenate([a, np.zeros(SR, np.float32)])
        emit(type="ready", device="file", model=mname); dic.on = True
        t0 = time.time(); fed = 0; blk = int(SR * 0.05); next_tick = t0 + TICK
        while fed < len(a):
            dic.feed(a[fed:fed + blk]); fed += blk
            time.sleep(blk / SR)
            if time.time() >= next_tick:
                dic.step(); next_tick = time.time() + TICK
        dic.step(force_final=True); emit(type="stopped"); return

    stream, dev_name = None, ""
    try:
        stream, dev_name = run_mic(dic)
        stream.start()
    except Exception as e:
        emit(type="error", msg="Microphone error: " + str(e)); return
    emit(type="ready", device=dev_name, model=mname)

    cmds = queue.Queue()
    def reader():
        for line in sys.stdin:
            try: cmds.put(json.loads(line))
            except Exception: pass
        cmds.put({"cmd": "quit"})
    threading.Thread(target=reader, daemon=True).start()

    idle_since = time.time()
    while True:
        try:
            c = cmds.get(timeout=TICK)
            cmd = c.get("cmd")
            if cmd == "start":
                with dic.lock: dic.buf = np.zeros(0, np.float32)
                dic.last_partial = ""; dic.on = True; emit(type="listening")
            elif cmd == "stop":
                dic.on = False
                try: dic.step(force_final=True)
                except Exception as e: emit(type="error", msg=str(e))
                with dic.lock: dic.buf = np.zeros(0, np.float32)
                emit(type="stopped"); idle_since = time.time()
            elif cmd == "quit":
                break
        except queue.Empty:
            pass
        if dic.on:
            try: dic.step()
            except Exception as e: emit(type="error", msg=str(e))
        elif time.time() - idle_since > 15 * 60:   # free the GPU after 15 idle minutes
            break
    try: stream.stop(); stream.close()
    except Exception: pass

if __name__ == "__main__":
    main()
