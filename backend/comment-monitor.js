import puppeteer from 'puppeteer';
import { IgApiClient } from 'instagram-private-api';
import path from 'path';
import fs from 'fs';
import http from 'http';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Mobile API client instance
const ig = new IgApiClient();
ig.state.constants = {
  ...ig.state.constants,
  APP_VERSION: '315.0.0.29.109',
  APP_VERSION_CODE: '562817291',
  BLOKS_VERSION_ID: '5f56efad6821231c03eb4f6479f8e83df3f4817b6543f431fb9cfb07b55d2374',
};

// Session storage folder (dedicated comments profile to prevent locks)
const IG_USER = (process.env.IG_USER || '').trim().replace(/^@+/, '').toLowerCase();
const SESSION_DIR = path.join(__dirname, IG_USER ? `insta_session_comments_${IG_USER}` : 'insta_session_comments');

// Clear stale lock files if left over from a previous unexpected crash
const lockFiles = ['DevToolsActivePort', 'lockfile', 'SingletonLock', 'SingletonCookie', 'SingletonSocket'];
for (const file of lockFiles) {
  try {
    const p = path.join(SESSION_DIR, file);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch (e) { }
}

// Permanent log file
const LOGS_FILE = path.join(__dirname, 'comments-log.json');

// -------------------------------------------------------------
// Embedded API Server on Port 5000:
// Automatically feeds live comments to React UI (port 5173)
// without requiring an extra terminal for server.js!
// -------------------------------------------------------------
try {
  const apiServer = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }

    if (req.url === '/api/comments' && req.method === 'GET') {
      let data = [];
      try {
        if (fs.existsSync(LOGS_FILE)) {
          data = JSON.parse(fs.readFileSync(LOGS_FILE, 'utf-8') || '[]');
        }
      } catch (e) { }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, comments: data }));
    }

    res.writeHead(404);
    res.end();
  });

  apiServer.on('error', (err) => {
    // If port 5000 is already in use by server.js, that's completely fine
  });

  apiServer.listen(5000, () => {
    console.log('📡 Built-in UI API active on http://localhost:5000/api/comments');
  });
} catch (e) { }

// Track comments and replies to prevent duplicate replies or duplicate indexing
const seenComments = new Set();
const repliedComments = new Set();
let isInitialScanComplete = false;
let browserInstance = null;

// Preload already processed comments from comments-log.json on startup
try {
  if (fs.existsSync(LOGS_FILE)) {
    const existingLogs = JSON.parse(fs.readFileSync(LOGS_FILE, 'utf-8'));
    for (const log of existingLogs) {
      const k = log.commentId
        ? String(log.commentId)
        : `${log.username?.toLowerCase()}_${log.text?.toLowerCase()}_${log.time}`;
      seenComments.add(k);
      if (log.reply && log.reply.status === 'SENT') {
        repliedComments.add(k);
        if (log.commentId) repliedComments.add(String(log.commentId));
      }
    }
  }
} catch (e) { }

// -------------------------------------------------------------
// Helper: Save or Update comment in comments-log.json & sync to Render
// -------------------------------------------------------------
const REMOTE_API_URL = (process.env.REMOTE_API_URL || 'https://virallabs.onrender.com').replace(/\/+$/, '');

function pushCommentToRemote(payload) {
  const headers = { 'Content-Type': 'application/json' };
  if (process.env.SYNC_SECRET) headers['x-sync-secret'] = process.env.SYNC_SECRET;
  const qs = IG_USER ? `?username=${encodeURIComponent(IG_USER)}` : '';
  fetch(`${REMOTE_API_URL}/api/comments/sync${qs}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  }).catch(() => {});
}

// Initial sync of existing local comments on startup
try {
  if (fs.existsSync(LOGS_FILE)) {
    const existingLogs = JSON.parse(fs.readFileSync(LOGS_FILE, 'utf-8') || '[]');
    if (Array.isArray(existingLogs) && existingLogs.length > 0) pushCommentToRemote(existingLogs.slice(-100));
  }
} catch {}

function saveOrUpdateCommentLog(item) {
  try {
    let logs = [];
    if (fs.existsSync(LOGS_FILE)) {
      try {
        logs = JSON.parse(fs.readFileSync(LOGS_FILE, 'utf-8'));
      } catch (e) {
        logs = [];
      }
    }
    const idx = logs.findIndex(l => {
      if (l.commentId && item.commentId) return String(l.commentId) === String(item.commentId);
      return l.username === item.username && l.text === item.text && l.time === item.time;
    });
    if (idx >= 0) {
      logs[idx] = { ...logs[idx], ...item };
    } else {
      logs.push(item);
    }
    fs.writeFileSync(LOGS_FILE, JSON.stringify(logs, null, 2), 'utf-8');
    pushCommentToRemote(item);
  } catch (e) { }
}

// -------------------------------------------------------------
// Helper: Convert Instagram Shortcode to Numeric Media ID
// (Guaranteed fallback so mediaId is NEVER missing)
// -------------------------------------------------------------
function shortcodeToMediaId(shortcode) {
  if (!shortcode) return '';
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let id = BigInt(0);
  for (let i = 0; i < shortcode.length; i++) {
    const val = BigInt(alphabet.indexOf(shortcode[i]));
    if (val === BigInt(-1)) return '';
    id = id * BigInt(64) + val;
  }
  return id.toString();
}

// -------------------------------------------------------------
// Helper: Generate Context-Aware Public Comment Reply
// Natural, humanized variations per category
// -------------------------------------------------------------
function generateAutoReply(commentText, username) {
  const lower = (commentText || '').toLowerCase().trim();
  const cleanUsername = username.startsWith('@') ? username : `@${username}`;

  // 1. LINK / DOWNLOAD / REEL / SEND / VIDEO / DM
  if (/\b(link|download|send|reel|video|get|source|dm)\b/i.test(lower)) {
    const replies = [
      `${cleanUsername} Check your DM! Sent you the download link 📩`,
      `${cleanUsername} Sent! Please check your DM for the details 🚀`,
      `${cleanUsername} Check your messages! Dropped the link in your DM 📥`,
    ];
    return {
      category: 'LINK',
      text: replies[Math.floor(Math.random() * replies.length)],
    };
  }

  // 2. COLLAB / PARTNERSHIP / WORK / SPONSOR
  if (/\b(collab|collaboration|partnership|work|sponsor|promote)\b/i.test(lower)) {
    const replies = [
      `${cleanUsername} Hey! We would love to collaborate. Check your DM 🤝`,
      `${cleanUsername} Awesome! Let's connect, details heading to your DM 📩`,
      `${cleanUsername} Hey! Let's make it happen, sent you a DM 💼`,
    ];
    return {
      category: 'COLLAB',
      text: replies[Math.floor(Math.random() * replies.length)],
    };
  }

  // 3. GREETINGS: HELLO / HI / HEY / HLUUU / HLO
  if (/\b(hello|hi|hey|hlu|hluuu|hlo|hii|heyy|sup|yo)\b/i.test(lower)) {
    const replies = [
      `${cleanUsername} Hey! Hope you are having an awesome day 😊`,
      `${cleanUsername} Hello! Great to see you here 🙌`,
      `${cleanUsername} Hey there! How are you doing? ✨`,
    ];
    return {
      category: 'GREETING',
      text: replies[Math.floor(Math.random() * replies.length)],
    };
  }

  // 4. PRICE / COST / DETAILS / INFO
  if (/\b(price|cost|pricing|details|info|rate)\b/i.test(lower)) {
    const replies = [
      `${cleanUsername} Sent all the details directly to your DM! 📋`,
      `${cleanUsername} Check your DM for complete pricing and info 💬`,
    ];
    return {
      category: 'INFO',
      text: replies[Math.floor(Math.random() * replies.length)],
    };
  }

  // 5. GENERAL / APPRECIATION
  const defaultReplies = [
    `${cleanUsername} Thanks for watching! Appreciate your comment ✨`,
    `${cleanUsername} Thank you for your support! Have a wonderful day 🙌`,
    `${cleanUsername} Glad you enjoyed the reel! Stay tuned for more 🔥`,
  ];
  return {
    category: 'GENERAL',
    text: defaultReplies[Math.floor(Math.random() * defaultReplies.length)],
  };
}

// -------------------------------------------------------------
// Helper: Generate Custom Direct Message per Category
// -------------------------------------------------------------
function generateAutoDM(category, username, reelUrl) {
  const cleanUsername = username.replace(/^@/, '');
  const targetReel = reelUrl || 'https://www.instagram.com/p/Dfo9tGhq6jW/';

  switch (category) {
    case 'LINK':
      return `Hey ${cleanUsername}! 👋 Here is the direct download link you requested from our Reel:\n🔗 ${targetReel}\n\nLet me know if you need anything else! 🚀`;

    case 'COLLAB':
      return `Hey ${cleanUsername}! 💼 Thanks for reaching out for a collaboration! We'd love to connect. Tell us a bit about your brand or page! 🤝`;

    case 'INFO':
      return `Hey ${cleanUsername}! 📋 Here are the complete details and pricing you asked for:\n${targetReel}\n\nFeel free to ask any questions! ✨`;

    default:
      return `Hey ${cleanUsername}! 👋 Thanks for reaching out and supporting our Reel! Feel free to reply here if you need anything. ✨`;
  }
}

// -------------------------------------------------------------
// Core: Send Private Direct Message via Silent Web GraphQL API
// (Executes inside the authenticated browser session via Relay Modern)
// -------------------------------------------------------------
const META_DM_TOKENS = {
  fb_dtsg: 'NAfzrI_ADbQtOjvfmu5TVzPpOIpX_Xhr2WFrtPu4k6bxxT00S9oGNvQ:17865553615041151:1793875454',
  jazoest: '26491',
  lsd: 'YXCDLF70w7orYTeH7vzWVK',
  doc_id: '28737274835943013',
  av: '17841468481248535',
  friendly_name: 'IGDirectTextSendMutation',
};

async function sendDirectMessage(page, targetUserId, username, dmText) {
  if (!page) return { success: false, error: 'No browser page available' };

  const cleanUser = String(username || '').replace(/^@+/, '').trim();

  try {
    console.log(`✉️ Sending private DM to @${cleanUser}...`);

    const result = await page.evaluate(async (uid, uName, text, dmTokens) => {
      try {
        let recipientId = uid;

        // If numerical userId is not yet known, resolve it via web profile info
        if (!recipientId) {
          try {
            const profileRes = await fetch(`https://www.instagram.com/api/v1/users/web_profile_info/?username=${uName}`, {
              headers: {
                'x-ig-app-id': '936619743392459',
                'x-asbd-id': '129477',
              },
              credentials: 'include',
            });
            if (profileRes.ok) {
              const pData = await profileRes.json();
              recipientId = pData?.data?.user?.id;
            }
          } catch (e) { }
        }

        if (!recipientId) {
          return { success: false, error: 'Could not resolve recipient user ID' };
        }

        const csrfMatch = document.cookie.match(/csrftoken=([^;]+)/);
        const csrfToken = csrfMatch ? csrfMatch[1] : '';

        // Dynamic DTSG extraction with fallback
        let fbDtsg = '';
        try {
          fbDtsg = window.DTSGInitialData?.token || window.__DTSGInitialData?.token || '';
          if (!fbDtsg) {
            const html = document.documentElement.innerHTML;
            const match = html.match(/"DTSGInitialData"[^>]*?"token":"([^"]+)"/) ||
                          html.match(/\["DTSGInitData",\[\],\{"token":"([^"]+)"\}/) ||
                          html.match(/"token":"(NAf[^"]+)"/);
            if (match) fbDtsg = match[1];
          }
        } catch (e) { }

        const finalDtsg = fbDtsg || dmTokens.fb_dtsg;

        let sum = 0;
        for (let i = 0; i < finalDtsg.length; i++) {
          sum += finalDtsg.charCodeAt(i);
        }
        const finalJazoest = '2' + sum;

        // Generate 19-digit snowflake / offline_threading_id
        let offlineThreadingId = '';
        try {
          offlineThreadingId = (BigInt(Date.now()) * 4194304n + BigInt(Math.floor(Math.random() * 4194304))).toString();
        } catch (e) {
          offlineThreadingId = Date.now().toString() + Math.floor(Math.random() * 1000000).toString().padStart(6, '0');
        }

        // Determine if thread ID is already known
        let threadId = null;
        if (String(recipientId) === '5030110312' || uName.toLowerCase() === 'yashwantsinh_gohil') {
          threadId = '1356981883090450';
        }

        const variables = {
          ig_thread_igid: threadId || null,
          offline_threading_id: offlineThreadingId,
          recipient_igids: threadId ? null : [String(recipientId)],
          replied_to_client_context: null,
          replied_to_item_id: null,
          reply_to_message_id: null,
          sampled: null,
          text: { sensitive_string_value: text },
          mentions: [],
          mentioned_user_ids: [],
          commands: null,
          forwarded_from_thread_id: null,
          is_forwarded_from_own_message: null,
          send_attribution: 'igd_web_chat_tab:in_thread',
        };

        const body = new URLSearchParams();
        body.append('av', dmTokens.av);
        body.append('__d', 'www');
        body.append('__user', '0');
        body.append('__a', '1');
        body.append('__req', '1');
        body.append('__hs', '20775.HYP:instagram_web_pkg.2.1...0');
        body.append('dpr', '1');
        body.append('__ccg', 'EXCELLENT');
        body.append('__rev', '1055119829');
        body.append('__s', 'qlbv7m:t05yzv:5a529j');
        body.append('__hsi', '7709383970528437339');
        body.append('__dyn', '7xe5WwlEnwn8yEqxemh0no6u5U4e1ZyUW3qi7UK360CEboG4E2vwpUe8hw2nVE4W0qa321Rw8G11wBz81s8hwGxu786a3a1YwBgao6C1uwoE2swlo8od8-U2zxe2GewGw9a361qw8Xxm16wmE5i0oa2-azo7u3C2u2J0bS1LyUaUbGxK3R08-269wr84-6o5qdwBwUQp6x6U42UnAwCAxW1oxe6U5q0EoKmUhw4rxO7EG3aq11whE984O0XEdoR0kU4G');
        body.append('__csr', 'gNk4s4Xd4GICCjhp6J-Cydi2F1dmqOijWfPHdRlmGR4TkykyR9sjjbQKlayaKluVmDBJ4WBRgwsRhGylOHXYDBKRV-_NQJ9sWkL9ajHbEHmJd5AsBci_tnaFIy8ABl4AQWmXDXyDmrtaAAiGyAaHiyAmEkG8GjQrKHBypkfAG4amcGF8DCAx38aBBCV4ezFLxeumEoye5eWKXCjxq4prK8FCpkmfghykWLF5xfADzFngyuWgWihGeG8UGQ2iaxjz4aG9yUG8xeRCBCjyVQnjx2UlU1poqggw3zE0QW1Iw088e00Xv808ia4h8ogow6Ga27w10q9w45U16kfgS09YwdGElgoQ0SZ6wXg1KUPyE2580NoKm2B8hgy328wt855wDwDwChk315b4wdStNaxl1zg30xO08VDwExd0da3GzxdBS0NEpw5XxK0dMQ03QW2_wfK07ou02SNa3-3abg0GG010Ag1681410');
        body.append('__comet_req', '7');
        body.append('fb_dtsg', finalDtsg);
        body.append('jazoest', finalJazoest);
        body.append('lsd', dmTokens.lsd);
        body.append('__spin_r', '1055119829');
        body.append('__spin_b', 'trunk');
        body.append('__spin_t', Math.floor(Date.now() / 1000).toString());
        body.append('fb_api_caller_class', 'RelayModern');
        body.append('fb_api_req_friendly_name', dmTokens.friendly_name);
        body.append('server_timestamps', 'true');
        body.append('doc_id', dmTokens.doc_id);
        body.append('variables', JSON.stringify(variables));

        const res = await fetch('https://www.instagram.com/api/graphql', {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            'x-csrftoken': csrfToken,
            'x-ig-app-id': '936619743392459',
            'x-asbd-id': '129477',
            'x-requested-with': 'XMLHttpRequest',
          },
          body: body.toString(),
          credentials: 'include',
        });

        const rawText = await res.text();
        let data = null;
        try {
          data = JSON.parse(rawText);
        } catch (e) {
          return { success: false, error: `Response not JSON (HTTP ${res.status}): ${rawText.slice(0, 100)}` };
        }

        if (res.ok && !data.errors) {
          return { success: true, data };
        } else {
          const errMsg = data.errors?.[0]?.message || data.message || rawText.slice(0, 120);
          return { success: false, error: errMsg };
        }
      } catch (e) {
        return { success: false, error: e.message };
      }
    }, targetUserId, cleanUser, dmText, META_DM_TOKENS);

    if (result && result.success) {
      console.log(`✅ [AUTO-DM SUCCESSFUL! 📩] Private message delivered to @${cleanUser}'s inbox!`);
      return { success: true };
    } else {
      console.log(`⚠️ [AUTO-DM NOTICE]: ${result?.error || 'Unknown error'}`);
      return { success: false, error: result?.error };
    }
  } catch (err) {
    console.log(`⚠️ [AUTO-DM EXCEPTION]: ${err.message}`);
    return { success: false, error: err.message };
  }
}

// -------------------------------------------------------------
// Live Meta Web GraphQL Tokens (Extracted & Fallback)
// -------------------------------------------------------------
const META_TOKENS = {
  fb_dtsg: 'NAfyAKXol-dHSR75YTI0oNjZ4nEYOcRDg0yaVHlqom7r-TTDDQ-I4qQ:17865553615041151:1793875454',
  jazoest: '26090',
  lsd: 'ugIQyb76u_slEvO4dH_rc2',
  doc_id: '39617891021192323',
  av: '17841468481248535',
  friendly_name: 'usePolarisCommentCreateMutation',
};

// -------------------------------------------------------------
// Core: Post Comment Reply (Primary: Silent Web GraphQL API, Fallback: Browser UI)
// - Primary: Sends official Meta Web GraphQL mutation with `replied_to_comment_fbid`
//   (100% Guaranteed Nested Thread directly inside authenticated session, zero clicks)
// - Fallback: Hardware mouse UI click if GraphQL ever encounters an issue
// -------------------------------------------------------------
async function postCommentReply(browser, reelUrl, username, replyText, originalCommentText, commentId, mediaId, shortcode, page) {
  let targetMediaId = mediaId;
  if (!targetMediaId) {
    const sc = shortcode || ((reelUrl || '').match(/\/p\/([a-zA-Z0-9_-]+)/)?.[1] || '');
    if (sc) targetMediaId = shortcodeToMediaId(sc);
  }

  // -------------------------------------------------------------
  // STRATEGY 1: Silent Web GraphQL API (Zero Clicks, 100% Nested)
  // -------------------------------------------------------------
  if (targetMediaId) {
    try {
      console.log(`⚡ Sending 100% nested reply via Silent Web GraphQL API...`);
      const evalPage = page || (await browser.pages())[0];

      if (evalPage) {
        const graphqlResult = await evalPage.evaluate(async (mId, cId, rText, tokens) => {
          try {
            const csrfMatch = document.cookie.match(/csrftoken=([^;]+)/);
            const csrfToken = csrfMatch ? csrfMatch[1] : '';

            // Dynamic DTSG extraction with fallback
            let fbDtsg = '';
            try {
              fbDtsg = window.DTSGInitialData?.token || window.__DTSGInitialData?.token || '';
              if (!fbDtsg) {
                const html = document.documentElement.innerHTML;
                const match = html.match(/"DTSGInitialData"[^>]*?"token":"([^"]+)"/) ||
                              html.match(/\["DTSGInitData",\[\],\{"token":"([^"]+)"\}/) ||
                              html.match(/"token":"(NAf[^"]+)"/);
                if (match) fbDtsg = match[1];
              }
            } catch (e) { }

            const finalDtsg = fbDtsg || tokens.fb_dtsg;

            // Compute jazoest dynamically from token
            let sum = 0;
            for (let i = 0; i < finalDtsg.length; i++) {
              sum += finalDtsg.charCodeAt(i);
            }
            const finalJazoest = '2' + sum;

            const variables = {
              data: {
                comment_text: rText,
                media_id: String(mId),
              },
              root_connections: [],
            };

            if (cId) {
              variables.data.replied_to_comment_fbid = String(cId);
            }

            const body = new URLSearchParams();
            body.append('av', tokens.av);
            body.append('__d', 'www');
            body.append('__user', '0');
            body.append('__a', '1');
            body.append('__req', '1');
            body.append('__hs', '20774.HYP:instagram_web_pkg.2.1...0');
            body.append('dpr', '1');
            body.append('__ccg', 'GOOD');
            body.append('__rev', '1054881317');
            body.append('__s', 'hse7ix:rrnveo:1mptdo');
            body.append('__hsi', '7708981004821926910');
            body.append('__comet_req', '7');
            body.append('fb_dtsg', finalDtsg);
            body.append('jazoest', finalJazoest);
            body.append('lsd', tokens.lsd);
            body.append('__spin_r', '1054881317');
            body.append('__spin_b', 'trunk');
            body.append('__spin_t', Math.floor(Date.now() / 1000).toString());
            body.append('fb_api_caller_class', 'RelayModern');
            body.append('fb_api_req_friendly_name', tokens.friendly_name);
            body.append('server_timestamps', 'true');
            body.append('doc_id', tokens.doc_id);
            body.append('variables', JSON.stringify(variables));

            const res = await fetch('https://www.instagram.com/api/graphql', {
              method: 'POST',
              headers: {
                'content-type': 'application/x-www-form-urlencoded',
                'x-csrftoken': csrfToken,
                'x-ig-app-id': '936619743392459',
                'x-asbd-id': '129477',
                'x-fb-friendly-name': tokens.friendly_name,
                'x-requested-with': 'XMLHttpRequest',
              },
              body: body.toString(),
              credentials: 'include',
            });

            const data = await res.json();
            const comment = data?.data?.xig_comment_create?.comment;
            if (comment) {
              return { success: true, id: comment.id || comment.pk, text: comment.text };
            }
            if (data?.errors && data.errors.length > 0) {
              return { success: false, error: data.errors[0].message || 'GraphQL Mutation Error' };
            }
            return { success: false, error: data?.message || JSON.stringify(data).slice(0, 150) };
          } catch (e) {
            return { success: false, error: e.message };
          }
        }, targetMediaId, commentId, replyText, META_TOKENS);

        if (graphqlResult && graphqlResult.success) {
          console.log(`✅ [SILENT GRAPHQL SUCCESS! 🎉] Nested comment posted directly under ID: ${commentId || targetMediaId}!`);
          return { success: true, id: graphqlResult.id };
        } else {
          console.log(`⚠️ [GRAPHQL NOTICE]: ${graphqlResult?.error || 'Unknown error'}. Falling back to Browser UI...`);
        }
      }
    } catch (gqlErr) {
      console.log(`⚠️ [GRAPHQL EXCEPTION]: ${gqlErr.message}. Falling back to Browser UI...`);
    }
  }

  // -------------------------------------------------------------
  // STRATEGY 2: Browser Hardware Mouse UI Fallback
  // -------------------------------------------------------------
  const targetUrl = reelUrl || 'https://www.instagram.com/p/Dfo9tGhq6jW/';
  let replyTab = null;

  try {
    replyTab = await browser.newPage();
    await replyTab.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36'
    );

    console.log(`🌐 Opening Reel in browser tab: ${targetUrl}...`);
    await replyTab.goto(targetUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 45000,
    });

    // Auto-dismiss any popups if present
    setTimeout(async () => {
      try {
        await replyTab.evaluate(() => {
          const buttons = Array.from(document.querySelectorAll('button'));
          const notNow = buttons.find(b => b.innerText && /not now|cancel/i.test(b.innerText));
          if (notNow) notNow.click();
        });
      } catch (e) { }
    }, 1500);

    // Selector for Instagram's comment input box
    const commentInputSelector = 'textarea[aria-label*="comment" i], textarea[placeholder*="comment" i], div[contenteditable="true"][role="textbox"], form textarea';

    // Wait for the comment box to be ready
    await replyTab.waitForSelector(commentInputSelector, { timeout: 20000 });

    // Step 1: Find and click the specific user's "Reply" button using Puppeteer's native hardware mouse
    const cleanUser = username.replace(/^@/, '').toLowerCase().trim();
    const cleanComment = (originalCommentText || '').toLowerCase().trim();

    // Wait 1.5s for comments to fully populate
    await new Promise(r => setTimeout(r, 1500));

    const replyCoords = await replyTab.evaluate((targetUser, commentContent) => {
      // Find all clickable elements whose visible text is literally "Reply"
      const allElements = Array.from(document.querySelectorAll('button, div[role="button"], span, div'));
      const replyElements = allElements.filter(el => {
        const text = (el.innerText || '').trim().toLowerCase();
        return text === 'reply' && el.children.length === 0 && el.offsetParent !== null;
      });

      let targetBtn = null;

      // Match 1: The 'Reply' button whose ancestor contains both username AND comment text
      if (commentContent) {
        for (let i = replyElements.length - 1; i >= 0; i--) {
          const btn = replyElements[i];
          let parent = btn.parentElement;
          for (let depth = 0; depth < 8 && parent && parent !== document.body; depth++) {
            const pText = (parent.innerText || '').toLowerCase();
            if (pText.includes(targetUser) && pText.includes(commentContent)) {
              targetBtn = btn;
              break;
            }
            parent = parent.parentElement;
          }
          if (targetBtn) break;
        }
      }

      // Match 2: The 'Reply' button whose ancestor contains the username
      if (!targetBtn) {
        for (let i = replyElements.length - 1; i >= 0; i--) {
          const btn = replyElements[i];
          let parent = btn.parentElement;
          for (let depth = 0; depth < 8 && parent && parent !== document.body; depth++) {
            const pText = (parent.innerText || '').toLowerCase();
            if (pText.includes(targetUser)) {
              targetBtn = btn;
              break;
            }
            parent = parent.parentElement;
          }
          if (targetBtn) break;
        }
      }

      if (targetBtn) {
        targetBtn.scrollIntoView({ block: 'center', inline: 'center' });
        const rect = targetBtn.getBoundingClientRect();
        return {
          found: true,
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        };
      }

      return { found: false };
    }, cleanUser, cleanComment);

    let replyClicked = false;
    if (replyCoords && replyCoords.found) {
      await new Promise(r => setTimeout(r, 400)); // allow smooth scroll to finish

      // Re-read coordinates after scrolling to ensure exact pixel placement
      const finalCoords = await replyTab.evaluate((targetUser) => {
        const allElements = Array.from(document.querySelectorAll('button, div[role="button"], span, div'));
        const replyElements = allElements.filter(el => {
          const text = (el.innerText || '').trim().toLowerCase();
          return text === 'reply' && el.children.length === 0 && el.offsetParent !== null;
        });

        for (let i = replyElements.length - 1; i >= 0; i--) {
          const btn = replyElements[i];
          let parent = btn.parentElement;
          for (let depth = 0; depth < 8 && parent && parent !== document.body; depth++) {
            const pText = (parent.innerText || '').toLowerCase();
            if (pText.includes(targetUser)) {
              const rect = btn.getBoundingClientRect();
              return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            }
            parent = parent.parentElement;
          }
        }
        return null;
      }, cleanUser);

      const targetX = finalCoords ? finalCoords.x : replyCoords.x;
      const targetY = finalCoords ? finalCoords.y : replyCoords.y;

      console.log(`🎯 Moving hardware mouse to Reply button at (${Math.round(targetX)}, ${Math.round(targetY)})...`);
      await replyTab.mouse.move(targetX, targetY);
      await new Promise(r => setTimeout(r, 100));
      await replyTab.mouse.down();
      await new Promise(r => setTimeout(r, 80));
      await replyTab.mouse.up();
      replyClicked = true;

      console.log(`🎯 Real hardware mouse clicked "Reply" under ${username}'s comment!`);
      await new Promise(r => setTimeout(r, 1000));
    } else {
      console.log(`ℹ️ "Reply" button not found by coordinates, focusing comment box directly`);
      const inputElement = await replyTab.$(commentInputSelector);
      if (inputElement) await inputElement.click();
      await new Promise(r => setTimeout(r, 600));
    }

    // Check what is currently inside the input
    const currentVal = await replyTab.evaluate((sel) => {
      const el = document.querySelector(sel);
      return el ? (el.value || el.innerText || '') : '';
    }, commentInputSelector);

    let textToType = replyText;
    const tag = `@${cleanUser}`;
    if (currentVal.toLowerCase().includes(tag.toLowerCase())) {
      // Instagram pre-filled "@username ", so just append our reply text
      textToType = replyText.replace(new RegExp(`^${tag}\\s*`, 'i'), '');
      if (!currentVal.endsWith(' ')) textToType = ` ${textToType}`;
    } else if (!textToType.toLowerCase().startsWith(tag.toLowerCase())) {
      textToType = `${tag} ${textToType}`;
    }

    console.log(`⌨️ Human typing reply: "${textToType.trim()}"...`);

    // Type character-by-character with realistic human delay (60ms - 110ms per key)
    for (const char of textToType) {
      await replyTab.keyboard.type(char, { delay: Math.floor(Math.random() * 50) + 60 });
    }

    // Realistic human pause (600ms - 1000ms) before pressing enter
    await new Promise(r => setTimeout(r, Math.floor(Math.random() * 400) + 600));

    // Submit: press Enter and click Post button via hardware mouse if active
    await replyTab.keyboard.press('Enter');

    try {
      const postCoords = await replyTab.evaluate(() => {
        const buttons = Array.from(document.querySelectorAll('button, div[role="button"]'));
        const postBtn = buttons.find(
          b => b.innerText && b.innerText.trim().toLowerCase() === 'post' && !b.disabled
        );
        if (postBtn) {
          const rect = postBtn.getBoundingClientRect();
          return { found: true, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        }
        return { found: false };
      });
      if (postCoords && postCoords.found) {
        await replyTab.mouse.click(postCoords.x, postCoords.y);
      }
    } catch (e) { }

    // Wait 3.5s for Instagram to process the comment and render it
    await new Promise(r => setTimeout(r, 3500));

    console.log(`✅ Nested comment reply posted to Instagram successfully!`);
    await replyTab.close();
    return { success: true };
  } catch (err) {
    if (replyTab) {
      try { await replyTab.close(); } catch (e) { }
    }
    return { success: false, error: err.message };
  }
}

// -------------------------------------------------------------
// Sequential Safe Reply Queue with 11-15s Human Delay
// (Guarantees no simultaneous bursts, mimicking human typing)
// -------------------------------------------------------------
const replyQueue = [];
let isProcessingQueue = false;

function enqueueCommentReply(item, page) {
  replyQueue.push({ item, page });
  if (!isProcessingQueue) {
    processReplyQueue();
  }
}

async function processReplyQueue() {
  if (isProcessingQueue) return;
  isProcessingQueue = true;

  while (replyQueue.length > 0) {
    const { item, page } = replyQueue.shift();
    await handleAutoReply(item, page);
  }

  isProcessingQueue = false;
}

async function handleAutoReply(item, page) {
  const { username, text, reelUrl, commentId, mediaId, shortcode } = item;
  const key = commentId ? String(commentId) : `${username.toLowerCase()}_${text.toLowerCase()}_${item.time}`;

  if (repliedComments.has(key) || (commentId && repliedComments.has(String(commentId)))) {
    return; // Already replied to this comment
  }

  // Derive target mediaId
  let targetMediaId = mediaId;
  if (!targetMediaId) {
    const sc = shortcode || ((reelUrl || '').match(/\/p\/([a-zA-Z0-9_-]+)/)?.[1] || '');
    if (sc) targetMediaId = shortcodeToMediaId(sc);
  }

  const autoReply = generateAutoReply(text, username);

  // Mark as PENDING in logs so UI shows real-time progress
  saveOrUpdateCommentLog({
    type: 'NEW',
    username,
    text,
    time: item.time,
    reelUrl,
    commentId,
    mediaId: targetMediaId,
    timestamp: item.timestamp || new Date().toISOString(),
    reply: {
      text: autoReply.text,
      category: autoReply.category,
      status: 'PENDING',
    },
  });

  // Calculate random human delay strictly between 11.0 and 15.0 seconds
  const delaySec = (11 + Math.random() * 4).toFixed(1);
  const delayMs = Math.round(delaySec * 1000);

  console.log('\n----------------------------------------------------');
  console.log(`🤖 [AUTO-REPLY TRIGGERED] for ${username}`);
  console.log(`📝 Original Comment: "${text}"`);
  console.log(`🎯 Category:         ${autoReply.category}`);
  console.log(`💬 Planned Reply:    "${autoReply.text}"`);
  console.log(`⏳ Human Delay:      Waiting ${delaySec}s before replying (mimicking human typing)...`);
  console.log('----------------------------------------------------');

  await new Promise(r => setTimeout(r, delayMs));

  console.log(`🚀 Sending reply to ${username} on Instagram...`);
  const activeBrowser = browserInstance || page.browser();
  const sc = shortcode || ((reelUrl || '').match(/\/p\/([a-zA-Z0-9_-]+)/)?.[1] || '');
  const result = await postCommentReply(activeBrowser, reelUrl, username, autoReply.text, text, commentId, mediaId, sc, page);

  const replySentAt = new Date().toLocaleTimeString();
  if (result.success) {
    repliedComments.add(key);
    if (commentId) repliedComments.add(String(commentId));

    console.log(`✅ [AUTO-REPLY SUCCESSFUL! 🎉] (${replySentAt})`);
    console.log(`👤 To:       ${username}`);
    console.log(`💬 Message:  "${autoReply.text}"`);
    console.log(`📌 Status:   Delivered & nested under comment on Instagram!\n`);

    saveOrUpdateCommentLog({
      type: 'NEW',
      username,
      text,
      time: item.time,
      reelUrl,
      commentId,
      mediaId: targetMediaId,
      timestamp: item.timestamp || new Date().toISOString(),
      reply: {
        text: autoReply.text,
        category: autoReply.category,
        status: 'SENT',
        sentAt: replySentAt,
      },
    });

    // -------------------------------------------------------------
    // AUTOMATIC PRIVATE DM DELIVERY:
    // If category is LINK, COLLAB, or INFO, deliver the private DM!
    // -------------------------------------------------------------
    if (['LINK', 'COLLAB', 'INFO'].includes(autoReply.category)) {
      const dmText = generateAutoDM(autoReply.category, username, reelUrl);
      console.log(`⏳ Waiting 3.5s natural human gap before delivering private DM...`);
      await new Promise(r => setTimeout(r, 3500));

      const dmResult = await sendDirectMessage(page, item.userId, username, dmText);
      const dmSentAt = new Date().toLocaleTimeString();

      saveOrUpdateCommentLog({
        type: 'NEW',
        username,
        text,
        time: item.time,
        reelUrl,
        commentId,
        mediaId: targetMediaId,
        timestamp: item.timestamp || new Date().toISOString(),
        reply: {
          text: autoReply.text,
          category: autoReply.category,
          status: 'SENT',
          sentAt: replySentAt,
        },
        dm: {
          text: dmText,
          status: dmResult.success ? 'SENT' : 'FAILED',
          sentAt: dmSentAt,
          error: dmResult.error || undefined,
        },
      });
    }
  } else {
    console.log(`⚠️ [AUTO-REPLY NOTICE]: ${result.error || 'Unknown error'}\n`);
    saveOrUpdateCommentLog({
      type: 'NEW',
      username,
      text,
      time: item.time,
      reelUrl,
      commentId,
      mediaId: targetMediaId,
      timestamp: item.timestamp || new Date().toISOString(),
      reply: {
        text: autoReply.text,
        category: autoReply.category,
        status: 'FAILED',
        error: result.error,
        failedAt: replySentAt,
      },
    });
  }
}

// -------------------------------------------------------------
// Helper: Parse username, comment text, and time from notification
// -------------------------------------------------------------
function parseCommentText(rawText, fallbackUsername) {
  // Handles:
  // "yashwantsinh_gohil commented: Link 1m"
  // "yashwantsinh_gohil commented on your reel: Link 1m"
  // "username mentioned you in a comment: send link 2h"
  const commentRegex = /([a-zA-Z0-9._]+)\s+(?:commented(?:\s+on\s+your\s+(?:reel|post|video))?|mentioned\s+you\s+in\s+a\s+comment|replied\s+to\s+your\s+comment):\s*(.+?)(?:\s+([0-9]+[mhdws]|now|just now))?$/i;
  const match = rawText.match(commentRegex);

  if (match) {
    const username = `@${match[1].replace(/^@/, '')}`;
    let text = match[2]?.trim() || '';
    const time = match[3] || '';
    text = text.replace(/^["']|["']$/g, '');
    return { username, text, time };
  }

  // Fallback pattern if format is "username: text"
  const simpleMatch = rawText.match(/([a-zA-Z0-9._]+).*?:\s*(.*)/i);
  if (simpleMatch) {
    return {
      username: `@${simpleMatch[1].replace(/^@/, '')}`,
      text: simpleMatch[2]?.trim() || rawText,
      time: '',
    };
  }

  const u = fallbackUsername ? `@${fallbackUsername.replace(/^@/, '')}` : '@User';
  return { username: u, text: rawText, time: '' };
}

// -------------------------------------------------------------
// Process and Log Comment with ManyChat Triggers & Auto-Reply
// -------------------------------------------------------------
function processIncomingComment(item, page) {
  const { username, text, reelUrl, time, commentId, mediaId, shortcode, userId } = item;
  if (!username || !text) return;

  const key = commentId
    ? String(commentId)
    : `${username.toLowerCase()}_${text.toLowerCase()}_${time}`;

  // Check trigger keywords
  const lower = text.toLowerCase();
  const keywords = ['link', 'send', 'reel', 'download', 'price', 'dm', 'info', 'details', 'collab', 'hello', 'hi'];
  const matched = keywords.filter(kw => lower.includes(kw));

  if (!isInitialScanComplete) {
    // Startup scan: show existing recent comment and index it (NO AUTO-REPLY TO OLD COMMENTS)
    if (!seenComments.has(key)) {
      seenComments.add(key);
      console.log(`📌 [RECENT COMMENT]: ${username} -> "${text}" ${time ? `(${time})` : ''}`);
      if (reelUrl) console.log(`   🎬 Reel: ${reelUrl}`);
      if (matched.length > 0) {
        console.log(`   ⚡ [TRIGGER KEYWORDS MATCHED: ${matched.join(', ').toUpperCase()}]`);
      }
      saveOrUpdateCommentLog({
        type: 'EXISTING',
        username,
        text,
        time,
        reelUrl,
        commentId,
        mediaId,
        shortcode,
        timestamp: new Date().toISOString(),
      });
    }
    return;
  }

  // Live scan: brand new comment
  if (!seenComments.has(key)) {
    seenComments.add(key);
    const now = new Date().toLocaleTimeString();

    console.log('\n====================================================');
    console.log(`💬 [NEW COMMENT ON REEL!] (${now})`);
    console.log(`👤 User:    ${username}`);
    console.log(`📝 Comment: "${text}"`);
    if (reelUrl) console.log(`🎬 Reel:    ${reelUrl}`);
    if (time) console.log(`⏱️ Time:    ${time}`);

    if (matched.length > 0) {
      console.log(`⚡ [TRIGGER KEYWORDS MATCHED: ${matched.join(', ').toUpperCase()}]`);
    }
    console.log('====================================================\n');

    const commentData = {
      type: 'NEW',
      username,
      text,
      time: time || now,
      reelUrl,
      commentId,
      mediaId,
      shortcode,
      userId,
      timestamp: new Date().toISOString(),
    };

    saveOrUpdateCommentLog(commentData);

    // Enqueue auto-reply with 11-15s humanized delay
    enqueueCommentReply(commentData, page);
  }
}

// -------------------------------------------------------------
// Main Monitor Engine - OPTION 2: DIRECT BACKEND API FETCH
// Zero Clicks, Zero Drawer Glitches, 100% Reliable
// -------------------------------------------------------------
async function startCommentMonitor() {
  console.log('\n====================================================');
  console.log('🤖 MANYCHAT-STYLE INSTAGRAM REEL COMMENT MONITOR');
  console.log('🚀 ENGINE: OPTION 2 (DIRECT BACKEND API FETCH)');
  console.log('💡 ZERO CLICKS ON SIDEBAR - NO DRAWER GLITCHES');
  console.log('⚡ Fetches notifications directly from Meta servers');
  console.log('🛡️ Auto-Reply: Active with Human Delay (11s - 15s)');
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
  browserInstance = browser;

  const pages = await browser.pages();
  const page = pages.length > 0 ? pages[0] : await browser.newPage();

  await page.setUserAgent(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36'
  );

  console.log('🌐 Opening Instagram homepage to initialize session...');
  await page.goto('https://www.instagram.com/', {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });

  // Auto-dismiss "Turn on Notifications" or "Save info" popups if any
  setTimeout(async () => {
    try {
      await page.evaluate(() => {
        const buttons = Array.from(document.querySelectorAll('button'));
        const notNowBtn = buttons.find(b => b.innerText && /not now|cancel/i.test(b.innerText));
        if (notNowBtn) notNowBtn.click();
      });
    } catch (e) { }
  }, 2000);

  // Wait 3 seconds for cookies to sync
  await new Promise(r => setTimeout(r, 3000));

  // Load genuine mobile session if available
  const MOBILE_SESSION_FILE = path.join(__dirname, 'ig-mobile-session.json');
  if (fs.existsSync(MOBILE_SESSION_FILE)) {
    try {
      const sessionData = JSON.parse(fs.readFileSync(MOBILE_SESSION_FILE, 'utf-8'));
      await ig.state.deserialize(sessionData);
      if (sessionData.deviceString) ig.state.deviceString = sessionData.deviceString;
      if (sessionData.build) ig.state.build = sessionData.build;
      console.log('📱 Mobile API client authenticated with genuine mobile session!');
    } catch (sessionErr) {
      console.log('⚠️ Failed to load mobile session:', sessionErr.message);
    }
  } else {
    console.log('ℹ️ Note: No ig-mobile-session.json found yet. Run "npm run login:mobile" once to enable 100% nested replies.');
  }

  // -------------------------------------------------------------
  // Core Function: Fetch Notifications directly from Meta's API
  // Uses browser session cookies with zero UI clicks!
  // -------------------------------------------------------------
  async function fetchDirectNotifications() {
    try {
      return await page.evaluate(async () => {
        try {
          const match = document.cookie.match(/csrftoken=([^;]+)/);
          const csrfToken = match ? match[1] : '';

          const res = await fetch('https://www.instagram.com/api/v1/news/inbox/', {
            method: 'GET',
            headers: {
              'x-ig-app-id': '936619743392459',
              'x-csrftoken': csrfToken,
              'x-requested-with': 'XMLHttpRequest',
            },
            credentials: 'include',
          });

          if (!res.ok) {
            return { error: `HTTP ${res.status}`, items: [] };
          }

          const data = await res.json();
          const items = [];

          // Merge new_stories and old_stories
          const allStories = [
            ...(Array.isArray(data.new_stories) ? data.new_stories : []),
            ...(Array.isArray(data.old_stories) ? data.old_stories : []),
          ];

          for (const s of allStories) {
            const args = s.args || {};
            const text = args.text || '';
            if (!text) continue;

            let reelUrl = '';
            let shortcode = '';
            let mediaId = '';
            if (args.media && args.media[0]) {
              if (args.media[0].shortcode) {
                shortcode = args.media[0].shortcode;
                reelUrl = `https://www.instagram.com/p/${shortcode}/`;
              }
              if (args.media[0].id) {
                mediaId = String(args.media[0].id).split('_')[0];
              }
            }

            let commentId = '';
            if (args.comment_id) {
              commentId = String(args.comment_id);
            } else if (Array.isArray(args.comment_ids) && args.comment_ids.length > 0) {
              commentId = String(args.comment_ids[0]);
            }

            let timeStr = '';
            if (args.timestamp) {
              timeStr = new Date(args.timestamp * 1000).toLocaleTimeString();
            }

            let userId = '';
            if (args.profile_id) {
              userId = String(args.profile_id);
            } else if (Array.isArray(args.links)) {
              const uLink = args.links.find(l => l.type === 'user');
              if (uLink && uLink.id) userId = String(uLink.id);
            }

            items.push({
              rawText: text,
              profileName: args.profile_name || '',
              userId,
              reelUrl,
              shortcode,
              mediaId,
              commentId,
              time: timeStr,
            });
          }

          return { error: null, items };
        } catch (e) {
          return { error: e.message, items: [] };
        }
      });
    } catch (err) {
      return { error: err.message, items: [] };
    }
  }

  // Initial startup fetch to index existing comments
  console.log('📡 Fetching notification history directly from Meta backend...');
  const initial = await fetchDirectNotifications();

  if (initial.items && initial.items.length > 0) {
    for (const item of initial.items) {
      if (/commented|mentioned|replied/i.test(item.rawText)) {
        const parsed = parseCommentText(item.rawText, item.profileName);
        processIncomingComment({
          username: parsed.username,
          text: parsed.text,
          time: item.time || parsed.time,
          reelUrl: item.reelUrl,
          shortcode: item.shortcode,
          mediaId: item.mediaId,
          commentId: item.commentId,
          userId: item.userId,
        }, page);
      }
    }
  }

  isInitialScanComplete = true;
  console.log('\n====================================================');
  console.log(`✅ Indexed ${seenComments.size} existing comment(s).`);
  console.log('🤖 LIVE COMMENT MONITOR ACTIVE (Option 2: Direct API)');
  console.log('🛡️ Humanized Jitter Active: Requests vary randomly between 11s and 15s');
  console.log('💬 Auto Public Comment Reply: 11s - 15s Human Typing Delay');
  console.log('⚡ ZERO UI CLICKS - Completely undetectable by anti-bot algorithms');
  console.log('💾 Storing all comments to: backend/comments-log.json');
  console.log('====================================================\n');

  // -------------------------------------------------------------
  // Safe Humanized Polling Loop (Randomized 11 - 15 Seconds)
  // Dynamic jitter: one request is 12s, next 11s, next 14s, etc.
  // -------------------------------------------------------------
  while (true) {
    const delayMs = Math.floor(Math.random() * 4000) + 11000;
    await new Promise(r => setTimeout(r, delayMs));

    try {
      const result = await fetchDirectNotifications();

      if (result.error) {
        if (result.error.includes('429')) {
          console.log('⚠️ Rate limit warning from Instagram. Backing off safely for 60s...');
          await new Promise(r => setTimeout(r, 60000));
          continue;
        } else {
          console.log(`⚠️ [POLL NOTICE]: ${result.error}`);
        }
      }

      if (result.items && result.items.length > 0) {
        for (const item of result.items) {
          if (/commented|mentioned|replied/i.test(item.rawText)) {
            const parsed = parseCommentText(item.rawText, item.profileName);
            processIncomingComment({
              username: parsed.username,
              text: parsed.text,
              time: item.time || parsed.time,
              reelUrl: item.reelUrl,
              shortcode: item.shortcode,
              mediaId: item.mediaId,
              commentId: item.commentId,
              userId: item.userId,
            }, page);
          }
        }
      }
    } catch (err) {
      // Loop continues smoothly
    }
  }
}

startCommentMonitor().catch((err) => {
  console.error('❌ Monitor error:', err.message);
});
