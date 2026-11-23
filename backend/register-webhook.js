import axios from 'axios';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, '.env') });

const APP_ID = '2205632943680165';
const APP_SECRET = process.env.META_APP_SECRET?.trim();
const CALLBACK_URL = 'https://warm-lizards-beg.loca.lt/webhook';
const VERIFY_TOKEN = 'yash_reel_downloader_secret_2026';

if (!APP_SECRET) {
  console.error('❌ Error: META_APP_SECRET not found in backend/.env!');
  process.exit(1);
}

const APP_ACCESS_TOKEN = `${APP_ID}|${APP_SECRET}`;

async function registerWebhook() {
  console.log('📡 Registering Webhook with Meta Graph API...');
  console.log(`🔗 Callback URL: ${CALLBACK_URL}`);

  try {
    // 1. Subscribe App to Instagram Webhooks
    const resInsta = await axios.post(
      `https://graph.facebook.com/v21.0/${APP_ID}/subscriptions`,
      null,
      {
        params: {
          object: 'instagram',
          callback_url: CALLBACK_URL,
          fields: 'messages,messaging_postbacks,message_reactions',
          verify_token: VERIFY_TOKEN,
          access_token: APP_ACCESS_TOKEN,
        },
      }
    );

    if (resInsta.data?.success) {
      console.log('✅ [SUCCESS!] Instagram Webhook successfully registered with Meta!');
    }
  } catch (err) {
    console.error('⚠️ Instagram registration note:', err.response?.data?.error?.message || err.message);
  }

  try {
    // 2. Also Subscribe App to Page Webhooks (fallback for Messenger / Page DM integration)
    const resPage = await axios.post(
      `https://graph.facebook.com/v21.0/${APP_ID}/subscriptions`,
      null,
      {
        params: {
          object: 'page',
          callback_url: CALLBACK_URL,
          fields: 'messages,messaging_postbacks',
          verify_token: VERIFY_TOKEN,
          access_token: APP_ACCESS_TOKEN,
        },
      }
    );

    if (resPage.data?.success) {
      console.log('✅ [SUCCESS!] Page Webhook successfully registered with Meta!');
    }
  } catch (err) {
    console.error('⚠️ Page registration note:', err.response?.data?.error?.message || err.message);
  }
}

registerWebhook();

