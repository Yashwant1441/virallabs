# 🎬 ReelFetch — Full-Stack Instagram Reel Downloader

A modern, high-performance web application designed to preview and download public Instagram Reels, videos, and posts in high-definition (HD MP4) without watermarks.

Built strictly with **React** (frontend) and **Node.js** (backend).

---

## 🏗️ Architecture & How It Works

```
┌─────────────────────────────────┐
│     1. React Frontend (Vite)    │
│  • Clean UI with Tailwind CSS   │
│  • One-click clipboard paste    │
│  • Media preview card           │
│  • Download action buttons      │
└───────────────┬─────────────────┘
                │ GET /api/reel/info?url=...
                ▼
┌─────────────────────────────────┐
│     2. Node.js Backend API      │
│  • Shortcode Regex parser       │
│  • Multi-strategy extractor     │
│  • Direct CDN stream pipe       │
└───────────────┬─────────────────┘
                │ Requests raw binary stream
                ▼
┌─────────────────────────────────┐
│   3. Instagram Media CDN Layer  │
│  • Delivers raw MP4 chunks      │
└─────────────────────────────────┘
```

---

## 🚀 Key Features

* **Instant One-Click Downloads**: Direct stream piping (`.pipe()`) forces browsers to trigger the download dialog immediately with custom filenames.
* **Resilient Multi-Strategy Extraction**:
  1. **Crawler SSR (Primary)**: Emulates preview crawlers to extract pre-rendered `video_versions` arrays and OpenGraph metadata.
  2. **Instagram Web Client API**: Queries `?__a=1&__d=dis` with `X-IG-App-ID`.
  3. **Cheerio Embed Scraping**: Parses public embed iframe tags as a fallback.
* **No Server Storage Overhead**: Videos are streamed directly in-memory from Instagram's CDN to the client without saving files to disk.
* **Zero Login Required**: Works on public reels and posts without needing an Instagram account.

---

## 🛠️ Tech Stack

### Frontend
* **React 18**: UI component library.
* **Vite 6**: Next-generation frontend build tool.
* **Tailwind CSS**: Modern utility styling and responsive layout.
* **Lucide React**: Clean, lightweight iconography.

### Backend
* **Node.js**: Runtime environment.
* **Express.js**: REST API server framework.
* **Axios**: HTTP client for API querying and streaming.
* **Cheerio**: Server-side HTML parser.
* **CORS**: Cross-origin resource sharing middleware.

---

## 💻 How to Run the Project

### 1. Start Both Frontend and Backend (Single Command)
From the root directory (`VideoDowloader`), run:
```bash
npm run dev
```
* **Frontend** will be available at: `http://localhost:5173`
* **Backend** will be running at: `http://localhost:5000`

### 2. Or Run Separately

**Backend**:
```bash
npm run dev:backend
# Starts on port 5000
```

**Frontend**:
```bash
npm run dev:frontend
# Starts on port 5173
```

