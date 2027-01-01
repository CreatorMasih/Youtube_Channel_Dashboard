Place an optional transparent PNG watermark at:
  assets/watermark.png

If assets/watermark.png exists, FFmpeg will automatically overlay it in the bottom-right corner
at the opacity configured by WATERMARK_OPACITY in .env (default 0.65).
If the file does not exist, the watermark step is cleanly skipped.
