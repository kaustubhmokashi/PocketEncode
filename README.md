# MP4 Compressor

A local web tool that converts common video formats to `.mp4`, lets you choose compression settings, shows an estimated output size before converting, and guides the workflow in four steps:

1. Upload
2. Settings
3. Conversion loader
4. Output download

## What it supports

- Input formats such as `.mov`, `.mp4`, `.mpv`, `.m4v`, `.avi`, `.mkv`, `.webm`, `.mpg`, `.mpeg`, `.wmv`, `.flv`, and `.3gp`
- MP4 output for every file
- Compression controls for:
  - video quality
  - encoding speed
  - max resolution
  - frame rate
  - audio bitrate
  - optional audio removal
- Progress while files are being read and converted
- Estimated output size before conversion starts
- Individual download buttons for converted files

## Run it

```bash
cd "/Users/kaustubh.mokashi/Documents/Mp4 Compressor" && npm start
```

Then open:

```text
http://127.0.0.1:3000
```

## Notes

- FFmpeg is bundled locally through `node_modules`, so the app no longer needs a CDN fetch at runtime.
- The conversion still runs inside the browser, so very large videos can use a lot of memory.
- Estimated sizes are directional, not exact. Final output depends on the source codec, motion, and scene complexity.

## Render Web Service

This project is now compatible with a Render Node web service.

- Render config is included in [render.yaml](/Users/kaustubh.mokashi/Documents/Mp4%20Compressor/render.yaml)
- The server binds to `0.0.0.0` and uses Render's `PORT`
- Health checks are available at `/healthz`

Important:

- Render only serves the app files
- Video conversion still happens locally in each visitor's browser
- Large files will still depend on the visitor's device memory and CPU
