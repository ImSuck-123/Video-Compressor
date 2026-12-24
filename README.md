# Video Compressor

Compresses video to a target size in the browser (batch, trim, fast and best modes, works offline), on PC and mobile. Nothing is uploaded.

## Publish with GitHub Pages
1. Create a repository and upload everything in this folder, keeping `vendor/` as a folder.
2. Go to Settings > Pages, choose "Deploy from a branch", then `main` and `/ (root)`.
3. Open `https://YOUR-USERNAME.github.io/REPO-NAME/` on any device.

## Run locally
Opening `index.html` directly will not work. Run `python -m http.server` and open http://localhost:8000.

## Notes
- Needs a recent browser with WebCodecs.
- Output is MP4 (H.264) where the browser supports it, otherwise WebM.
- The result is held in memory, so very large videos may fail on phones.
- Uses [Mediabunny](https://mediabunny.dev) (MPL-2.0, license in `vendor/`).

## Website address
https://imsuck-123.github.io/Video-Compressor/
