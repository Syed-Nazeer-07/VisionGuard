#!/usr/bin/env python3
"""Bounded manual probe: two media playlists, one segment per official stream.
Do not run in a loop. Temporary segment bytes are deleted after FFmpeg checks.
"""
import argparse
import concurrent.futures
import json
import re
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.parse import urljoin

SOURCES = {
    "ca-80-fremont": "https://wzmedia.dot.ca.gov/D4/W80_at_Fremont_St_Ofr.stream/playlist.m3u8",
    "ca-405-213th": "https://wzmedia.dot.ca.gov/D7/CCTV-337.stream/playlist.m3u8",
    "ca-5-empire": "https://wzmedia.dot.ca.gov/D7/CCTV-41.stream/playlist.m3u8",
    "ca-280-saratoga": "https://wzmedia.dot.ca.gov/D4/S280_at_Saratoga_Av_OR.stream/playlist.m3u8",
}


def fetch(url, ca_file):
    with tempfile.TemporaryDirectory() as directory:
        headers, body = Path(directory) / "headers", Path(directory) / "body"
        args = ["curl", "--fail", "--silent", "--show-error", "--location",
                "--max-time", "20", "--max-filesize", "5000000",
                "-H", "Origin: https://visionguard.syednazeerofficial2007.workers.dev",
                "-D", str(headers), "-o", str(body), url]
        if ca_file:
            args[1:1] = ["--cacert", ca_file]
        subprocess.run(args, check=True, capture_output=True)
        return body.read_bytes(), bool(re.search(r"(?im)^access-control-allow-origin:\s*\*\s*$", headers.read_text()))


def urls(playlist):
    return [line.strip() for line in playlist.splitlines() if line.strip() and not line.startswith("#")]


def sequence(playlist):
    match = re.search(r"(?m)^#EXT-X-MEDIA-SEQUENCE:(\d+)", playlist)
    if not match or "#EXT-X-ENDLIST" in playlist:
        raise ValueError("Not a progressing live media playlist")
    return int(match.group(1))


def probe(item, ca_file):
    name, master_url = item
    result = {"district": name, "url": master_url}
    try:
        master, master_cors = fetch(master_url, ca_file)
        master = master.decode()
        if not master.startswith("#EXTM3U"):
            raise ValueError("Not HLS")
        media_url = urljoin(master_url, urls(master)[0]) if "#EXT-X-STREAM-INF" in master else master_url
        media, media_cors = fetch(media_url, ca_file)
        media = media.decode()
        first = sequence(media)
        segment, segment_cors = fetch(urljoin(media_url, urls(media)[-1]), ca_file)
        # Iowa uses fragmented MP4. A media fragment needs the provider's
        # public initialization segment before ffprobe can decode it.
        init_match = re.search(r'#EXT-X-MAP:URI="([^"]+)"', media)
        if init_match:
            init, init_cors = fetch(urljoin(media_url, init_match.group(1)), ca_file)
            segment = init + segment
            segment_cors = segment_cors and init_cors
        with tempfile.NamedTemporaryFile(suffix=".mp4" if init_match else ".ts") as temp:
            temp.write(segment)
            temp.flush()
            info = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                                   "stream=codec_name,width,height", "-of", "json", temp.name],
                                  check=True, capture_output=True, text=True, timeout=15)
            subprocess.run(["ffmpeg", "-v", "error", "-i", temp.name, "-frames:v", "1", "-f", "null", "-"],
                           check=True, capture_output=True, timeout=15)
        time.sleep(8)
        later, _ = fetch(media_url, ca_file)
        second = sequence(later.decode())
        result.update(cors=master_cors and media_cors and segment_cors,
                      decoded=True, streams=json.loads(info.stdout).get("streams", []),
                      sequence=[first, second], advancing=second > first)
        result["pass"] = result["cors"] and result["advancing"] and bool(result["streams"])
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        result.update(error=str(error))
        result["pass"] = False
    print(json.dumps(result), flush=True)
    return result["pass"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ca-file", help="Optional trusted CA bundle for curl")
    args = parser.parse_args()
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
        passed = list(executor.map(lambda item: probe(item, args.ca_file), SOURCES.items()))
    raise SystemExit(0 if all(passed) else 1)


if __name__ == "__main__":
    main()
