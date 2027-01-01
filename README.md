# Horror Shorts Auto-Uploader & Web Dashboard

Automated Node.js pipeline that scans a Google Drive folder for `.mp4` videos, applies light horror auto-editing with **FFmpeg** (105% zoom-in, 1.03x speed, dark vignette, optional PNG watermark), generates catchy horror titles/descriptions/hashtags, uploads **2 YouTube Shorts daily** at **8:00 PM IST** and **10:00 PM IST** via **YouTube Data API v3**, tracks everything in a **Google Sheet**, and provides a **dark-mode local Web Dashboard**.

---

## Folder Structure

```text
Youtube_Horror/
├── package.json
├── .env.example
├── .gitignore
├── README.md
├── assets/
│   └── README.txt                   # Drop optional transparent watermark.png here
├── data/
│   └── tokens.json                  # Auto-created after OAuth login (gitignored)
├── temp/                            # Temporary downloads & FFmpeg outputs (auto-cleaned)
├── src/
│   ├── server.js                    # Express server, OAuth routes, REST API, SSE live logs
│   ├── config.js                    # Centralized .env configuration
│   ├── utils/
│   │   ├── logger.js                # Real-time structured logger + SSE stream emitter
│   │   └── metadataGenerator.js     # Catchy horror titles, descriptions & #shorts hashtags
│   └── services/
│       ├── googleAuth.js            # Google OAuth2 client & automatic token refresh
│       ├── driveService.js          # Scan Drive folder for .mp4 & stream-download
│       ├── sheetsService.js         # Auto-init headers, sync queue & update row statuses
│       ├── ffmpegService.js         # 105% zoom, 1.03x speed, vignette & watermark pipeline
│       ├── youtubeService.js        # YouTube Data API v3 Shorts upload & scheduling
│       └── pipelineService.js       # End-to-end orchestrator + 8 PM / 10 PM IST cron jobs
└── public/
    ├── index.html                   # Dark-mode dashboard layout
    ├── styles.css                   # Obsidian + crimson dark theme
    └── app.js                       # Live countdown, queue table, filters & SSE logs
```

---

## Prerequisites (Windows)

1. **Node.js 18+** (Node 20 LTS recommended) — [nodejs.org](https://nodejs.org/)
2. **FFmpeg** — **Bundled automatically** via `ffmpeg-static` & `ffprobe-static` (no manual PATH setup required on Windows; you can still override `FFMPEG_PATH` in `.env` if you prefer a system install).
3. A **Google Account** with access to:
   - Your Google Drive folder (`1_-veCKo1ZziX9ovZBFuOyyCgvpTMyd2c`)
   - A Google Sheet for tracking
   - Your YouTube Channel

---

## Step-by-Step Setup on Windows

### Step 1: Google Cloud Project & APIs

1. Open [Google Cloud Console](https://console.cloud.google.com/).
2. Click **Select a project** &rarr; **New Project** &rarr; name it `Horror Shorts Uploader` &rarr; click **Create**.
3. In the left sidebar, go to **APIs & Services** &rarr; **Library**, and enable all **three** APIs:
   - **Google Drive API**
   - **Google Sheets API**
   - **YouTube Data API v3**

### Step 2: Configure OAuth Consent Screen

1. Go to **APIs & Services** &rarr; **OAuth consent screen** (or **Google Auth Platform** &rarr; **Overview**).
2. Choose **External** &rarr; click **Create**.
3. Fill in:
   - **App name**: `Horror Shorts Auto-Uploader`
   - **User support email**: your Gmail address
   - **Developer contact information**: your Gmail address
4. Click **Save and Continue**.
5. Under **Scopes** (optional in Testing mode, or add them explicitly):
   - `https://www.googleapis.com/auth/drive.readonly`
   - `https://www.googleapis.com/auth/spreadsheets`
   - `https://www.googleapis.com/auth/youtube.upload`
   - `https://www.googleapis.com/auth/youtube.readonly`
6. Under **Test users** &rarr; click **+ Add Users** &rarr; add the **exact Gmail address** that owns your YouTube channel, Drive folder, and Google Sheet. Click **Save**.

> **Important:** While your OAuth app is in **Testing** mode, videos uploaded via YouTube Data API v3 work for your test account, **however** YouTube may restrict newly uploaded videos from unverified API projects to `private` until the project completes Google's YouTube API audit (or you switch them to public in YouTube Studio).

### Step 3: Create OAuth 2.0 Credentials

1. Go to **APIs & Services** &rarr; **Credentials** &rarr; **+ Create Credentials** &rarr; **OAuth client ID**.
2. Set **Application type** to **Web application**.
3. Name it `Local Dashboard`.
4. Under **Authorized redirect URIs**, click **+ Add URI** and enter:
   ```text
   http://localhost:3000/auth/google/callback
   ```
5. Click **Create**.
6. Copy your **Client ID** and **Client Secret**.

### Step 4: Create Your Tracking Google Sheet

1. Go to [sheets.new](https://sheets.new) to create a blank Google Sheet.
2. Rename it to `Horror Shorts Queue`.
3. Copy the **Sheet ID** from the browser URL:
   ```text
   https://docs.google.com/spreadsheets/d/THIS_PART_IS_YOUR_SHEET_ID/edit
   ```
4. You do **not** need to manually add columns — the app automatically creates the `Queue` tab and writes the header row:
   `File ID | Title | Drive Link | Status | Scheduled Time | YouTube URL | Error Log`

### Step 5: Configure `.env` and Start the App

Open **PowerShell** in the project folder (`c:\Users\NG\Desktop\Youtube_Horror`):

```powershell
# 1. Install dependencies (if not already installed)
npm install

# 2. Copy the template environment file
Copy-Item .env.example .env

# 3. Open .env in Notepad and fill in GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_SHEET_ID
notepad .env

# 4. Start the server & daily scheduler
npm start
```

### Step 6: Connect Google Account in the Web Dashboard

1. Open your browser to **`http://localhost:3000`**.
2. Click **Connect Google Account** in the top bar.
3. Sign in with the Google account you added under **Test users**, click **Continue** on the "Google hasn't verified this app" screen, and grant Drive, Sheets, and YouTube permissions.
4. You'll be redirected back to the dashboard showing **Google Connected**.
5. Click **Rescan Drive** to pull all `.mp4` videos from your Drive folder into the Google Sheet.
6. Click **Upload Next Now** to test the full FFmpeg + YouTube upload pipeline immediately!

---

## Optional: Add a PNG Watermark

Drop a transparent PNG logo at:
```text
assets/watermark.png
```
The FFmpeg pipeline automatically detects `assets/watermark.png` and overlays it in the bottom-right corner at 65% opacity (`WATERMARK_OPACITY=0.65` in `.env`).

---

## Daily Scheduling Behavior

- **Slot 1:** `8:00 PM IST` (`20:00 Asia/Kolkata`) — picks 1 `Pending` video, edits with FFmpeg, uploads to YouTube Shorts, updates Sheet.
- **Slot 2:** `10:00 PM IST` (`22:00 Asia/Kolkata`) — picks the next `Pending` video and repeats.
- **Drive Auto-Rescan:** Runs every 30 minutes (`AUTO_RESCAN_CRON`) so new `.mp4` files dropped into your Drive folder are automatically queued.
- Keep the terminal running (or run it in the background with **PM2**: `npm i -g pm2 && pm2 start src/server.js --name horror-shorts`).
