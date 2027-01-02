# Playlist Extractor

A small app that runs on your own computer: paste a YouTube playlist link and it lists the title and link of every video, with one-click copy for each title or link (or all of them at once).

It also looks up the music info for every track and groups everything that repeats at the top of the page:

- **Playlist**: its images, its owner, the number of videos and a summary of the main facts (album, artist, label, release date, formats; or the artists, labels and years of a mixed playlist), each copyable. "Copy summary" copies all of it with the tracklist as plain text.
- **Artists**: one card per artist, with every photo found (Genius, Deezer, TheAudioDB, Wikimedia) so you can pick and download your favourite, their description (Genius, with Wikipedia as a complement or fallback), country of origin, genres, and how many of their tracks are in the playlist.
- **Albums**: one card per album, with the cover (downloadable), release date, label (cross-checked between the YouTube video's "℗" line, Deezer, MusicBrainz and Discogs, with a ✓ / ? mark showing whether they agree), genres and every format it was released in (vinyl, CD, cassette, digital…, from MusicBrainz, Discogs, Bandcamp and Deezer; hover a format to see its editions).
- **Labels**: hover over a label name on an album card for a quick preview (logo, country, founding year, summary); click it to jump to the label's card with its descriptions (Wikipedia, Discogs, Bandcamp), logo and images, facts (founded, founders, parent company, sub-labels, label code) and links.
- **Tracks**: clean song name (the artist before a dash and mentions like "(Official Video)" or "[Clip officiel]" are removed; those mentions are shown in small grey labels and never copied) and link (copyable), BPM and key, with shortcuts to the artist and album cards.
- **Built-in player**: click the big ▶ next to the playlist name to play it from the first track, or ▶ next to a track to listen without leaving the app. A bar at the bottom has play/pause (or the space bar), previous/next, a progress bar and volume, and the video plays in a small box you can enlarge. The next track starts automatically. A few videos can't be played outside YouTube; the box then offers a link to open them there.

"Export all (.csv)" puts everything in a file that opens in Excel.

## For your friends: the ready-made app

Go to the **Releases** section of the GitHub repository (right-hand column), download the zip for your computer, unzip it and double-click `Playlist-Extractor`. Nothing to install. The first launch shows a warning because the app isn't signed: how to get past it is explained on the release page.

### Automatic updates

Every time it starts, the app checks GitHub for a newer version. If there is one, it downloads it, replaces itself and restarts (a few seconds). Nobody needs to go back to GitHub: you just publish a new version. Without internet, the app simply starts the current version. The version number is shown at the bottom of the page.

## Running from the source code (for development)

### Requirements

Python 3.9 or newer ([python.org/downloads](https://www.python.org/downloads/)). On Windows, tick "Add python.exe to PATH" during installation.

### Launching

- **Windows**: double-click `run-windows.bat`.
- **Mac**: double-click `run-mac.command` (the first time: right-click > Open if macOS blocks the file).

The first launch installs the dependencies into a `.venv` folder, then the page opens by itself at http://127.0.0.1:8765. To quit, close the terminal window (or press Ctrl+C).

By hand, if you prefer: `pip install -r requirements.txt` then `python app.py`.

## How to use it

1. Paste a playlist link (`https://www.youtube.com/playlist?list=...`, or a video link containing `&list=...`).
2. Click **Extract**.
3. The copy icon next to a title, link, artist, album, BPM or key copies it; **Copy all titles** / **Copy all links** at the top copy the whole list.
4. In an artist card, click a photo to feature it; on hover, ⤢ opens it full size and ⬇ downloads it.

Private or deleted videos are skipped. The playlist must be public or unlisted.

## Filling the zig-zag.fm "Add a release" form

1. In the app, click **Set up zig-zag.fm filling** at the bottom of the page: it links to Tampermonkey for your browser, says which browser permission to turn on (Chrome and Edge), installs the script and shows a ✓ once it runs.
2. On zig-zag.fm, open "Add a release", paste the YouTube playlist link into the small panel (bottom right) and click **Fill the form**.
3. The playlist opens in this app, in a new tab, where you can follow the lookup; once it is done, the form fills itself. If the app isn't running, Windows starts it (the browser asks first; the app must have been launched once before). On a Mac, start the app first.

When editing a release already in the catalogue ("Modify release"), the panel leaves it alone unless you tick **Add the playlist's tracks to this existing release**: it then adds the tracks the release doesn't have yet and fills empty video links, without touching anything else.

Or, here, extract the playlist, wait for "All info loaded", click **Copy for zig-zag** on the album card and paste that into the panel instead of the link (useful when a playlist holds several albums).

Keep this app running (the cover is downloaded from it). The script fills title, year, country, format, genres (those that exist on the site), the tracks, the cover and the Bandcamp page as support link; it types the artist and label names so you pick the right entry; you still frame the cover and confirm duplicate warnings. It never submits: check it, then publish yourself.

`node zigzag/test.js` runs it on `zigzag/mock-form.html`, a mock built from the real form's code.

## Where the info comes from

Free sources, no account or API key: Genius (artist photos and description), Wikipedia in English and French (descriptions, label articles), Discogs (artist and label profiles), Bandcamp (artist, label and album pages, "about" texts and pictures), Wikidata (label logos, founders, parent companies), Deezer (album, cover, release date, label, genres, photo, BPM when known, 30-second audio preview), MusicBrainz (country of origin, album and artist genres), TheAudioDB (photos, genres and styles) and Wikimedia Commons (photos). BPM and key are cross-checked with [GetSongBPM](https://getsongbpm.com). Genres from every source are merged: those cited by several sources come first, and hovering over a genre shows where it came from.

**BPM and key** come from analysing the whole song (its YouTube audio; the 30-second Deezer preview is used if that fails). The analysis measures the recording's tuning, lets ~12-second segments of the song vote and combines four key models. The result is then cross-checked with Deezer's BPM and with [GetSongBPM](https://getsongbpm.com). Each value carries a confidence mark: **✓** when independent sources agree, a grey **?** when it is probably right but unconfirmed, an orange **?** when sources disagree. Hover over the value to see its sources and the other candidates. No method is 100% reliable: the usual pitfalls are half/double tempo and confusing a key with its relative major/minor. The key is also shown in Camelot notation for DJs.

The app guesses the artist and title from the YouTube title ("Artist - Title") or from an "Artist - Topic" channel; if the YouTube title is too unusual, the track shows "No info found". On long playlists the info arrives progressively (MusicBrainz allows one request per second, so allow a few seconds per track).

## Publishing a new version

Repository's **Actions** tab > *Build the app* > *Run workflow* > enter a version number (e.g. `v1.4.0`) > *Run workflow*. A few minutes later a new release appears with the Windows and Mac zips, and every installed app updates itself at its next launch. The number must be higher than the previous one (e.g. `v1.3.0` → `v1.3.1` or `v1.4.0`).

## If it stops working

YouTube changes regularly. The launch scripts update yt-dlp at every start; for the ready-made app, just publish a new version (see above), which will bundle the latest yt-dlp.
