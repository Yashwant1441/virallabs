import puppeteer from 'puppeteer';
import path from 'path';
import fs from 'fs';
import http from 'http';
import { fileURLToPath } from 'url';
import axios from 'axios';
import * as cheerio from 'cheerio';
import { TwelveLabs } from 'twelvelabs-js';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.join(__dirname, '.env') });

// Initialize Twelve Labs AI Client
const twelveLabsClient = process.env.TWELVE_LABS_API_KEY
  ? new TwelveLabs({ apiKey: process.env.TWELVE_LABS_API_KEY })
  : null;

if (twelveLabsClient) {
  console.log('🤖 Twelve Labs Video AI Client Initialized (Pegasus 1.5 ready).');
}

// Session storage folder (dedicated DMs profile to prevent locks)
const IG_USER = (process.env.IG_USER || '').trim().replace(/^@+/, '').toLowerCase();
const SESSION_DIR = path.join(__dirname, IG_USER ? `insta_session_dms_${IG_USER}` : 'insta_session_dms');

// Clear stale lock files if left over from a previous crash
const lockFiles = ['DevToolsActivePort', 'lockfile', 'SingletonLock', 'SingletonCookie', 'SingletonSocket'];
for (const file of lockFiles) {
  try {
    const p = path.join(SESSION_DIR, file);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch (e) {}
}

// Download destination folder
const DOWNLOADS_DIR = path.join(__dirname, '..', 'downloads');
if (!fs.existsSync(DOWNLOADS_DIR)) {
  fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });
}

// Track already-downloaded Reels so we NEVER re-download
const downloadedShortcodes = new Set();
try {
  const existingFiles = fs.readdirSync(DOWNLOADS_DIR);
  for (const file of existingFiles) {
    const match = file.match(/reel_([A-Za-z0-9_-]+)/);
    if (match && match[1]) {
      downloadedShortcodes.add(match[1]);
    }
  }
} catch (e) {}

// Track processed message signatures so we don't repeat logs
const processedMessages = new Set();

// Path to store incoming direct messages
const DMS_LOG_FILE = path.join(__dirname, IG_USER ? `dms-log-${IG_USER}.json` : 'dms-log.json');
const REMOTE_API_URL = (process.env.REMOTE_API_URL || 'https://virallabs.onrender.com').replace(/\/+$/, '');

function pushDmToRemote(payload) {
  const headers = process.env.SYNC_SECRET ? { 'x-sync-secret': process.env.SYNC_SECRET } : {};
  const qs = IG_USER ? `?username=${encodeURIComponent(IG_USER)}` : '';
  axios.post(`${REMOTE_API_URL}/api/dms/sync${qs}`, payload, { headers, timeout: 10000 }).catch(() => {});
}

// Initial sync of existing local DMs on startup
try {
  if (fs.existsSync(DMS_LOG_FILE)) {
    const existingDms = JSON.parse(fs.readFileSync(DMS_LOG_FILE, 'utf-8') || '[]');
    if (Array.isArray(existingDms) && existingDms.length > 0) pushDmToRemote(existingDms.slice(-100));
  }
} catch {}

function recordDmEvent(entry) {
  try {
    let list = [];
    if (fs.existsSync(DMS_LOG_FILE)) {
      try {
        list = JSON.parse(fs.readFileSync(DMS_LOG_FILE, 'utf-8'));
      } catch (err) {
        list = [];
      }
    }
    const idx = list.findIndex(item => {
      if (entry.reel && item.reel && item.reel.shortcode === entry.reel.shortcode) return true;
      return item.sender === entry.sender && item.text === entry.text;
    });

    if (idx >= 0) {
      list[idx] = { ...list[idx], ...entry };
    } else {
      list.push(entry);
    }
    fs.writeFileSync(DMS_LOG_FILE, JSON.stringify(list, null, 2), 'utf-8');
    pushDmToRemote(entry);
  } catch (err) {}
}

// Embedded local HTTP server on port 5000 to feed UI
try {
  const apiServer = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }

    const parsedUrl = new URL(req.url, 'http://localhost:5000');
    const pathname = parsedUrl.pathname;

    if (pathname === '/api/dms') {
      res.setHeader('Content-Type', 'application/json');
      let items = [];
      if (fs.existsSync(DMS_LOG_FILE)) {
        try {
          items = JSON.parse(fs.readFileSync(DMS_LOG_FILE, 'utf-8'));
        } catch (e) {
          items = [];
        }
      }
      res.writeHead(200);
      return res.end(JSON.stringify({ success: true, dms: items }));
    }

    if (pathname.startsWith('/downloads/')) {
      const fileName = path.basename(pathname);
      const filePath = path.join(DOWNLOADS_DIR, fileName);

      if (fs.existsSync(filePath)) {
        const stat = fs.statSync(filePath);
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Content-Length': stat.size,
          'Accept-Ranges': 'bytes',
        });
        return fs.createReadStream(filePath).pipe(res);
      } else {
        res.writeHead(404);
        return res.end('File not found');
      }
    }

    res.writeHead(404);
    res.end();
  });

  apiServer.listen(5000, () => {
    console.log('📡 DM Dashboard API active on http://localhost:5000');
  });
  apiServer.on('error', () => {});
} catch (e) {}

// -------------------------------------------------------------
// Convert Instagram Media ID to Shortcode (Base64url algorithm)
// -------------------------------------------------------------
function idToShortcode(id) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let shortcode = '';
  let num = BigInt(id);
  while (num > 0n) {
    const remainder = num % 64n;
    shortcode = alphabet[Number(remainder)] + shortcode;
    num = num / 64n;
  }
  return shortcode;
}

// Extract Reel Shortcode from an image URL with ig_cache_key
function extractShortcodeFromUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    const cacheKey = u.searchParams.get('ig_cache_key');
    if (!cacheKey) return null;

    // Cache key format: <Base64ID>.2-...
    const b64Part = cacheKey.split('.')[0];
    const mediaId = Buffer.from(b64Part, 'base64').toString('ascii');
    if (!/^\d+$/.test(mediaId)) return null;

    return idToShortcode(mediaId);
  } catch (e) {
    return null;
  }
}

// -------------------------------------------------------------
// Core Extraction Engine: Fetches HD MP4 CDN URL
// -------------------------------------------------------------
async function extractReelVideoUrl(shortcode, page = null) {
  const pageUrl = `https://www.instagram.com/reel/${shortcode}/`;

  // Method 1: Scrape SSR HTML via Facebook crawler UA
  try {
    const response = await axios.get(pageUrl, {
      headers: {
        'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      timeout: 10000,
    });

    const html = response.data;
    const $ = cheerio.load(html);

    // Direct JSON video versions in SSR script
    const videoMatch = html.match(/"video_versions":(\[[^\]]+\])/);
    if (videoMatch && videoMatch[1]) {
      try {
        const versions = JSON.parse(videoMatch[1]);
        if (versions && versions.length > 0 && versions[0].url) {
          return versions[0].url;
        }
      } catch (e) {}
    }

    // Direct MP4 CDN stream link in HTML
    const rawMp4 = html.match(/https:\\\/\\\/[^"'\\]+?\.mp4[^"'\\]*/);
    if (rawMp4 && rawMp4[0]) {
      return rawMp4[0].replace(/\\\//g, '/').replace(/\\u0026/g, '&');
    }

    // OpenGraph meta fallback
    const ogVideo = $('meta[property="og:video"]').attr('content') || 
                    $('meta[property="og:video:secure_url"]').attr('content');
    if (ogVideo) return ogVideo;

  } catch (err) {}

  // Method 2: Use Puppeteer logged-in session to query Instagram GraphQL
  if (page) {
    try {
      const videoUrl = await page.evaluate(async (sc) => {
        try {
          const res = await fetch(`https://www.instagram.com/reel/${sc}/?__a=1&__d=dis`, {
            headers: { 'X-Requested-With': 'XMLHttpRequest' },
          });
          const json = await res.json();
          if (json?.items?.[0]?.video_versions?.[0]?.url) {
            return json.items[0].video_versions[0].url;
          }
          if (json?.graphql?.shortcode_media?.video_url) {
            return json.graphql.shortcode_media.video_url;
          }
        } catch (e) {}
        return null;
      }, shortcode);

      if (videoUrl) return videoUrl;
    } catch (e) {}
  }

  return null;
}

// -------------------------------------------------------------
// Twelve Labs Deep Video AI Engine (Pegasus 1.5)
// -------------------------------------------------------------
async function analyzeVideoWithTwelveLabs(filePath) {
  if (!twelveLabsClient) return null;
  let assetId = null;
  try {
    console.log(`\n🤖 [TWELVE LABS AI] Uploading Reel for deep video analysis...`);
    const asset = await twelveLabsClient.assets.create({
      method: 'direct',
      file: fs.createReadStream(filePath),
    });
    assetId = asset?.id;

    let readyAsset = await twelveLabsClient.assets.retrieve(asset.id);
    let attempts = 0;
    while (readyAsset.status !== 'ready' && readyAsset.status !== 'failed' && attempts < 25) {
      await new Promise((r) => setTimeout(r, 3000));
      readyAsset = await twelveLabsClient.assets.retrieve(asset.id);
      attempts++;
    }

    if (readyAsset.status !== 'ready') {
      console.log(`⚠️ Twelve Labs asset processing status: ${readyAsset.status}`);
      return null;
    }

    console.log(`🧠 [TWELVE LABS AI] Generating deep virality breakdown & upgraded recreation blueprint with Pegasus 1.5...`);
    const masterPrompt = [
      'Analyze this Instagram Reel in depth and provide a masterclass breakdown formatted in clean markdown:',
      '',
      '1. 🪝 3-Second Retention Hook:',
      '   - Identify the visual pattern interrupt and verbal hook in the first 0:00–0:03.',
      '   - What makes a scrolling user stop immediately?',
      '',
      '2. 🚀 DEEP VIRALITY & ALGORITHM BREAKDOWN (High Focus):',
      '   - Psychological Triggers: Why do viewers share this in DMs, tag friends, or save it? (Relatability, humor, shock value, debate, curiosity gap).',
      '   - Algorithm Retention Mechanics: How does the pacing, watch-time curve, and looping factor trick the algorithm into pushing this to more feeds?',
      '   - Emotional Payoff: What is the exact moment the viewer feels satisfied, surprised, or entertained?',
      '',
      '3. 🎬 Scene-by-Scene Visual Breakdown:',
      '   - Chronological breakdown with timestamps (e.g. 00:00–00:04).',
      '   - Visuals, actor gestures, expressions, camera angles (close-up, pan, zoom), and on-screen text/stickers.',
      '',
      '4. 🗣️ Dialogue & Audio Transcription:',
      '   - Exact word-for-word spoken dialogue.',
      '   - Background music vibe, audio trends, and sound effect (SFX) cues.',
      '',
      '5. 🎥 UPGRADED RECREATION BLUEPRINT (High Focus — How to Make it 10x Better):',
      '   - Production Shooting Script: Step-by-step shooting plan (Shot list, camera movements, actor cues, lines).',
      '   - "How to Make It Better": Give 3 specific actionable upgrades to beat the original:',
      '     * A stronger opening twist or faster pacing.',
      '     * Better visual quality/lighting/prop adjustments.',
      '     * An alternative or punchier ending that boosts comments and shares even more.',
      '',
      '6. 📱 Ready-to-Post Captions & Hashtags:',
      '   - 3 high-converting caption options (short & punchy, question-based, controversial).',
      '   - 10 targeted, trending hashtags.',
    ].join('\n');

    const result = await twelveLabsClient.analyze({
      modelName: 'pegasus1.5',
      video: { type: 'asset_id', assetId: asset.id },
      promptV2: {
        inputText: masterPrompt,
      },
    });

    console.log(`✨ [TWELVE LABS AI] Deep Virality Analysis & Upgraded Script Generated Successfully! 🎉\n`);
    return result.data || null;
  } catch (err) {
    console.error(`⚠️ Twelve Labs analysis error:`, err.message);
    return null;
  } finally {
    // Auto-clean asset from Twelve Labs cloud storage to keep 3 GB space free
    if (assetId) {
      try {
        await twelveLabsClient.assets.delete(assetId);
        console.log(`🧹 [TWELVE LABS AI] Asset ${assetId} deleted from cloud storage to keep 3 GB space free.`);
      } catch (delErr) {
        console.log(`⚠️ Note: Cloud asset cleanup warning:`, delErr.message);
      }
    }
  }
}

// -------------------------------------------------------------
// Download Stream directly to local disk
// -------------------------------------------------------------
async function downloadReelToDisk(shortcode, sender = 'User', page = null) {
  if (!shortcode || downloadedShortcodes.has(shortcode)) {
    return;
  }
  downloadedShortcodes.add(shortcode);

  console.log('\n====================================================');
  console.log(`🎬 [NEW REEL DETECTED IN DM!]`);
  console.log(`👤 Shared by: ${sender}`);
  console.log(`🔗 Reel URL: https://www.instagram.com/reel/${shortcode}/`);
  console.log(`⏳ Resolving high-definition MP4 from Instagram CDN...`);

  try {
    const videoUrl = await extractReelVideoUrl(shortcode, page);

    if (!videoUrl) {
      console.log(`⚠️  Could not extract video stream for Reel ${shortcode} (may be private or expired).`);
      console.log('====================================================\n');
      return;
    }

    const fileName = `reel_${shortcode}_${Date.now()}.mp4`;
    const filePath = path.join(DOWNLOADS_DIR, fileName);

    console.log(`⬇️  Downloading video file to disk...`);

    const writer = fs.createWriteStream(filePath);
    const streamRes = await axios({
      url: videoUrl,
      method: 'GET',
      responseType: 'stream',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': '*/*',
      },
      timeout: 30000,
    });

    streamRes.data.pipe(writer);

    writer.on('finish', async () => {
      const stats = fs.statSync(filePath);
      const sizeMB = (stats.size / (1024 * 1024)).toFixed(2);
      const entryId = String(Date.now());

      console.log(`✅ [DOWNLOAD COMPLETE!] 🎉`);
      console.log(`📁 File Saved: ${filePath}`);
      console.log(`📦 File Size: ${sizeMB} MB`);
      console.log('====================================================\n');

      recordDmEvent({
        id: entryId,
        sender,
        text: `Shared Reel (${shortcode})`,
        time: new Date().toLocaleTimeString(),
        hasReel: true,
        reel: {
          shortcode,
          url: `https://www.instagram.com/reel/${shortcode}/`,
          fileName,
          fileSizeMB: sizeMB,
          aiStatus: twelveLabsClient ? 'ANALYZING...' : 'NOT_CONFIGURED',
        },
      });

      // Trigger Twelve Labs Video Analysis asynchronously
      if (twelveLabsClient) {
        analyzeVideoWithTwelveLabs(filePath).then((aiText) => {
          if (aiText) {
            recordDmEvent({
              id: entryId,
              sender,
              text: `Shared Reel (${shortcode})`,
              time: new Date().toLocaleTimeString(),
              hasReel: true,
              reel: {
                shortcode,
                url: `https://www.instagram.com/reel/${shortcode}/`,
                fileName,
                fileSizeMB: sizeMB,
                aiStatus: 'READY',
                aiAnalysis: aiText,
              },
            });
          }
        }).catch(() => {});
      }
    });

    writer.on('error', (err) => {
      console.error(`❌ File write error:`, err.message);
      console.log('====================================================\n');
    });

  } catch (err) {
    console.error(`❌ Download failed:`, err.message);
    console.log('====================================================\n');
  }
}

// -------------------------------------------------------------
// Helper: Random human jitter (min to max ms)
// -------------------------------------------------------------
function randomJitter(minMs = 11000, maxMs = 15000) {
  return Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
}

// -------------------------------------------------------------
// Humanized DM & Reel Monitor Engine
// -------------------------------------------------------------
async function startDmMonitor() {
  console.log('\n====================================================');
  console.log('📡 INSTAGRAM DIRECT CHAT & AUTO-DOWNLOADER (HUMANIZED)');
  console.log('⏱️ Cadence: 11–15s Human Glance Cycle (Zero Robotic Loops)');
  console.log('🛡️ Zero Old Reel Downloads - Exact Sender & Text Logging');
  console.log(`📁 Download Target: ${DOWNLOADS_DIR}`);
  console.log('====================================================\n');

  const isLinux = process.platform === 'linux';
  const isHeadless = process.env.HEADLESS === 'true' || isLinux;

  let executablePath = undefined;
  if (isLinux) {
    const commonPaths = ['/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome-stable'];
    for (const p of commonPaths) {
      if (fs.existsSync(p)) {
        executablePath = p;
        break;
      }
    }
  }

  const browser = await puppeteer.launch({
    headless: isHeadless ? 'new' : false,
    executablePath,
    defaultViewport: isHeadless ? { width: 1280, height: 800 } : null,
    userDataDir: SESSION_DIR,
    args: [
      '--start-maximized',
      '--disable-blink-features=AutomationControlled',
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
    ],
  });

  const pages = await browser.pages();
  const page = pages.length > 0 ? pages[0] : await browser.newPage();

  await page.setUserAgent(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36'
  );

  console.log('🌐 Loading Instagram Direct Inbox...');
  await page.goto('https://www.instagram.com/direct/inbox/', {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });

  // Wait 4 seconds for inbox to initialize
  await new Promise(r => setTimeout(r, 4000));

  console.log(`✅ Loaded ${downloadedShortcodes.size} already-downloaded Reel(s) from disk.`);
  console.log('🤖 Humanized Inbox Scanner Armed.');
  console.log('👀 Watching for incoming unread messages & Reels every 11–15 seconds...\n');

  let isScanning = false;

  async function checkInboxForUnread() {
    if (isScanning) return;
    isScanning = true;

    try {
      // 1. Auto-dismiss any "Not Now" dialogs
      await page.evaluate(() => {
        const buttons = Array.from(document.querySelectorAll('button'));
        for (const b of buttons) {
          if (b.innerText?.trim() === 'Not Now') {
            b.click();
            break;
          }
        }
      });

      // 2. Scan sidebar for the exact "Unread" blue dot indicator
      const unreadScan = await page.evaluate(() => {
        // Clear any previous target tags
        const oldTargets = document.querySelectorAll('[data-target-unread]');
        for (const o of oldTargets) o.removeAttribute('data-target-unread');

        // Look for the exact hidden <div ...>Unread</div> inside the blue dot
        const allDivsAndSpans = Array.from(document.querySelectorAll('div, span'));
        let found = null;

        for (const el of allDivsAndSpans) {
          const directText = el.innerText?.trim();
          if (directText === 'Unread') {
            // Traverse up to find the clickable row
            let parent = el;
            while (parent && parent !== document.body) {
              if (
                parent.tagName === 'A' ||
                parent.getAttribute('role') === 'button' ||
                parent.getAttribute('role') === 'listitem' ||
                parent.getAttribute('tabindex') === '0'
              ) {
                break;
              }
              parent = parent.parentElement;
            }

            const targetRow = parent || el;
            targetRow.dataset.targetUnread = 'true';

            // Extract sender name
            const containerText = targetRow.innerText || '';
            const senderName = containerText.split('\n')[0]?.trim() || 'User';

            found = {
              hasUnread: true,
              senderName,
            };
            break;
          }
        }

        const isChatOpen = window.location.pathname.includes('/direct/t/') || 
                           !!document.querySelector('textarea, div[role="textbox"][contenteditable="true"]');

        return {
          unreadFound: found,
          isChatOpen,
        };
      });

      const nowTime = new Date().toLocaleTimeString();

      // Case 1: Unread dot detected -> Open chat using native Puppeteer click!
      if (unreadScan.unreadFound) {
        console.log(`\n\n🔵 [UNREAD CHAT DETECTED!]`);
        console.log(`👤 Contact: ${unreadScan.unreadFound.senderName}`);
        console.log(`👆 Opening conversation...`);

        // Use Puppeteer's native OS-level click on the element
        const targetHandle = await page.$('[data-target-unread="true"]');
        if (targetHandle) {
          await targetHandle.click();
        } else {
          // Fallback JavaScript click
          await page.evaluate(() => {
            const el = document.querySelector('[data-target-unread="true"]');
            if (el) el.click();
          });
        }

        // Wait 3.5 seconds for messages to load
        await new Promise(r => setTimeout(r, 3500));
      }

      // Case 2: Inspect the open chat (either just auto-opened, or open manually)
      const currentUrl = page.url();
      if (currentUrl.includes('/direct/t/') || unreadScan.isChatOpen || unreadScan.unreadFound) {
        const chatData = await page.evaluate(() => {
          let contact = 'Contact';
          const headers = Array.from(document.querySelectorAll('header span, header h2, h2, [role="heading"]'));
          for (const h of headers) {
            const t = h.innerText?.trim();
            if (t && !['active now', 'messages', 'instagram', 'requests'].includes(t.toLowerCase()) && !t.toLowerCase().startsWith('active ')) {
              contact = t;
              break;
            }
          }

          // Reel thumbnails
          const allImages = Array.from(document.querySelectorAll('img[src*="ig_cache_key"]'));
          const reelSrcs = allImages.map(img => img.src);

          // Text message bubbles
          const bubbles = Array.from(document.querySelectorAll('div[dir="auto"], span[dir="auto"]')).filter(el => {
            if (el.querySelector('div[dir="auto"], span[dir="auto"]')) return false;
            const t = el.innerText?.trim() || '';
            const lower = t.toLowerCase();
            if (!t || t.length > 500) return false;
            if (['typing...', 'typing', 'messages', 'requests', 'active now', 'seen', 'delivered', 'sent', 'new messages', 'unread'].includes(lower)) return false;
            if (lower.startsWith('active ') || lower.includes('seen ') || lower.includes('seen just now')) return false;
            if (lower.includes('double tap to like') || lower.includes('tap to chat')) return false;
            if (/^\d{1,2}:\d{2}\s*(?:am|pm)?$/i.test(lower)) return false;
            if (/^(?:mon|tue|wed|thu|fri|sat|sun)\s+\d{1,2}:\d{2}\s*(?:am|pm)?$/i.test(lower)) return false;
            if (/^\d+[mhdws]$/i.test(lower)) return false;
            return true;
          });

          const latestText = bubbles.length > 0 ? bubbles[bubbles.length - 1].innerText.trim() : null;

          return {
            contact,
            latestText,
            reelSrcs,
          };
        });

        // Process latest message text
        if (chatData.latestText) {
          const sig = `${chatData.contact}_${chatData.latestText}`;
          if (!processedMessages.has(sig)) {
            processedMessages.add(sig);
            console.log(`\n💬 [INCOMING MESSAGE] (${nowTime}) ${chatData.contact}: "${chatData.latestText}"`);

            recordDmEvent({
              id: String(Date.now()),
              sender: chatData.contact,
              text: chatData.latestText,
              time: nowTime,
              hasReel: false,
            });

            // If text contains a reel link, download it
            const linkMatch = chatData.latestText.match(/instagram\.com\/(?:reel|reels|p)\/([A-Za-z0-9_-]+)/);
            if (linkMatch && linkMatch[1]) {
              await downloadReelToDisk(linkMatch[1], chatData.contact, page);
            }
          }
        }

        // Process latest Reel card
        if (chatData.reelSrcs && chatData.reelSrcs.length > 0) {
          const latestReelSrc = chatData.reelSrcs[chatData.reelSrcs.length - 1];
          const shortcode = extractShortcodeFromUrl(latestReelSrc);

          if (shortcode && !downloadedShortcodes.has(shortcode)) {
            await downloadReelToDisk(shortcode, chatData.contact, page);
          }
        }
      }

      // If nothing unread, print quiet glance status
      if (!unreadScan.unreadFound) {
        process.stdout.write(`\r⏳ [${nowTime}] Inbox quiet · 0 unread messages · (Next glance in ~13s)`);
      }

    } catch (err) {
      // Quiet fail-safe
    } finally {
      isScanning = false;
      const nextDelay = randomJitter(11000, 15000);
      setTimeout(checkInboxForUnread, nextDelay);
    }
  }

  // Start the first human glance
  setTimeout(checkInboxForUnread, 2000);
}

startDmMonitor().catch((err) => {
  console.error('❌ Monitor error:', err.message);
});
