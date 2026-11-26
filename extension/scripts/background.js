// ViralLabs Background Service Worker
chrome.runtime.onInstalled.addListener(() => {
  console.log('⚡ ViralLabs Extension Installed & Active.');
  chrome.alarms.create('keepAlive', { periodInMinutes: 1 });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'keepAlive') {
    // Keep background alive
  }
});

// Relay messages between content script and background if needed
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'INCREMENT_STAT') {
    const statKey = request.key; // 'statComments' | 'statDMs' | 'statReels'
    chrome.storage.local.get([statKey], (data) => {
      const current = data[statKey] || 0;
      chrome.storage.local.set({ [statKey]: current + 1 });
    });
    sendResponse({ success: true });
  }
  return true;
});
