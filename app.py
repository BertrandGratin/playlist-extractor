"""Playlist Extractor: lists the title and link of every video in a YouTube playlist, with music info."""
import os
import re
import socket
import sys
import threading
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlencode, urlparse, parse_qs

import requests
from flask import Flask, Response, jsonify, request, send_file
from yt_dlp import YoutubeDL

from enrich import enrich, label_info, session
from titles import clean_title

UNAVAILABLE = re.compile(r"^\[(private|deleted|unavailable|removed)( video)?\]$", re.I)
from updater import VERSION, update_if_needed

app = Flask(__name__)
# Folder holding the bundled files (different when the app is packaged by PyInstaller).
BASE = Path(getattr(sys, "_MEIPASS", Path(__file__).parent))


def free_port(preferred=8765):
    """A free port (5000 is taken by AirPlay on Macs)."""
    for port in (preferred, 0):
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", port))
                return s.getsockname()[1]
            except OSError:
                continue


@app.get("/")
def index():
    return send_file(BASE / "index.html")


def _image_exists(url):
    """False for an image URL that answers an error (YouTube's grey "…" picture comes with a 404)."""
    if not url.startswith("http"):
        return True
    try:
        r = session.head(url, timeout=5, allow_redirects=True)
        if r.status_code == 405:  # HEAD not allowed: ask for the first bytes only
            r = session.get(url, timeout=5, stream=True); r.close()
        return r.status_code < 400
    except requests.RequestException:
        return True  # unknown: keep it, the page drops it if it doesn't load


@app.post("/api/playlist")
def playlist():
    url = (request.get_json(silent=True) or {}).get("url", "").strip()
    if not url:
        return jsonify(error="Paste a YouTube playlist link."), 400

    opts = {"extract_flat": "in_playlist", "quiet": True, "skip_download": True, "noplaylist": False}
    try:
        with YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)
    except Exception as exc:  # yt-dlp raises many kinds of errors
        msg = str(exc).replace("ERROR: ", "")
        return jsonify(error=f"Couldn't read this playlist: {msg}"), 400

    entries = info.get("entries") or []
    videos, hidden = [], 0
    for e in entries:
        if not e:
            continue
        vid = e.get("id")
        title = (e.get("title") or "").strip()
        # Unavailable videos (private, deleted, blocked in this country…) still appear in the playlist data, with
        # no title or a placeholder one, while YouTube hides them on the playlist page: skip them too.
        if not title or UNAVAILABLE.match(title) or e.get("availability") in ("private", "needs_auth", "subscriber_only"):
            hidden += 1
            continue
        name, tags = clean_title(title)
        videos.append({
            "title": title,   # original YouTube title (used to identify the song)
            "name": name,     # song name only: no "Artist - ", no "(Official Video)"…
            "tags": tags,     # the mentions removed from the title
            "url": f"https://www.youtube.com/watch?v={vid}" if vid else e.get("url"),
            "channel": e.get("channel") or e.get("uploader") or "",
            "duration": e.get("duration"),
        })

    if not videos and info.get("id") and not entries:
        return jsonify(error="This link doesn't look like a playlist."), 400

    # Playlist images (YouTube thumbnails), largest first, each picture once (YouTube lists the same picture
    # in several sizes: ".../vi/ID/hqdefault.jpg" and ".../vi/ID/maxresdefault.jpg", or "...=w544-h544" and "...=w226-h226").
    # Sizes that don't exist (often maxresdefault) answer "404" with a grey "…" picture: those are left out.
    cands = [t["url"] for t in sorted(info.get("thumbnails") or [], key=lambda t: -(t.get("width") or 0))
             if t.get("url") and "no_thumbnail" not in t["url"]]
    with ThreadPoolExecutor(8) as pool:
        ok = list(pool.map(_image_exists, cands[:12]))
    thumbs, seen = [], set()
    for url, exists in zip(cands, ok):
        if not exists:
            continue
        if "googleusercontent.com" in url or "ggpht.com" in url:
            key = url.split("=")[0]
        elif "ytimg.com/" in url:
            key = url.rsplit("/", 1)[0]
        else:
            key = url
        if key not in seen:
            seen.add(key)
            thumbs.append(url)
    if not thumbs:  # fall back on the first video's thumbnail, which always exists
        first = next((v["url"] for v in videos if "watch?v=" in v["url"]), None)
        if first:
            thumbs.append(f"https://i.ytimg.com/vi/{first.split('watch?v=')[1][:11]}/hqdefault.jpg")

    return jsonify(title=info.get("title") or "Playlist", count=len(videos), videos=videos, hidden=hidden,
                   owner=info.get("uploader") or info.get("channel") or "",
                   description=info.get("description") or "", thumbnails=thumbs[:4])


@app.get("/api/version")
def version():
    return jsonify(app="playlist-extractor", version=VERSION)


# Albums the page extracted for the zig-zag.fm userscript, collected by it (id chosen by the userscript).
ZIGZAG = {}


@app.route("/api/zz/<zz_id>", methods=["GET", "POST"])
def zigzag(zz_id):
    if not re.fullmatch(r"[\w-]{6,64}", zz_id):
        return jsonify(error="bad id"), 400
    if request.method == "POST":
        if len(ZIGZAG) > 50:
            ZIGZAG.clear()
        ZIGZAG[zz_id] = request.get_json(silent=True) or {}
        return jsonify(ok=True)
    if zz_id not in ZIGZAG:
        return jsonify(pending=True), 202
    return jsonify(ZIGZAG.pop(zz_id))


@app.post("/api/enrich")
def enrich_video():
    body = request.get_json(silent=True) or {}
    try:
        return jsonify(enrich(body.get("title", ""), body.get("channel", ""), body.get("url", ""), body.get("playlist", "")))
    except Exception as exc:
        return jsonify(found=False, error=str(exc))


@app.get("/api/label")
def label():
    try:
        return jsonify(label_info(request.args.get("name", "")))
    except Exception as exc:
        return jsonify(found=False, name=request.args.get("name", ""), error=str(exc))


IMAGE_HOSTS = ("dzcdn.net", "deezer.com", "theaudiodb.com", "wikimedia.org", "coverartarchive.org", "archive.org",
               "genius.com", "ytimg.com", "ggpht.com", "googleusercontent.com", "discogs.com", "bcbits.com", "bandcamp.com")


@app.get("/api/image")
def image():
    """Downloads an image (cover, artist photo) with a clean file name."""
    url = request.args.get("url", "")
    host = urlparse(url).hostname or ""
    if not any(host == h or host.endswith("." + h) for h in IMAGE_HOSTS):
        return "Host not allowed", 400
    try:
        r = session.get(url, timeout=20)
        r.raise_for_status()
    except requests.RequestException as exc:
        return f"Download failed: {exc}", 502
    ctype = r.headers.get("Content-Type", "image/jpeg").split(";")[0]
    ext = {"image/png": "png", "image/webp": "webp", "image/gif": "gif"}.get(ctype, "jpg")
    name = re.sub(r'[\\/:*?"<>|]+', "_", request.args.get("name") or "image").strip() or "image"
    resp = Response(r.content, mimetype=ctype)
    resp.headers["Content-Disposition"] = f"attachment; filename*=UTF-8''{requests.utils.quote(name)}.{ext}"
    return resp


LINK_SCHEME = "playlist-extractor"


def register_link_handler():
    """Windows: lets the zig-zag.fm userscript start the app with a playlist-extractor:// link
    (current user only, no admin rights; the browser asks once before opening it)."""
    if sys.platform != "win32" or not getattr(sys, "frozen", False):
        return
    try:
        import winreg
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, rf"Software\Classes\{LINK_SCHEME}") as k:
            winreg.SetValueEx(k, None, 0, winreg.REG_SZ, "URL:Playlist Extractor")
            winreg.SetValueEx(k, "URL Protocol", 0, winreg.REG_SZ, "")
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, rf"Software\Classes\{LINK_SCHEME}\shell\open\command") as k:
            winreg.SetValueEx(k, None, 0, winreg.REG_SZ, f'"{sys.executable}" "%1"')
    except OSError:
        pass


def page_query():
    """"?url=…&zz=…" for the page when the app was opened by a playlist-extractor:// link, else ""."""
    link = next((a for a in sys.argv[1:] if a.startswith(LINK_SCHEME + ":")), "")
    q = parse_qs(urlparse(link).query)
    keep = {k: q[k][0] for k in ("url", "zz") if q.get(k)}
    return "?" + urlencode(keep) if keep else ""


def running_instance():
    """Port of a Playlist Extractor already running on the usual port, else None."""
    try:
        if requests.get("http://127.0.0.1:8765/api/version", timeout=2).json().get("app") == "playlist-extractor":
            return 8765
    except (requests.RequestException, ValueError):
        pass
    return None


def quiet_windows_app():
    """Windows build has no console window (built with --noconsole): messages go to a log file instead."""
    if sys.stdout is None or sys.stderr is None:
        folder = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "Playlist-Extractor"
        folder.mkdir(parents=True, exist_ok=True)
        sys.stdout = sys.stderr = open(folder / "log.txt", "w", encoding="utf-8", buffering=1)


def tray_icon(url):
    """Icon next to the Windows clock, standing in for the console window: open the app or quit it."""
    import pystray
    from PIL import Image, ImageDraw

    img = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rectangle((2, 2, 61, 61), fill=(108, 60, 200))  # purple tile, like the app
    d.polygon([(22, 16), (22, 48), (48, 32)], fill=(255, 140, 0))  # orange play triangle
    menu = pystray.Menu(pystray.MenuItem("Open Playlist Extractor", lambda: webbrowser.open(url), default=True),
                        pystray.MenuItem("Quit", lambda icon: (icon.stop(), os._exit(0))))
    pystray.Icon("playlist-extractor", img, f"Playlist Extractor {VERSION}", menu).run()


if __name__ == "__main__":
    quiet_windows_app()
    query = page_query()
    if running_instance():  # already open: show it (and the playlist asked for, if any) in a new tab
        webbrowser.open(f"http://127.0.0.1:8765/{query}")
        sys.exit(0)
    update_if_needed()
    register_link_handler()
    PORT = free_port()
    threading.Timer(1.0, lambda: webbrowser.open(f"http://127.0.0.1:{PORT}/{query}")).start()
    print(f"\n  Playlist Extractor {VERSION} running at http://127.0.0.1:{PORT}")
    if sys.platform == "win32" and getattr(sys, "frozen", False):
        threading.Thread(target=lambda: app.run(host="127.0.0.1", port=PORT, debug=False, threaded=True), daemon=True).start()
        try:
            tray_icon(f"http://127.0.0.1:{PORT}/")
        except Exception as exc:  # no tray available: keep serving anyway
            print(f"  (No tray icon: {exc})")
            threading.Event().wait()
    else:
        print("  Keep this window open while you use the app; close it to quit.\n")
        app.run(host="127.0.0.1", port=PORT, debug=False, threaded=True)
