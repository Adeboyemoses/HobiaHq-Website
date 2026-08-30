#!/usr/bin/env bash
# ---------------------------------------------------------------
# Hobia Technologies - pull the generated media into ./assets
#
# The hero video and the two product mockups are generated assets
# currently served from the generator's CDN. The site works either
# way: it uses the CDN copies until local files exist, then prefers
# the local ones automatically.
#
# Run this once from the project root, before your first deploy:
#     bash fetch-assets.sh
# ---------------------------------------------------------------
set -euo pipefail

BASE="https://d8j0ntlcm91z4.cloudfront.net/user_3IYChrLEOw1reeW33EZHHh6ierJ"
cd "$(dirname "$0")"
mkdir -p assets

echo "Fetching hero video..."
curl -fSL --retry 3 -o assets/hero-network.mp4 \
  "$BASE/hf_20260828_164704_6ae74f92-7bcc-479d-9b62-12fa322fe662.mp4"

echo "Fetching Phaneum mockup..."
curl -fSL --retry 3 -o assets/phaneum-pos.webp \
  "$BASE/hf_20260828_164656_540934c3-5fbf-4d6c-ab0b-810bcfbbe315_min.webp"

echo "Fetching MaidTrack mockup..."
curl -fSL --retry 3 -o assets/maidtrack-app.webp \
  "$BASE/hf_20260828_165056_6c99e121-2c56-4ba4-8ebe-ecb5fd5b5a41_min.webp"

echo
echo "Done. Files in ./assets:"
ls -lh assets

cat <<'NOTE'

Next, optional but recommended:
  1. Compress the hero video for the web, e.g.
       ffmpeg -i assets/hero-network.mp4 -vf scale=1280:-2 -c:v libx264 \
              -crf 26 -preset slow -an -movflags +faststart assets/hero-network.mp4.tmp \
         && mv assets/hero-network.mp4.tmp assets/hero-network.mp4
     Aim for under 3 MB. The hero scrubs by seeking, so a small file matters.
  2. Once the local files are in place you can delete the CDN <source> and the
     CDN <img src> in index.html and point them straight at /assets/... .
NOTE
