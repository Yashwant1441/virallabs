/**
 * ViralLabs Content Script
 * Runs natively inside instagram.com
 * 
 * FEATURES:
 *  1. Pure Internal JSON API for fetching comments (/api/v1/news/inbox/ & /api/v1/media/{id}/comments/)
 *     - ZERO DOM scraping dependencies
 *     - Never breaks on Instagram CSS changes
 *  2. Natural Human Polling Jitter: Strictly 11 to 15 seconds randomized intervals
 *  3. Natural Human Reply Delay: Strictly 12 to 15 seconds pause before posting reply
 *  4. 100% Nested GraphQL Comment Reply (Primary: usePolarisCommentCreateMutation)
 */

console.log('⚡ [ViralLabs] Extension Content Script v2.0 (Internal API Engine) Loaded.');

// Meta GraphQL tokens extracted from comment-monitor.js
const META_TOKENS = {
  fb_dtsg: 'NAfyAKXol-dHSR75YTI0oNjZ4nEYOcRDg0yaVHlqom7r-TTDDQ-I4qQ:17865553615041151:1793875454',
  jazoest: '26090',
  lsd: 'ugIQyb76u_slEvO4dH_rc2',
  doc_id: '39617891021192323',
  av: '17841468481248535',
  friendly_name: 'usePolarisCommentCreateMutation',
};

// Queue & Deduplication
const seenCommentKeys = new Set();
const repliedCommentKeys = new Set();
const replyQueue = [];
let isQueueProcessing = false;
let isLoopRunning = false;
let isStartupComplete = false;

// --------------------------------------------------------------------------
// Helper: Extract CSRF Token from Document Cookies
// --------------------------------------------------------------------------
function getCsrfToken() {
  const match = document.cookie.match(/csrftoken=([^;]+)/);
  return match ? match[1] : '';
}

// Helper: Human jitter sleep
function sleep(ms) {
  return new Promise((res) => setTimeout(res, ms));
}

// Helper: Convert Reel Shortcode to Media ID
function shortcodeToMediaId(shortcode) {
  if (!shortcode) return null;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let mediaId = BigInt(0);
  for (let i = 0; i < shortcode.length; i++) {
    const char = shortcode[i];
    const index = BigInt(alphabet.indexOf(char));
    if (index === BigInt(-1)) return null;
    mediaId = mediaId * BigInt(64) + index;
  }
  return mediaId.toString();
}

// Helper: Extract Shortcode from active window URL
function getCurrentPageShortcode() {
  const match = window.location.pathname.match(/\/(?:p|reel|reels)\/([A-Za-z0-9_-]+)/);
  return match ? match[1] : null;
}

// --------------------------------------------------------------------------
// Load User Settings from Chrome Storage
// --------------------------------------------------------------------------
function getSettings() {
  return new Promise((resolve) => {
    chrome.storage.local.get({
      isEnabled: true,
      triggerKeyword: 'LINK, PRICE, SEND, INFO',
      commentReplyText: 'Sent you the link in your DM! 🚀',
      dmReplyText: 'Hey! Thanks for commenting on our Reel. Here is the link you requested: https://yourlink.com 🔥',
      autoReplyComments: true,
      autoSendDM: true,
      autoAnalyzeDMs: true,
    }, resolve);
  });
}

// --------------------------------------------------------------------------
// 1. FETCH COMMENTS VIA INTERNAL ENDPOINTS (ZERO DOM SCRAPING)
// --------------------------------------------------------------------------
async function fetchCommentsFromApi() {
  const csrf = getCsrfToken();
  const foundItems = [];

  // Strategy A: If user is on a specific Reel (/p/ or /reel/), fetch its comments directly
  const shortcode = getCurrentPageShortcode();
  if (shortcode) {
    const mediaId = shortcodeToMediaId(shortcode);
    if (mediaId) {
      try {
        const res = await fetch(`https://www.instagram.com/api/v1/media/${mediaId}/comments/?can_support_threading=true&permalink_enabled=false`, {
          method: 'GET',
          headers: {
            'x-ig-app-id': '936619743392459',
            'x-csrftoken': csrf,
            'x-asbd-id': '129477',
            'x-requested-with': 'XMLHttpRequest',
          },
          credentials: 'include',
        });

        if (res.ok) {
          const data = await res.json();
          const comments = data.comments || [];
          for (const c of comments) {
            foundItems.push({
              commentId: c.pk || c.id,
              username: c.user?.username ? `@${c.user.username}` : '@user',
              userId: c.user?.pk || c.user?.id,
              text: c.text || '',
              mediaId: mediaId,
              shortcode: shortcode,
              reelUrl: `https://www.instagram.com/p/${shortcode}/`,
            });
          }
        }
      } catch (e) {
        console.warn('⚠️ [ViralLabs] Media comments fetch error:', e.message);
      }
    }
  }

  // Strategy B: Global Notifications Inbox (Catches comments on all your posts/reels in real-time)
  try {
    const newsRes = await fetch('https://www.instagram.com/api/v1/news/inbox/', {
      method: 'GET',
      headers: {
        'x-ig-app-id': '936619743392459',
        'x-csrftoken': csrf,
        'x-requested-with': 'XMLHttpRequest',
      },
      credentials: 'include',
    });

    if (newsRes.ok) {
      const newsData = await newsRes.json();
      const allStories = [
        ...(Array.isArray(newsData.new_stories) ? newsData.new_stories : []),
        ...(Array.isArray(newsData.old_stories) ? newsData.old_stories : []),
      ];

      for (const s of allStories) {
        const args = s.args || {};
        const text = args.text || '';
        if (!text) continue;

        // Extract media shortcode and target comment
        let reelShortcode = '';
        let targetMediaId = '';
        if (args.media && args.media.length > 0) {
          targetMediaId = String(args.media[0].id || '');
          reelShortcode = args.media[0].shortcode || '';
        }

        const username = args.profile_name ? `@${args.profile_name}` : '@user';
        const commentId = String(args.comment_id || '');

        foundItems.push({
          commentId,
          username,
          userId: args.profile_id,
          text,
          mediaId: targetMediaId,
          shortcode: reelShortcode,
          reelUrl: reelShortcode ? `https://www.instagram.com/p/${reelShortcode}/` : '',
        });
      }
    }
  } catch (err) {
    console.warn('⚠️ [ViralLabs] News inbox fetch error:', err.message);
  }

  return foundItems;
}

// --------------------------------------------------------------------------
// 2. PROCESS INCOMING COMMENTS & CHECK KEYWORDS
// --------------------------------------------------------------------------
async function processComments(settings) {
  if (!settings.autoReplyComments) return;

  const rawKeywords = settings.triggerKeyword || 'LINK, PRICE, SEND, INFO';
  const keywords = rawKeywords
    .split(',')
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);

  const comments = await fetchCommentsFromApi();

  for (const item of comments) {
    const key = item.commentId ? String(item.commentId) : `${item.username}_${item.text}`;
    if (seenCommentKeys.has(key)) continue;
    seenCommentKeys.add(key);

    const lowerText = item.text.toLowerCase();
    const matchedKeyword = keywords.find((kw) => lowerText.includes(kw));

    if (!isStartupComplete) {
      // First boot scan: index existing comments without auto-replying to old ones
      if (matchedKeyword) {
        console.log(`📌 [ViralLabs Indexed Existing Comment]: ${item.username} -> "${item.text}" (Trigger: ${matchedKeyword.toUpperCase()})`);
      }
      continue;
    }

    // Live new comment detected with trigger keyword!
    if (matchedKeyword) {
      console.log('\n======================================================');
      console.log(`🎯 [ViralLabs NEW COMMENT DETECTED!] from ${item.username}`);
      console.log(`💬 Comment Text:    "${item.text}"`);
      console.log(`⚡ Trigger Keyword: "${matchedKeyword.toUpperCase()}"`);
      console.log(`🎬 Target Reel:     ${item.reelUrl || item.mediaId}`);
      console.log('======================================================');

      // Add to human reply queue
      replyQueue.push({ item, settings });
      triggerReplyQueue();
    }
  }

  isStartupComplete = true;
}

// --------------------------------------------------------------------------
// 3. HUMAN QUEUE PROCESSOR: STRICTLY 12 TO 15 SECONDS HUMAN DELAY
// --------------------------------------------------------------------------
async function triggerReplyQueue() {
  if (isQueueProcessing) return;
  isQueueProcessing = true;

  while (replyQueue.length > 0) {
    const { item, settings } = replyQueue.shift();
    const key = item.commentId ? String(item.commentId) : `${item.username}_${item.text}`;

    if (repliedCommentKeys.has(key)) continue;
    repliedCommentKeys.add(key);

    // HUMAN DELAY: strictly randomized between 12.0 and 15.0 seconds
    const humanDelaySec = (12 + Math.random() * 3).toFixed(1);
    console.log(`⏳ [HUMAN DELAY]: Waiting ${humanDelaySec}s before posting reply (mimicking human typing)...`);
    await sleep(Math.round(humanDelaySec * 1000));

    // Post nested reply via Silent GraphQL API
    await postNestedCommentReply(item, settings.commentReplyText);
  }

  isQueueProcessing = false;
}

// --------------------------------------------------------------------------
// 4. POST NESTED COMMENT REPLY (100% NESTED GRAPHQL API)
// --------------------------------------------------------------------------
async function postNestedCommentReply(item, replyText) {
  const { mediaId, commentId, username } = item;
  if (!mediaId) {
    console.warn('⚠️ [ViralLabs] Cannot post reply: Missing mediaId.');
    return;
  }

  console.log(`🚀 [ViralLabs] Posting 100% nested comment reply to ${username}...`);

  try {
    const csrfToken = getCsrfToken();

    // Extract dynamic fb_dtsg token if present on page
    let fbDtsg = '';
    try {
      fbDtsg = window.DTSGInitialData?.token || window.__DTSGInitialData?.token || '';
      if (!fbDtsg) {
        const html = document.documentElement.innerHTML;
        const match = html.match(/"DTSGInitialData"[^>]*?"token":"([^"]+)"/) ||
                      html.match(/"token":"(NAf[^"]+)"/);
        if (match) fbDtsg = match[1];
      }
    } catch (e) {}

    const finalDtsg = fbDtsg || META_TOKENS.fb_dtsg;

    const variables = {
      data: {
        comment_text: replyText,
        media_id: String(mediaId),
      },
      root_connections: [],
    };

    if (commentId) {
      variables.data.replied_to_comment_fbid = String(commentId);
    }

    const body = new URLSearchParams();
    body.append('av', META_TOKENS.av);
    body.append('__d', 'www');
    body.append('__user', '0');
    body.append('__a', '1');
    body.append('fb_dtsg', finalDtsg);
    body.append('jazoest', META_TOKENS.jazoest);
    body.append('lsd', META_TOKENS.lsd);
    body.append('fb_api_caller_class', 'RelayModern');
    body.append('fb_api_req_friendly_name', META_TOKENS.friendly_name);
    body.append('server_timestamps', 'true');
    body.append('doc_id', META_TOKENS.doc_id);
    body.append('variables', JSON.stringify(variables));

    const res = await fetch('https://www.instagram.com/api/graphql', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-csrftoken': csrfToken,
        'x-ig-app-id': '936619743392459',
        'x-asbd-id': '129477',
        'x-fb-friendly-name': META_TOKENS.friendly_name,
        'x-requested-with': 'XMLHttpRequest',
      },
      body: body.toString(),
      credentials: 'include',
    });

    const data = await res.json();
    const comment = data?.data?.xig_comment_create?.comment;

    if (comment) {
      console.log(`✅ [ViralLabs SUCCESS! 🎉] Nested comment posted directly under ID: ${commentId || mediaId}!`);
      chrome.runtime.sendMessage({ type: 'INCREMENT_STAT', key: 'statComments' });
    } else {
      console.warn('⚠️ [ViralLabs GraphQL Notice]:', data?.errors?.[0]?.message || JSON.stringify(data).slice(0, 150));
    }
  } catch (err) {
    console.error('❌ [ViralLabs Post Error]:', err.message);
  }
}

// --------------------------------------------------------------------------
// 5. MASTER POLLING LOOP: STRICTLY 11 TO 15 SECONDS RANDOMIZED JITTER
// --------------------------------------------------------------------------
async function masterMonitoringLoop() {
  if (isLoopRunning) return;
  isLoopRunning = true;

  try {
    const settings = await getSettings();
    if (settings.isEnabled) {
      await processComments(settings);
    }
  } catch (err) {
    console.error('[ViralLabs Loop Error]:', err);
  } finally {
    isLoopRunning = false;

    // RANDOM JITTER: Strictly between 11.0 and 15.0 seconds
    const nextIntervalSec = (11 + Math.random() * 4).toFixed(1);
    console.log(`🔄 [ViralLabs] Next API scan scheduled in ${nextIntervalSec}s...`);
    setTimeout(masterMonitoringLoop, Math.round(nextIntervalSec * 1000));
  }
}

// Start master monitoring loop
setTimeout(masterMonitoringLoop, 2000);
