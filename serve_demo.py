"""Serve the browser demo, including byte ranges for seeking in local tracks."""

import argparse
import os
import re
from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class DemoHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        request = self.headers.get("Range", "")
        bounds = re.fullmatch(r"bytes=([0-9]{0,20})-([0-9]{0,20})", request)
        path = Path(self.translate_path(self.path))
        if not bounds or not any(bounds.groups()) or path.suffix.lower() != ".wav":
            super().do_GET()
            return

        try:
            audio = path.open("rb")
        except OSError:
            super().do_GET()
            return

        with audio:
            size = os.fstat(audio.fileno()).st_size
            first, last = bounds.groups()
            if first:
                start = int(first)
                end = min(int(last), size - 1) if last else size - 1
            else:
                start = max(0, size - int(last))
                end = size - 1

            if start > end:
                self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return

            remaining = end - start + 1
            self.send_response(HTTPStatus.PARTIAL_CONTENT)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            self.send_header("Content-Length", str(remaining))
            self.end_headers()
            audio.seek(start)
            try:
                while remaining:
                    block = audio.read(min(remaining, 64 * 1024))
                    if not block:
                        break
                    self.wfile.write(block)
                    remaining -= len(block)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                # A new seek or track selection can cancel the previous request.
                pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8766)
    args = parser.parse_args()
    handler = partial(DemoHandler, directory=Path(__file__).resolve().parent)
    with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
        print(f"http://127.0.0.1:{server.server_port}/", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
