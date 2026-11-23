import { IgApiClient, IgLoginTwoFactorRequiredError, IgCheckpointError } from 'instagram-private-api';
import readline from 'readline';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SESSION_FILE = path.join(__dirname, 'ig-mobile-session.json');

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

const ask = (query) => new Promise((resolve) => rl.question(query, resolve));

async function main() {
  console.log('\n====================================================');
  console.log('📱 INSTAGRAM 1-TIME MOBILE SESSION GENERATOR');
  console.log('⚡ Generates genuine mobile session for 100% nested replies');
  console.log('💾 Saves session securely to: backend/ig-mobile-session.json');
  console.log('====================================================\n');

  const ig = new IgApiClient();

  // Modernize simulated client to modern Android Instagram app (v315+)
  ig.state.constants = {
    ...ig.state.constants,
    APP_VERSION: '315.0.0.29.109',
    APP_VERSION_CODE: '562817291',
    BLOKS_VERSION_ID: '5f56efad6821231c03eb4f6479f8e83df3f4817b6543f431fb9cfb07b55d2374',
  };

  const defaultUser = 'usernamenotavailable_1441';
  const inputUser = await ask(`Enter Instagram username [default: ${defaultUser}]: `);
  const username = inputUser.trim() || defaultUser;

  const password = await ask(`Enter Instagram password for @${username}: `);
  if (!password.trim()) {
    console.log('❌ Password cannot be empty.');
    rl.close();
    process.exit(1);
  }

  console.log(`\n⏳ Simulating mobile device for @${username}...`);
  ig.state.generateDevice(username);
  ig.state.deviceString = '33/13; 420dpi; 1080x2400; samsung; SM-G991B; o1s; exynos2100';
  ig.state.build = 'QP1A.190711.020';

  try {
    console.log('🔐 Authenticating with Meta mobile servers...');
    await ig.simulate.preLoginFlow();
    const loggedInUser = await ig.account.login(username, password.trim());
    console.log(`\n🎉 Successfully logged in as @${loggedInUser.username} (ID: ${loggedInUser.pk})!`);

    await ig.simulate.postLoginFlow();
  } catch (err) {
    if (err instanceof IgLoginTwoFactorRequiredError) {
      console.log('\n🔒 Two-Factor Authentication (2FA) is required.');
      const { two_factor_identifier } = err.response.body.two_factor_info;
      const code = await ask('Enter the 6-digit 2FA verification code: ');

      console.log('⏳ Verifying 2FA code...');
      const twoFactorRes = await ig.account.twoFactorLogin({
        username,
        verificationCode: code.trim(),
        twoFactorIdentifier: two_factor_identifier,
        verificationMethod: '1',
      });
      console.log(`\n🎉 2FA Verified! Logged in as @${twoFactorRes.username}!`);
    } else if (err instanceof IgCheckpointError) {
      console.log('\n⚠️ Checkpoint challenge required by Instagram.');
      console.log('Resolving challenge...');
      await ig.challenge.auto(true);
      const code = await ask('Enter the verification code sent to your email/SMS: ');
      await ig.challenge.sendSecurityCode(code.trim());
      console.log('🎉 Challenge solved successfully!');
    } else {
      console.error('\n❌ Login failed:', err.message);
      rl.close();
      process.exit(1);
    }
  }

  // Serialize session to file (preserving modern device & app constants)
  const sessionData = await ig.state.serialize();
  sessionData.constants = ig.state.constants;
  sessionData.deviceString = ig.state.deviceString;
  sessionData.build = ig.state.build;
  fs.writeFileSync(SESSION_FILE, JSON.stringify(sessionData, null, 2), 'utf-8');

  console.log('\n====================================================');
  console.log(`✅ Genuine mobile session saved to: backend/ig-mobile-session.json`);
  console.log('🚀 You never need to run this again!');
  console.log('🤖 Your comment monitor will now use this for 100% nested replies.');
  console.log('====================================================\n');

  rl.close();
}

main().catch((err) => {
  console.error('Fatal error:', err.message);
  rl.close();
  process.exit(1);
});
