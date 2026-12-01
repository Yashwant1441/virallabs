import express from 'express';
import cors from 'cors';
import axios from 'axios';
import * as cheerio from 'cheerio';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DOWNLOADS_DIR = path.join(__dirname, '..', 'downloads');
if (!fs.existsSync(DOWNLOADS_DIR)) {
  fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });
}

const VERIFY_TOKEN = 'yash_reel_downloader_secret_2026';
const PAGE_ACCESS_TOKEN = process.env.PAGE_ACCESS_TOKEN || 'EAAfWAvAc6qUBS3uyRvlV8RoN2gTKADoFHAT2noAgi8QnVMx7411IR6h6LZBUobIAS56cxogn1rAiMhDATQJ9QqHJSFK1RZBRseXWo6E8UsnCOUDn5NZBCw37bnyhjaqAboh6ehTu3nPxWTO9d0gCzjcGXfkEwq2U7UvZBA13UPMyVSsMQvtrYpv6cU7O1bkRKJFZCl3u4PB013LhJqduiRb8rxvlbgRRi6BTRFHIZA';
const downloadedWebhookShortcodes = new Set();

const app = express();
const PORT = process.env.PORT || 5000;

// Enable CORS so our React frontend (port 5173) can communicate with Node (port 5000)
app.use(cors());
app.use(express.json({ limit: '5mb' }));

// Standard desktop browser headers
const DESKTOP_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

// Social media crawler headers (Instagram delivers server-rendered metadata & video streams to crawlers)
const CRAWLER_HEADERS = {
  'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

// Helper: Extract unique shortcode from any Instagram URL format
function extractShortcode(url) {
  if (!url) return null;
  // Matches: /reel/CODE/, /p/CODE/, /reels/CODE/, /tv/CODE/
  const match = url.match(/(?:reels?|p|tv)\/([A-Za-z0-9_-]+)/);
  return match ? match[1] : null;
}

// --------------------------------------------------------------------------
// Strategy 1: Social Crawler Preview Extraction (Most Reliable)
// Instagram serves pre-rendered JSON with 'video_versions' and OpenGraph data
// --------------------------------------------------------------------------
async function fetchViaCrawler(shortcode) {
  const pageUrl = `https://www.instagram.com/reel/${shortcode}/`;

  const response = await axios.get(pageUrl, {
    headers: CRAWLER_HEADERS,
    timeout: 10000,
  });

  const html = response.data;
  const $ = cheerio.load(html);

  let videoUrl = null;

  // 1. Look for embedded video_versions JSON array
  const videoMatch = html.match(/"video_versions":(\[[^\]]+\])/);
  if (videoMatch && videoMatch[1]) {
    try {
      const versions = JSON.parse(videoMatch[1]);
      if (versions && versions.length > 0 && versions[0].url) {
        videoUrl = versions[0].url;
      }
    } catch (e) {
      // Ignore JSON parse error and try fallback regex
    }
  }

  // 2. Fallback: regex search for .mp4 in page
  if (!videoUrl) {
    const rawMp4 = html.match(/https:\\\/\\\/[^"'\\]+?\.mp4[^"'\\]*/);
    if (rawMp4 && rawMp4[0]) {
      videoUrl = rawMp4[0].replace(/\\\//g, '/').replace(/\\u0026/g, '&');
    }
  }

  // 3. Fallback: meta og:video
  if (!videoUrl) {
    videoUrl = $('meta[property="og:video"]').attr('content') ||
      $('meta[property="og:video:secure_url"]').attr('content');
  }

  // Extract thumbnail & metadata
  const thumbnail = $('meta[property="og:image"]').attr('content') ||
    $('meta[name="twitter:image"]').attr('content');

  const rawTitle = $('meta[property="og:title"]').attr('content') || '';

  // Clean up title (extract creator handle and clean caption)
  let owner = '';
  let caption = rawTitle;
  const titleMatch = rawTitle.match(/@([a-zA-Z0-9._]+)/);
  if (titleMatch) {
    owner = titleMatch[1];
  }

  if (videoUrl) {
    return {
      videoUrl,
      thumbnail,
      caption,
      owner,
      strategy: 'Crawler-SSR'
    };
  }

  return null;
}

// --------------------------------------------------------------------------
// Strategy 2: Instagram Web Client JSON API (?__a=1&__d=dis)
// --------------------------------------------------------------------------
async function fetchViaJsonApi(shortcode) {
  const apiUrl = `https://www.instagram.com/p/${shortcode}/?__a=1&__d=dis`;

  const response = await axios.get(apiUrl, {
    headers: {
      ...DESKTOP_HEADERS,
      'Accept': '*/*',
      'X-IG-App-ID': '936619743392459',
      'X-ASBD-ID': '129477',
      'X-Requested-With': 'XMLHttpRequest',
    },
    timeout: 8000,
  });

  const data = response.data;
  const item = data?.items?.[0] || data?.graphql?.shortcode_media;
  if (!item) return null;

  const videoUrl = item.video_versions?.[0]?.url || item.video_url;
  const thumbnail = item.image_versions2?.candidates?.[0]?.url || item.display_url;
  const caption = item.caption?.text || item.edge_media_to_caption?.edges?.[0]?.node?.text || '';
  const owner = item.user?.username || item.owner?.username || '';

  if (videoUrl) {
    return { videoUrl, thumbnail, caption, owner, strategy: 'JSON-API' };
  }

  return null;
}

// --------------------------------------------------------------------------
// Strategy 3: Embed Page Extraction (Final Fallback)
// --------------------------------------------------------------------------
async function fetchViaEmbedPage(shortcode) {
  const embedUrl = `https://www.instagram.com/p/${shortcode}/embed/captioned/`;

  const response = await axios.get(embedUrl, {
    headers: DESKTOP_HEADERS,
    timeout: 8000,
  });

  const html = response.data;
  const $ = cheerio.load(html);

  let videoUrl = $('video').attr('src') || $('video source').attr('src');
  if (!videoUrl) {
    const videoMatch = html.match(/"video_url":"([^"]+)"/);
    if (videoMatch && videoMatch[1]) {
      videoUrl = videoMatch[1].replace(/\\u0026/g, '&');
    }
  }

  const thumbnail = $('img.EmbeddedMediaImage').attr('src') || $('meta[property="og:image"]').attr('content');
  const caption = $('.Caption').text() || '';
  const owner = $('.UsernameText').text() || '';

  if (videoUrl) {
    return { videoUrl, thumbnail, caption, owner, strategy: 'Embed-Page' };
  }

  return null;
}

// ==========================================================================
// API ROUTE 1: Get Reel Metadata & Video CDN URL
// ==========================================================================
app.get('/api/reel/info', async (req, res) => {
  const { url } = req.query;

  if (!url) {
    return res.status(400).json({
      success: false,
      error: 'Missing URL parameter. Please provide an Instagram link.'
    });
  }

  const shortcode = extractShortcode(url);
  if (!shortcode) {
    return res.status(400).json({
      success: false,
      error: 'Invalid Instagram URL format. Please paste a valid Reel or Post link.'
    });
  }

  console.log(`[ReelFetch] Fetching shortcode: ${shortcode}`);
  let result = null;

  // Try Strategy 1: Crawler SSR (Best reliability on Instagram)
  try {
    result = await fetchViaCrawler(shortcode);
    if (result) console.log(`[ReelFetch] Success via ${result.strategy}`);
  } catch (err) {
    console.log(`[ReelFetch] Strategy 1 failed: ${err.message}. Trying Strategy 2...`);
  }

  // Try Strategy 2: Web Client JSON API
  if (!result) {
    try {
      result = await fetchViaJsonApi(shortcode);
      if (result) console.log(`[ReelFetch] Success via ${result.strategy}`);
    } catch (err) {
      console.log(`[ReelFetch] Strategy 2 failed: ${err.message}. Trying Strategy 3...`);
    }
  }

  // Try Strategy 3: Embed page fallback
  if (!result) {
    try {
      result = await fetchViaEmbedPage(shortcode);
      if (result) console.log(`[ReelFetch] Success via ${result.strategy}`);
    } catch (err) {
      console.log(`[ReelFetch] Strategy 3 failed: ${err.message}.`);
    }
  }

  if (!result || !result.videoUrl) {
    return res.status(404).json({
      success: false,
      error: 'Could not extract video. The Reel might be from a private account, deleted, or age-restricted.'
    });
  }

  return res.json({
    success: true,
    shortcode,
    videoUrl: result.videoUrl,
    thumbnail: result.thumbnail,
    caption: result.caption,
    owner: result.owner,
    strategy: result.strategy
  });
});

// ==========================================================================
// API ROUTE 2: Stream Video Directly to Browser (.pipe())
// ==========================================================================
app.get('/api/reel/download', async (req, res) => {
  const { videoUrl, filename } = req.query;

  if (!videoUrl) {
    return res.status(400).send('Missing videoUrl parameter.');
  }

  const downloadFilename = filename || 'instagram_reel.mp4';

  try {
    console.log('[ReelFetch] Streaming video from Instagram CDN to client...');

    // Request the raw binary stream from Instagram's CDN
    const response = await axios({
      url: videoUrl,
      method: 'GET',
      responseType: 'stream',
      headers: {
        'User-Agent': DESKTOP_HEADERS['User-Agent'],
        'Accept': '*/*',
      },
      timeout: 30000,
    });

    // Force browser to save the file into Downloads folder
    res.setHeader('Content-Disposition', `attachment; filename="${downloadFilename}"`);
    res.setHeader('Content-Type', response.headers['content-type'] || 'video/mp4');

    if (response.headers['content-length']) {
      res.setHeader('Content-Length', response.headers['content-length']);
    }

    // Pipe stream: Instagram CDN -> Node.js -> User's Browser
    response.data.pipe(res);

    response.data.on('error', (streamErr) => {
      console.error('[ReelFetch] Stream error:', streamErr.message);
      if (!res.headersSent) {
        res.status(500).send('Streaming interrupted.');
      }
    });

  } catch (err) {
    console.error('[ReelFetch] Failed to fetch video from CDN:', err.message);
    res.status(500).send('Failed to stream video from Instagram CDN.');
  }
});

// --------------------------------------------------------------------------
// Meta Instagram Webhook Endpoints
// --------------------------------------------------------------------------
app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === VERIFY_TOKEN) {
    console.log('✅ [META WEBHOOK VERIFIED SUCCESSFULLY!]');
    res.status(200).send(challenge);
  } else {
    console.warn('❌ [META WEBHOOK VERIFICATION FAILED] Tokens did not match.');
    res.sendStatus(403);
  }
});

app.post('/webhook', async (req, res) => {
  res.status(200).send('EVENT_RECEIVED');

  try {
    const body = req.body;
    if (body.object === 'instagram' || body.object === 'page') {
      for (const entry of body.entry || []) {
        for (const event of entry.messaging || []) {
          const senderId = event.sender?.id;
          const message = event.message;

          if (!message) continue;

          // 1. Text message
          if (message.text) {
            console.log(`💬 [META INCOMING DM] (${senderId}): "${message.text}"`);
            const match = message.text.match(/(?:reels?|p)\/([A-Za-z0-9_-]+)/);
            if (match && match[1]) {
              saveWebhookReel(match[1], senderId);
            }
          }

          // 2. Attachments (Shared Reel, Video, or Link)
          if (message.attachments) {
            for (const att of message.attachments) {
              const url = att.payload?.url || '';
              console.log(`📎 [META ATTACHMENT] Type: ${att.type} | URL: ${url}`);
              const match = url.match(/(?:reels?|p)\/([A-Za-z0-9_-]+)/);
              if (match && match[1]) {
                saveWebhookReel(match[1], senderId);
              }
            }
          }
        }
      }
    }
  } catch (err) {
    console.error('Error processing webhook event:', err.message);
  }
});

async function saveWebhookReel(shortcode, senderId) {
  if (!shortcode || downloadedWebhookShortcodes.has(shortcode)) return;
  downloadedWebhookShortcodes.add(shortcode);

  console.log(`🎬 [REEL DETECTED VIA META API] Shortcode: ${shortcode}`);
  try {
    const videoData = await fetchViaCrawler(shortcode);
    if (!videoData || !videoData.videoUrl) {
      console.log(`⚠️ Could not extract video stream for Reel ${shortcode}`);
      return;
    }

    const fileName = `reel_${shortcode}_${Date.now()}.mp4`;
    const filePath = path.join(DOWNLOADS_DIR, fileName);
    const writer = fs.createWriteStream(filePath);

    const stream = await axios({
      url: videoData.videoUrl,
      method: 'GET',
      responseType: 'stream',
      headers: DESKTOP_HEADERS,
      timeout: 30000,
    });

    stream.data.pipe(writer);
    writer.on('finish', async () => {
      const stats = fs.statSync(filePath);
      const sizeMB = (stats.size / (1024 * 1024)).toFixed(2);
      console.log(`✅ [DOWNLOAD COMPLETE!] 🎉 Saved: ${filePath} (${sizeMB} MB)`);

      // Auto-reply to user
      if (senderId && PAGE_ACCESS_TOKEN) {
        try {
          await axios.post(
            `https://graph.facebook.com/v21.0/me/messages`,
            {
              recipient: { id: senderId },
              message: { text: `✅ Your Reel has been downloaded successfully!` },
            },
            { params: { access_token: PAGE_ACCESS_TOKEN } }
          );
        } catch (e) { }
      }
    });
  } catch (err) {
    console.error('Download error:', err.message);
  }
}

// ==========================================================================
// API ROUTE: Fetch Real-Time Logged Reel Comments for Frontend UI
// ==========================================================================
app.get('/api/comments', (req, res) => {
  const logFile = path.join(__dirname, 'comments-log.json');
  try {
    if (fs.existsSync(logFile)) {
      const raw = fs.readFileSync(logFile, 'utf-8');
      const data = JSON.parse(raw || '[]');
      return res.json({ success: true, comments: data });
    }
    return res.json({ success: true, comments: [] });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, comments: [] });
  }
});

app.post('/api/comments/sync', (req, res) => {
  if (process.env.SYNC_SECRET && req.headers['x-sync-secret'] !== process.env.SYNC_SECRET) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }
  const logFile = path.join(__dirname, 'comments-log.json');
  try {
    const incoming = Array.isArray(req.body) ? req.body : [req.body];
    let logs = [];
    if (fs.existsSync(logFile)) {
      try { logs = JSON.parse(fs.readFileSync(logFile, 'utf-8') || '[]'); } catch { logs = []; }
    }
    for (const item of incoming) {
      if (!item || typeof item !== 'object') continue;
      const idx = logs.findIndex(l => {
        if (l.commentId && item.commentId) return String(l.commentId) === String(item.commentId);
        return l.username === item.username && l.text === item.text && l.time === item.time;
      });
      if (idx >= 0) logs[idx] = { ...logs[idx], ...item };
      else logs.push(item);
    }
    fs.writeFileSync(logFile, JSON.stringify(logs.slice(-500), null, 2), 'utf-8');
    return res.json({ success: true, count: logs.length });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ==========================================================================
// API ROUTE: Fetch Real-Time Logged Direct Messages & Reels for Frontend UI
// ==========================================================================
app.get('/api/dms', (req, res) => {
  const dmsFile = path.join(__dirname, 'dms-log.json');
  try {
    if (fs.existsSync(dmsFile)) {
      const raw = fs.readFileSync(dmsFile, 'utf-8');
      const data = JSON.parse(raw || '[]');
      return res.json({ success: true, dms: data });
    }
    return res.json({ success: true, dms: [] });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, dms: [] });
  }
});

app.post('/api/dms/sync', (req, res) => {
  if (process.env.SYNC_SECRET && req.headers['x-sync-secret'] !== process.env.SYNC_SECRET) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }
  const dmsFile = path.join(__dirname, 'dms-log.json');
  try {
    const incoming = Array.isArray(req.body) ? req.body : [req.body];
    let list = [];
    if (fs.existsSync(dmsFile)) {
      try { list = JSON.parse(fs.readFileSync(dmsFile, 'utf-8') || '[]'); } catch { list = []; }
    }
    for (const entry of incoming) {
      if (!entry || typeof entry !== 'object') continue;
      const idx = list.findIndex(item => {
        if (entry.reel && item.reel && item.reel.shortcode === entry.reel.shortcode) return true;
        return item.sender === entry.sender && item.text === entry.text;
      });
      if (idx >= 0) list[idx] = { ...list[idx], ...entry };
      else list.push(entry);
    }
    fs.writeFileSync(dmsFile, JSON.stringify(list.slice(-500), null, 2), 'utf-8');
    return res.json({ success: true, count: list.length });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ==========================================================================
// API ROUTE: Receive Reel URL from ViralLabs Chrome Extension & Trigger AI
// ==========================================================================
app.post('/api/extension/reel-detected', async (req, res) => {
  const { reelUrl, shortcode, source } = req.body;
  console.log(`\n⚡ [CHROME EXTENSION REEL RECEIVED]: ${reelUrl} (Shortcode: ${shortcode})`);

  res.json({
    success: true,
    message: 'Reel queued for download and Twelve Labs AI analysis.',
    shortcode,
  });

  if (shortcode) {
    saveWebhookReel(shortcode, 'chrome_extension_user');
  }
});

// Serve downloaded video files statically to web player
app.use('/downloads', express.static(DOWNLOADS_DIR));

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok', server: 'ReelFetch API' });
});

app.listen(PORT, () => {
  console.log(`=======================================================`);
  console.log(`🚀 ReelFetch Backend running on http://localhost:${PORT}`);
  console.log(`👉 Info API:     http://localhost:${PORT}/api/reel/info?url=...`);
  console.log(`👉 Download API: http://localhost:${PORT}/api/reel/download?videoUrl=...`);
  console.log(`=======================================================`);
});

