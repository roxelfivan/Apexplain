#!/usr/bin/env python3
"""
Apexplain Drama 3 (MLX) helper for Apple Silicon.

Modes:
  worker  — JSON lines on stdin → write WAV paths on stdout (model stays loaded)
  serve   — HTTP /health + /v1/audio/speech compatible with Apexplain's Drama client

Requires: pip install -U "mlx-audio>=0.6.2"  (Python 3.10–3.12 recommended)
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse


def eprint(*args):
    print(*args, file=sys.stderr, flush=True)


def load_tts_model(model_path: str):
    from mlx_audio.tts.utils import load_model

    eprint(f"loading MLX Drama from {model_path} …")
    model = load_model(model_path)
    eprint("model ready")
    return model


def synthesize(
    model,
    text: str,
    out_path: str,
    *,
    language: str | None = None,
    ref_audio: str | None = None,
    ref_text: str | None = None,
) -> dict:
    import numpy as np
    import soundfile as sf

    text = (text or "").strip()
    if not text:
        raise ValueError("empty text")

    kwargs = {"text": text, "stream": False}
    language = (language or "").strip() or None
    if language:
        # Fish / Drama APIs accept language; ignore if this mlx-audio build rejects it.
        kwargs["language"] = language
    ref_audio = (ref_audio or "").strip() or None
    ref_text = (ref_text or "").strip() or None
    if ref_audio:
        if not Path(ref_audio).is_file():
            raise FileNotFoundError(f"ref_audio missing: {ref_audio}")
        kwargs["ref_audio"] = ref_audio
        if ref_text:
            kwargs["ref_text"] = ref_text
        else:
            raise ValueError("ref_text is required when ref_audio is set")

    chunks = []
    sample_rate = 44100
    try:
        gen = model.generate(**kwargs)
    except TypeError:
        kwargs.pop("language", None)
        gen = model.generate(**kwargs)
    for result in gen:
        audio = getattr(result, "audio", None)
        if audio is None:
            continue
        arr = np.asarray(audio, dtype=np.float32).reshape(-1)
        chunks.append(arr)
        sr = getattr(result, "sample_rate", None) or getattr(result, "sampling_rate", None)
        if sr:
            sample_rate = int(sr)

    if not chunks:
        raise RuntimeError("mlx-audio returned no audio")

    audio = np.concatenate(chunks)
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(out), audio, sample_rate)
    return {
        "ok": True,
        "out": str(out),
        "sample_rate": sample_rate,
        "samples": int(audio.shape[0]),
        "cloned": bool(ref_audio),
    }


def run_worker(model_path: str):
    model = load_tts_model(model_path)
    print(json.dumps({"ok": True, "event": "ready", "model": model_path}), flush=True)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError as e:
            print(json.dumps({"ok": False, "error": f"bad json: {e}"}), flush=True)
            continue
        if req.get("cmd") in ("quit", "exit", "close"):
            print(json.dumps({"ok": True, "event": "bye"}), flush=True)
            break
        req_id = req.get("id")
        try:
            out = req.get("out")
            if not out:
                fd, out = tempfile.mkstemp(suffix=".wav", prefix="apexplain-drama-")
                os.close(fd)
            result = synthesize(
                model,
                req.get("text") or "",
                out,
                language=req.get("language"),
                ref_audio=req.get("ref_audio") or req.get("refAudio"),
                ref_text=req.get("ref_text") or req.get("refText"),
            )
            result["id"] = req_id
            print(json.dumps(result), flush=True)
        except Exception as e:
            print(
                json.dumps(
                    {
                        "ok": False,
                        "id": req_id,
                        "error": str(e),
                        "trace": traceback.format_exc()[-800:],
                    }
                ),
                flush=True,
            )


def make_handler(model, model_path: str):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            eprint("%s - " % self.address_string() + fmt % args)

        def _send(self, code: int, body: bytes, content_type: str):
            self.send_response(code)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            path = urlparse(self.path).path
            if path in ("/health", "/v1/health"):
                payload = json.dumps({"ok": True, "model": model_path, "engine": "mlx"}).encode()
                self._send(200, payload, "application/json")
                return
            self._send(404, b'{"ok":false,"error":"not found"}', "application/json")

        def do_POST(self):
            path = urlparse(self.path).path
            if path != "/v1/audio/speech":
                self._send(404, b'{"ok":false,"error":"not found"}', "application/json")
                return
            length = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(length) if length else b"{}"
            try:
                body = json.loads(raw.decode("utf-8") or "{}")
            except json.JSONDecodeError:
                self._send(400, b'{"ok":false,"error":"invalid json"}', "application/json")
                return
            text = body.get("input") or body.get("text") or ""
            language = body.get("language")
            ref_audio = body.get("ref_audio") or body.get("refAudio")
            ref_text = body.get("ref_text") or body.get("refText")
            try:
                fd, out = tempfile.mkstemp(suffix=".wav", prefix="apexplain-drama-http-")
                os.close(fd)
                synthesize(
                    model,
                    text,
                    out,
                    language=language,
                    ref_audio=ref_audio,
                    ref_text=ref_text,
                )
                data = Path(out).read_bytes()
                try:
                    os.unlink(out)
                except OSError:
                    pass
                self._send(200, data, "audio/wav")
            except Exception as e:
                err = json.dumps({"ok": False, "error": str(e)}).encode()
                self._send(500, err, "application/json")

    return Handler


def run_serve(model_path: str, host: str, port: int):
    model = load_tts_model(model_path)
    handler = make_handler(model, model_path)
    server = ThreadingHTTPServer((host, port), handler)
    eprint(f"serving Drama MLX on http://{host}:{port}  (POST /v1/audio/speech)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        eprint("shutting down")
    finally:
        server.server_close()


def main():
    p = argparse.ArgumentParser(description="Apexplain Drama 3 MLX TTS")
    p.add_argument("--model-path", required=True, help="Local HF snapshot directory")
    p.add_argument("--mode", choices=("worker", "serve"), default="worker")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8000)
    args = p.parse_args()
    model_path = str(Path(args.model_path).expanduser().resolve())
    if not Path(model_path).is_dir():
        eprint(f"model path missing: {model_path}")
        sys.exit(2)
    if args.mode == "serve":
        run_serve(model_path, args.host, args.port)
    else:
        run_worker(model_path)


if __name__ == "__main__":
    main()
