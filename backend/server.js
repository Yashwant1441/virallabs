import express from 'express';
import cors from 'cors';
import axios from 'axios';
import * as cheerio from 'cheerio';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import dns from 'dns';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { IgApiClient, IgLoginTwoFactorRequiredError, IgCheckpointError } from 'instagram-private-api';
import mongoose from 'mongoose';
import ReelScript from './models/ReelScript.js';
import CommentLog from './models/CommentLog.js';

dotenv.config();

const isMongoConnected = () => mongoose.connection.readyState === 1;

function getVideoBucket() {
  if (!isMongoConnected() || !mongoose.connection.db) return null;
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'reelVideos' });
}

async function ensureVideoInGridFS(fileName) {
  const bucket = getVideoBucket();
  const safeName = path.basename(String(fileName || ''));
  if (!bucket || !safeName) return false;
  const localPath = path.join(DOWNLOADS_DIR, safeName);
  if (!fs.existsSync(localPath)) return false;
  const existing = await bucket.find({ filename: safeName }).limit(1).toArray();
  if (existing.length > 0) return true;
  await new Promise((resolve, reject) => {
    const uploadStream = bucket.openUploadStream(safeName, { contentType: 'video/mp4' });
    fs.createReadStream(localPath)
      .pipe(uploadStream)
      .on('finish', resolve)
      .on('error', reject);
  });
  return true;
}

async function connectMongo() {
  const uri = (process.env.MONGODB_URI || '').trim();
  if (!uri) {
    console.log('ℹ️  MONGODB_URI not set in .env — using local JSON log files.');
    return;
  }
  try {
    await mongoose.connect(uri);
    console.log('✅ Connected to MongoDB for Reel & Twelve Labs Script storage.');
  } catch (err) {
    if ((err.message || '').includes('querySrv')) {
      try {
        dns.setServers(['8.8.8.8', '1.1.1.1']);
        await mongoose.connect(uri);
        console.log('✅ Connected to MongoDB (via 8.8.8.8 DNS) for Reel & Twelve Labs Script storage.');
        return;
      } catch (retryErr) {
        console.error('❌ MongoDB connection failed (falling back to JSON logs):', retryErr.message);
        return;
      }
    }
    console.error('❌ MongoDB connection failed (falling back to JSON logs):', err.message);
  }
}

connectMongo();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DOWNLOADS_DIR = path.join(__dirname, '..', 'downloads');
if (!fs.existsSync(DOWNLOADS_DIR)) {
  fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });
}

const SESSIONS_DIR = path.join(__dirname, 'sessions');
if (!fs.existsSync(SESSIONS_DIR)) {
  fs.mkdirSync(SESSIONS_DIR, { recursive: true });
}

const pendingAuths = new Map();
const activeMonitors = new Map(); // username -> { dmProc, commentProc }

async function getPuppeteer() {
  try {
    const mod = await import('puppeteer');
    return mod.default || mod;
  } catch {
    return null;
  }
}

async function seedOnePuppeteerDir(puppeteer, dirPath, cookies) {
  const b = await puppeteer.launch({
    headless: 'new',
    userDataDir: dirPath,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    const p = await b.newPage();
    await p.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => { });
    if (Array.isArray(cookies) && cookies.length > 0) {
      await p.setCookie(...cookies);
    }
  } finally {
    await b.close();
  }
}

function extractPuppeteerCookiesFromIg(ig) {
  try {
    const jar = ig.state.cookieJar.toJSON();
    return (jar.cookies || [])
      .map(c => ({
        name: c.key,
        value: c.value,
        domain: c.domain ? (c.domain.startsWith('.') ? c.domain : `.${c.domain}`) : '.instagram.com',
        path: c.path || '/',
        httpOnly: Boolean(c.httpOnly),
        secure: c.secure !== false,
      }))
      .filter(c => c.name && c.value);
  } catch {
    return [];
  }
}

async function seedPuppeteerAndStartMonitors(ig, safe) {
  const puppeteer = await getPuppeteer();
  if (!puppeteer) return false;
  const cookies = extractPuppeteerCookiesFromIg(ig);
  if (!cookies.some(c => c.name === 'sessionid')) return false;
  try {
    await seedOnePuppeteerDir(puppeteer, path.join(__dirname, `insta_session_dms_${safe}`), cookies);
    await seedOnePuppeteerDir(puppeteer, path.join(__dirname, `insta_session_comments_${safe}`), cookies);
    return startUserMonitors(safe);
  } catch {
    return false;
  }
}

function stopUserMonitors(safe) {
  const entry = activeMonitors.get(safe);
  if (!entry) return;
  try { entry.dmProc?.kill(); } catch { }
  try { entry.commentProc?.kill(); } catch { }
  activeMonitors.delete(safe);
}

function startUserMonitors(safe) {
  if (!safe || activeMonitors.has(safe)) return false;
  const selfUrl = `http://127.0.0.1:${process.env.PORT || 5000}`;
  const childEnv = {
    ...process.env,
    IG_USER: safe,
    HEADLESS: 'true',
    REMOTE_API_URL: selfUrl,
  };
  const dmProc = spawn(process.execPath, ['dm-monitor.js'], { cwd: __dirname, env: childEnv, stdio: 'ignore' });
  const commentProc = spawn(process.execPath, ['comment-monitor.js'], { cwd: __dirname, env: childEnv, stdio: 'ignore' });
  dmProc.on('exit', () => {
    const cur = activeMonitors.get(safe);
    if (cur && cur.dmProc === dmProc) cur.dmProc = null;
    if (cur && !cur.dmProc && !cur.commentProc) activeMonitors.delete(safe);
  });
  commentProc.on('exit', () => {
    const cur = activeMonitors.get(safe);
    if (cur && cur.commentProc === commentProc) cur.commentProc = null;
    if (cur && !cur.dmProc && !cur.commentProc) activeMonitors.delete(safe);
  });
  activeMonitors.set(safe, { dmProc, commentProc, startedAt: new Date().toISOString() });
  console.log(`🚀 Started DM + Comment monitors for @${safe}`);
  return true;
}

function ensureUserMonitors(username) {
  const safe = sanitizeUsername(username);
  if (!safe || activeMonitors.has(safe)) return false;
  if (fs.existsSync(getSessionFile(safe))) {
    return startUserMonitors(safe);
  }
  return false;
}

function autoStartSavedUserMonitors() {
  try {
    if (!fs.existsSync(SESSIONS_DIR)) return;
    const files = fs.readdirSync(SESSIONS_DIR).filter((f) => f.endsWith('.json'));
    for (const file of files) {
      const safe = sanitizeUsername(file.replace(/\.json$/, ''));
      if (safe && !activeMonitors.has(safe)) {
        startUserMonitors(safe);
      }
    }
  } catch (err) {
    console.error('⚠️ Auto-start saved monitors error:', err.message);
  }
}

function sanitizeUsername(u) {
  return String(u || '').trim().replace(/^@+/, '').toLowerCase().replace(/[^a-z0-9._]/g, '');
}

function getSessionFile(username) {
  const safe = sanitizeUsername(username);
  return safe ? path.join(SESSIONS_DIR, `${safe}.json`) : null;
}

function getUserLogFile(baseName, username) {
  const safe = sanitizeUsername(username);
  return path.join(__dirname, safe ? `${baseName}-${safe}.json` : `${baseName}.json`);
}

function createIgClient(username) {
  const ig = new IgApiClient();
  ig.state.constants = {
    ...ig.state.constants,
    APP_VERSION: '315.0.0.29.109',
    APP_VERSION_CODE: '562817291',
    BLOKS_VERSION_ID: '5f56efad6821231c03eb4f6479f8e83df3f4817b6543f431fb9cfb07b55d2374',
  };
  ig.state.generateDevice(username);
  ig.state.deviceString = '33/13; 420dpi; 1080x2400; samsung; SM-G991B; o1s; exynos2100';
  ig.state.build = 'QP1A.190711.020';
  return ig;
}

async function saveIgSession(ig, username) {
  const safe = sanitizeUsername(username);
  const file = getSessionFile(safe);
  const sessionData = await ig.state.serialize();
  sessionData.constants = ig.state.constants;
  sessionData.deviceString = ig.state.deviceString;
  sessionData.savedAt = new Date().toISOString();
  fs.writeFileSync(file, JSON.stringify(sessionData, null, 2), 'utf-8');
  return safe;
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
// API ROUTES: Per-User Instagram Login & Session Storage (Company Staff)
// ==========================================================================
app.get('/api/auth/status', (req, res) => {
  const safe = sanitizeUsername(req.query.username);
  if (!safe) return res.json({ success: true, connected: false, monitorsRunning: false });
  const file = getSessionFile(safe);
  const exists = Boolean(file && fs.existsSync(file));
  let savedAt = null;
  if (exists) {
    try { savedAt = JSON.parse(fs.readFileSync(file, 'utf-8')).savedAt || null; } catch { }
  }
  return res.json({ success: true, connected: exists, username: safe, savedAt, monitorsRunning: activeMonitors.has(safe) });
});

app.post('/api/auth/connect', async (req, res) => {
  const safe = sanitizeUsername(req.body?.username);
  if (!safe) {
    return res.status(400).json({ success: false, error: 'Instagram username is required.' });
  }
  const file = getSessionFile(safe);
  const dmsDir = path.join(__dirname, `insta_session_dms_${safe}`);
  const hasSession = Boolean((file && fs.existsSync(file)) || fs.existsSync(dmsDir));
  if (!hasSession) {
    let hasCloudData = false;
    if (isMongoConnected()) {
      try {
        hasCloudData = Boolean(
          (await ReelScript.exists({ igUser: safe })) ||
          (await CommentLog.exists({ igUser: safe }))
        );
      } catch { }
    }
    if (hasCloudData) {
      return res.json({
        success: true,
        username: safe,
        monitorsRunning: false,
        monitorsStarted: false,
        cloudOnly: true,
        message: `Connected to @${safe} cloud data from MongoDB.`,
      });
    }
    return res.status(404).json({
      success: false,
      needsAdminSetup: true,
      error: `@${safe} is not set up on this server yet. Switch to "1-Time Admin Setup" on the server to log in once.`,
    });
  }
  if (file && !fs.existsSync(file)) {
    fs.writeFileSync(file, JSON.stringify({ username: safe, mode: 'puppeteer_dir', savedAt: new Date().toISOString() }, null, 2), 'utf-8');
  }
  const monitorsStarted = startUserMonitors(safe);
  return res.json({
    success: true,
    username: safe,
    monitorsRunning: activeMonitors.has(safe),
    monitorsStarted,
    message: `Connected to @${safe}! DM & Comment monitors active.`,
  });
});

app.post('/api/auth/browser-login', async (req, res) => {
  const safe = sanitizeUsername(req.body?.username);
  if (!safe) {
    return res.status(400).json({ success: false, error: 'Instagram username is required.' });
  }
  const puppeteer = await getPuppeteer();
  if (!puppeteer) {
    return res.status(500).json({ success: false, error: 'Chrome/Puppeteer is not installed on this server.' });
  }

  let browser = null;
  try {
    const dmsDir = path.join(__dirname, `insta_session_dms_${safe}`);
    browser = await puppeteer.launch({
      headless: false,
      userDataDir: dmsDir,
      defaultViewport: null,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--start-maximized'],
    });
    const page = await browser.newPage();
    await page.goto('https://www.instagram.com/accounts/login/', { waitUntil: 'domcontentloaded', timeout: 30000 });

    // Wait up to 3 minutes for the Admin/User to finish logging in manually in Chrome
    let loggedInCookies = null;
    for (let i = 0; i < 90; i++) {
      if (!browser.connected) break;
      const cookies = await page.cookies('https://www.instagram.com').catch(() => []);
      if (cookies.some(c => c.name === 'sessionid' && c.value)) {
        loggedInCookies = cookies;
        break;
      }
      await new Promise(r => setTimeout(r, 2000));
    }

    if (!loggedInCookies) {
      if (browser.connected) await browser.close();
      return res.status(408).json({ success: false, error: 'Login timed out or Chrome window was closed before completing login.' });
    }

    await browser.close();
    await seedOnePuppeteerDir(puppeteer, path.join(__dirname, `insta_session_comments_${safe}`), loggedInCookies);
    const file = getSessionFile(safe);
    fs.writeFileSync(file, JSON.stringify({ username: safe, mode: 'puppeteer_manual', savedAt: new Date().toISOString() }, null, 2), 'utf-8');
    const monitorsStarted = startUserMonitors(safe);
    return res.json({
      success: true,
      username: safe,
      monitorsStarted,
      message: `1-time setup complete for @${safe}! DM & Comment monitors started.`,
    });
  } catch (err) {
    if (browser) { try { await browser.close(); } catch {} }
    return res.status(500).json({ success: false, error: err.message || 'Could not open Chrome login window.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const rawUser = req.body?.username;
  const password = String(req.body?.password || '').trim();
  const safe = sanitizeUsername(rawUser);
  if (!safe || !password) {
    return res.status(400).json({ success: false, error: 'Instagram username and password are required.' });
  }

  // Use Mobile API (IgApiClient) first: avoids web reCAPTCHA, handles 2FA/Email OTP cleanly,
  // and injects real sessionid cookies into insta_session_dms_<user> & insta_session_comments_<user>.
  const ig = createIgClient(safe);
  try {
    try { await ig.simulate.preLoginFlow(); } catch { }
    const loggedInUser = await ig.account.login(safe, password);
    try { await ig.simulate.postLoginFlow(); } catch { }
    await saveIgSession(ig, safe);
    const monitorsStarted = await seedPuppeteerAndStartMonitors(ig, safe);
    return res.json({
      success: true,
      username: loggedInUser.username || safe,
      monitorsStarted,
      message: monitorsStarted
        ? 'Instagram logged in & DM/Comment monitors started!'
        : 'Instagram session saved!',
    });
  } catch (err) {
    if (err instanceof IgLoginTwoFactorRequiredError) {
      const info = err.response?.body?.two_factor_info || {};
      pendingAuths.set(safe, { ig, mode: '2fa', twoFactorIdentifier: info.two_factor_identifier, ts: Date.now() });
      return res.json({ success: false, requiresCode: true, mode: '2fa', username: safe, message: 'Enter your 6-digit 2FA code.' });
    }
    if (err instanceof IgCheckpointError) {
      try {
        await ig.challenge.auto(true);
        pendingAuths.set(safe, { ig, mode: 'challenge', ts: Date.now() });
        return res.json({ success: false, requiresCode: true, mode: 'challenge', username: safe, message: 'Instagram sent a verification code to your email/SMS. Enter it below.' });
      } catch (cErr) {
        return res.status(400).json({ success: false, error: `Challenge failed: ${cErr.message}` });
      }
    }
    return res.status(401).json({ success: false, error: err.message || 'Instagram login failed.' });
  }
});

app.post('/api/auth/verify', async (req, res) => {
  const safe = sanitizeUsername(req.body?.username);
  const code = String(req.body?.code || '').trim();
  const pending = pendingAuths.get(safe);
  if (!pending || !code) {
    return res.status(400).json({ success: false, error: 'No pending verification or empty code. Please login again.' });
  }
  try {
    if (pending.mode === '2fa') {
      await pending.ig.account.twoFactorLogin({
        username: safe,
        verificationCode: code,
        twoFactorIdentifier: pending.twoFactorIdentifier,
        verificationMethod: '1',
      });
    } else {
      await pending.ig.challenge.sendSecurityCode(code);
    }
    await saveIgSession(pending.ig, safe);
    pendingAuths.delete(safe);
    const monitorsStarted = await seedPuppeteerAndStartMonitors(pending.ig, safe);
    return res.json({
      success: true,
      username: safe,
      monitorsStarted,
      message: monitorsStarted
        ? 'Verified & DM/Comment monitors started!'
        : 'Verified and Instagram session saved!',
    });
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message || 'Verification failed.' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  const safe = sanitizeUsername(req.body?.username);
  stopUserMonitors(safe);
  const file = getSessionFile(safe);
  if (file && fs.existsSync(file)) {
    try { fs.unlinkSync(file); } catch { }
  }
  const pending = pendingAuths.get(safe);
  if (pending?.browser) { try { pending.browser.close(); } catch { } }
  pendingAuths.delete(safe);
  return res.json({ success: true });
});

// ==========================================================================
// API ROUTE: Fetch Real-Time Logged Reel Comments for Frontend UI
// ==========================================================================
app.get('/api/comments', async (req, res) => {
  ensureUserMonitors(req.query.username);
  const username = sanitizeUsername(req.query.username) || 'default';
  const logFile = getUserLogFile('comments-log', req.query.username);
  try {
    if (isMongoConnected()) {
      const docs = await CommentLog.find({ igUser: username })
        .sort({ timestamp: 1, createdAt: 1 })
        .limit(500)
        .lean();
      if (docs.length > 0) {
        return res.json({ success: true, comments: docs, source: 'mongodb' });
      }
    }
    if (fs.existsSync(logFile)) {
      const raw = fs.readFileSync(logFile, 'utf-8');
      const data = JSON.parse(raw || '[]');
      return res.json({ success: true, comments: data, source: 'json' });
    }
    return res.json({ success: true, comments: [], source: isMongoConnected() ? 'mongodb' : 'json' });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, comments: [] });
  }
});

app.post('/api/comments/sync', async (req, res) => {
  if (process.env.SYNC_SECRET && req.headers['x-sync-secret'] !== process.env.SYNC_SECRET) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }
  const rawUser = req.query.username || req.headers['x-ig-user'];
  const username = sanitizeUsername(rawUser) || 'default';
  const logFile = getUserLogFile('comments-log', rawUser);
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

      if (isMongoConnected()) {
        const filter = item.commentId
          ? { igUser: username, commentId: String(item.commentId) }
          : { igUser: username, username: item.username || '', text: item.text || '', time: item.time || '' };
        await CommentLog.findOneAndUpdate(
          filter,
          {
            $set: {
              ...item,
              igUser: username,
              commentId: item.commentId ? String(item.commentId) : undefined,
              timestamp: item.timestamp || Date.now(),
            },
          },
          { upsert: true, new: true }
        );
      }
    }
    fs.writeFileSync(logFile, JSON.stringify(logs.slice(-500), null, 2), 'utf-8');
    return res.json({ success: true, count: logs.length, mongoSaved: isMongoConnected() });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ==========================================================================
// API ROUTE: Fetch Real-Time Logged Direct Messages & Reels for Frontend UI
// ==========================================================================
app.get('/api/dms', async (req, res) => {
  ensureUserMonitors(req.query.username);
  const username = sanitizeUsername(req.query.username) || 'default';
  const dmsFile = getUserLogFile('dms-log', req.query.username);
  try {
    if (isMongoConnected()) {
      const docs = await ReelScript.find({ igUser: username })
        .sort({ timestamp: -1, createdAt: -1 })
        .limit(500)
        .lean();
      if (docs.length > 0) {
        return res.json({ success: true, dms: docs, source: 'mongodb' });
      }
    }
    if (fs.existsSync(dmsFile)) {
      const raw = fs.readFileSync(dmsFile, 'utf-8');
      const data = JSON.parse(raw || '[]');
      return res.json({ success: true, dms: data.slice().reverse(), source: 'json' });
    }
    return res.json({ success: true, dms: [], source: isMongoConnected() ? 'mongodb' : 'json' });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, dms: [] });
  }
});

app.get('/api/scripts', async (req, res) => {
  const username = sanitizeUsername(req.query.username) || 'default';
  const dmsFile = getUserLogFile('dms-log', req.query.username);
  try {
    if (isMongoConnected()) {
      const docs = await ReelScript.find({
        igUser: username,
        hasReel: true,
        'reel.aiAnalysis': { $exists: true, $ne: '' },
      })
        .sort({ timestamp: -1, createdAt: -1 })
        .limit(500)
        .lean();
      return res.json({ success: true, scripts: docs, source: 'mongodb' });
    }
    if (fs.existsSync(dmsFile)) {
      const raw = fs.readFileSync(dmsFile, 'utf-8');
      const data = JSON.parse(raw || '[]');
      const scripts = data.filter((d) => d.hasReel && d.reel?.aiAnalysis).slice().reverse();
      return res.json({ success: true, scripts, source: 'json' });
    }
    return res.json({ success: true, scripts: [], source: 'json' });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, scripts: [] });
  }
});

app.post('/api/dms/sync', async (req, res) => {
  if (process.env.SYNC_SECRET && req.headers['x-sync-secret'] !== process.env.SYNC_SECRET) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }
  const rawUser = req.query.username || req.headers['x-ig-user'];
  const username = sanitizeUsername(rawUser) || 'default';
  const dmsFile = getUserLogFile('dms-log', rawUser);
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

      if (isMongoConnected()) {
        const filter = entry.reel?.shortcode
          ? { igUser: username, 'reel.shortcode': entry.reel.shortcode }
          : { igUser: username, sender: entry.sender || '', text: entry.text || '' };
        const updateDoc = {
          igUser: username,
          id: entry.id,
          sender: entry.sender || '',
          text: entry.text || '',
          time: entry.time,
          timestamp: entry.timestamp || Date.now(),
          hasReel: Boolean(entry.hasReel),
        };
        if (entry.reel) {
          updateDoc.reel = entry.reel;
        }
        await ReelScript.findOneAndUpdate(
          filter,
          { $set: updateDoc },
          { upsert: true, new: true }
        );
        if (entry.reel?.fileName) {
          ensureVideoInGridFS(entry.reel.fileName).catch(() => {});
        }
      }
    }
    fs.writeFileSync(dmsFile, JSON.stringify(list.slice(-500), null, 2), 'utf-8');
    return res.json({ success: true, count: list.length, mongoSaved: isMongoConnected() });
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

// Serve downloaded video files statically to web player (with MongoDB GridFS fallback for Live)
app.use('/downloads', express.static(DOWNLOADS_DIR));

app.get('/downloads/:fileName', async (req, res) => {
  try {
    const bucket = getVideoBucket();
    const safeName = path.basename(String(req.params.fileName || ''));
    if (!bucket || !safeName) return res.status(404).end();
    const files = await bucket.find({ filename: safeName }).limit(1).toArray();
    if (!files.length) return res.status(404).end();

    const file = files[0];
    const total = file.length;
    const range = req.headers.range;

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? Math.min(parseInt(parts[1], 10), total - 1) : total - 1;
      if (Number.isNaN(start) || start >= total || start > end) {
        return res.status(416).set('Content-Range', `bytes */${total}`).end();
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': 'video/mp4',
      });
      bucket.openDownloadStream(file._id, { start, end: end + 1 }).pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': total,
        'Accept-Ranges': 'bytes',
        'Content-Type': 'video/mp4',
      });
      bucket.openDownloadStream(file._id).pipe(res);
    }
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok', server: 'ReelFetch API', mongoConnected: isMongoConnected() });
});

app.listen(PORT, () => {
  console.log(`=======================================================`);
  console.log(`🚀 ReelFetch Backend running on http://localhost:${PORT}`);
  console.log(`👉 Info API:     http://localhost:${PORT}/api/reel/info?url=...`);
  console.log(`👉 Download API: http://localhost:${PORT}/api/reel/download?videoUrl=...`);
  console.log(`=======================================================`);
  autoStartSavedUserMonitors();
});

