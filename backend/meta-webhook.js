import express from 'express';
import axios from 'axios';
import * as cheerio from 'cheerio';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// -------------------------------------------------------------
// Meta Credentials
// -------------------------------------------------------------
const PAGE_ACCESS_TOKEN = process.env.PAGE_ACCESS_TOKEN || 'EAAfWAvAc6qUBS3uyRvlV8RoN2gTKADoFHAT2noAgi8QnVMx7411IR6h6LZBUobIAS56cxogn1rAiMhDATQJ9QqHJSFK1RZBRseXWo6E8UsnCOUDn5NZBCw37bnyhjaqAboh6ehTu3nPxWTO9d0gCzjcGXfkEwq2U7UvZBA13UPMyVSsMQvtrYpv6cU7O1bkRKJFZCl3u4PB013LhJqduiRb8rxvlbgRRi6BTRFHIZA';
const PAGE_ID = '1414552015077806';
const INSTAGRAM_ACCOUNT_ID = '17841468481248535';

// Secret token you choose to verify with Meta
const VERIFY_TOKEN = 'yash_reel_downloader_secret_2026';

// Download folder
const DOWNLOADS_DIR = path.join(__dirname, '..', 'downloads');
if (!fs.existsSync(DOWNLOADS_DIR)) {
  fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });
}

const downloadedShortcodes = new Set();
const app = express();
app.use(express.json());

// -------------------------------------------------------------
// Core Extraction Engine: Fetches HD MP4 CDN URL
// -------------------------------------------------------------
async function extractReelVideoUrl(shortcode) {
  const pageUrl = `https://www.instagram.com/reel/${shortcode}/`;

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

    // 1. Direct JSON video versions in SSR script
    const videoMatch = html.match(/"video_versions":(\[[^\]]+\])/);
    if (videoMatch && videoMatch[1]) {
      try {
        const versions = JSON.parse(videoMatch[1]);
        if (versions && versions.length > 0 && versions[0].url) {
          return versions[0].url;
        }
      } catch (e) {}
    }

    // 2. Direct MP4 CDN stream link in HTML
    const rawMp4 = html.match(/https:\\\/\\\/[^"'\\]+?\.mp4[^"'\\]*/);
    if (rawMp4 && rawMp4[0]) {
      return rawMp4[0].replace(/\\\//g, '/').replace(/\\u0026/g, '&');
    }

    // 3. OpenGraph meta fallback
    const ogVideo = $('meta[property="og:video"]').attr('content') || 
                    $('meta[property="og:video:secure_url"]').attr('content');
    if (ogVideo) return ogVideo;

  } catch (err) {
    console.error(`[Downloader] Extraction error for ${shortcode}:`, err.message);
  }

  return null;
}

// -------------------------------------------------------------
// Download Reel Stream to Disk
// -------------------------------------------------------------
async function downloadReelToDisk(shortcode, senderId) {
  if (!shortcode || downloadedShortcodes.has(shortcode)) {
    return;
  }
  downloadedShortcodes.add(shortcode);

  console.log('\n====================================================');
  console.log(`🎬 [REEL DETECTED VIA META WEBHOOK!]`);
  console.log(`👤 Sender ID: ${senderId}`);
  console.log(`🔗 Reel ID: ${shortcode}`);
  console.log(`⏳ Resolving high-definition MP4 from Instagram CDN...`);

  try {
    const videoUrl = await extractReelVideoUrl(shortcode);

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

      console.log(`✅ [DOWNLOAD COMPLETE!] 🎉`);
      console.log(`📁 File Saved: ${filePath}`);
      console.log(`📦 File Size: ${sizeMB} MB`);
      console.log('====================================================\n');

      // Send auto-reply to user on Instagram
      if (senderId && PAGE_ACCESS_TOKEN) {
        try {
          await axios.post(`https://graph.facebook.com/v21.0/me/messages`, {
            recipient: { id: senderId },
            message: { text: `✅ Your Reel (${shortcode}) has been downloaded successfully!` },
          }, {
            params: { access_token: PAGE_ACCESS_TOKEN }
          });
          console.log(`💬 Auto-reply sent to user (${senderId}) on Instagram!`);
        } catch (replyErr) {
          // Reply is optional
        }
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
// Meta Webhook Verification (GET /webhook)
// Meta sends hub.challenge to verify our endpoint
// -------------------------------------------------------------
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

// -------------------------------------------------------------
// Meta Webhook Events (POST /webhook)
// Receives incoming DMs, Reels, and attachments in real time
// -------------------------------------------------------------
app.post('/webhook', async (req, res) => {
  res.status(200).send('EVENT_RECEIVED');

  try {
    const body = req.body;

    if (body.object === 'instagram' || body.object === 'page') {
      for (const entry of body.entry || []) {
        // Direct messages
        for (const event of entry.messaging || []) {
          const senderId = event.sender?.id;
          const message = event.message;

          if (!message) continue;

          // 1. Text message
          if (message.text) {
            console.log(`💬 [INCOMING MESSAGE via Meta API] (${senderId}): "${message.text}"`);

            // Check if text has a reel link
            const match = message.text.match(/(?:reels?|p)\/([A-Za-z0-9_-]+)/);
            if (match && match[1]) {
              downloadReelToDisk(match[1], senderId);
            }
          }

          // 2. Attachments (Shared Reel, Video, or Link)
          if (message.attachments) {
            for (const att of message.attachments) {
              const url = att.payload?.url || '';
              console.log(`📎 [ATTACHMENT RECEIVED] Type: ${att.type} | URL: ${url}`);

              const match = url.match(/(?:reels?|p)\/([A-Za-z0-9_-]+)/);
              if (match && match[1]) {
                downloadReelToDisk(match[1], senderId);
              }
            }
          }
        }
      }
    }
  } catch (err) {
    console.error('Error processing webhook payload:', err.message);
  }
});

// -------------------------------------------------------------
// Helper: Subscribe Facebook Page to Webhooks
// -------------------------------------------------------------
async function subscribePageToApp() {
  try {
    const res = await axios.post(
      `https://graph.facebook.com/v21.0/${PAGE_ID}/subscribed_apps`,
      null,
      {
        params: {
          subscribed_fields: 'messages,messaging_postbacks,message_reactions',
          access_token: PAGE_ACCESS_TOKEN,
        }
      }
    );
    if (res.data && res.data.success) {
      console.log('✅ Page "Softwaretest" successfully subscribed to Instagram Webhooks!');
    }
  } catch (err) {
    // If not subscribed yet, that's fine
  }
}

// -------------------------------------------------------------
// Start Server
// -------------------------------------------------------------
const PORT = process.env.PORT || 5000;
app.listen(PORT, async () => {
  console.log('\n====================================================');
  console.log('🚀 META INSTAGRAM WEBHOOK SERVER RUNNING');
  console.log(`📡 Local Port: ${PORT}`);
  console.log(`🔐 Verify Token: ${VERIFY_TOKEN}`);
  console.log(`📁 Download Target: ${DOWNLOADS_DIR}`);
  console.log('====================================================\n');

  await subscribePageToApp();
});

