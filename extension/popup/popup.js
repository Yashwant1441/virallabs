const DEFAULTS = {
  isEnabled: true,
  triggerKeyword: 'LINK, PRICE, SEND, INFO',
  commentReplyText: 'Sent you the link in your DM! 🚀',
  dmReplyText: 'Hey! Thanks for commenting on our Reel. Here is the link you requested: https://yourlink.com 🔥',
  autoReplyComments: true,
  autoSendDM: true,
  autoAnalyzeDMs: true,
  statComments: 0,
  statDMs: 0,
  statReels: 0,
};

document.addEventListener('DOMContentLoaded', () => {
  const toggleBot = document.getElementById('toggleBot');
  const triggerKeyword = document.getElementById('triggerKeyword');
  const commentReplyText = document.getElementById('commentReplyText');
  const dmReplyText = document.getElementById('dmReplyText');
  const autoReplyComments = document.getElementById('autoReplyComments');
  const autoSendDM = document.getElementById('autoSendDM');
  const autoAnalyzeDMs = document.getElementById('autoAnalyzeDMs');

  const statComments = document.getElementById('statComments');
  const statDMs = document.getElementById('statDMs');
  const statReels = document.getElementById('statReels');
  const saveBtn = document.getElementById('saveBtn');
  const saveToast = document.getElementById('saveToast');
  const openDashboardBtn = document.getElementById('openDashboardBtn');

  // Load saved settings
  chrome.storage.local.get(DEFAULTS, (data) => {
    toggleBot.checked = data.isEnabled;
    triggerKeyword.value = data.triggerKeyword;
    commentReplyText.value = data.commentReplyText;
    dmReplyText.value = data.dmReplyText;
    autoReplyComments.checked = data.autoReplyComments;
    autoSendDM.checked = data.autoSendDM;
    autoAnalyzeDMs.checked = data.autoAnalyzeDMs;

    statComments.innerText = data.statComments || 0;
    statDMs.innerText = data.statDMs || 0;
    statReels.innerText = data.statReels || 0;
  });

  // Save settings on button click
  saveBtn.addEventListener('click', () => {
    const settings = {
      isEnabled: toggleBot.checked,
      triggerKeyword: triggerKeyword.value,
      commentReplyText: commentReplyText.value,
      dmReplyText: dmReplyText.value,
      autoReplyComments: autoReplyComments.checked,
      autoSendDM: autoSendDM.checked,
      autoAnalyzeDMs: autoAnalyzeDMs.checked,
    };

    chrome.storage.local.set(settings, () => {
      saveToast.style.display = 'block';
      setTimeout(() => {
        saveToast.style.display = 'none';
      }, 2000);
    });
  });

  // Quick switch toggle
  toggleBot.addEventListener('change', () => {
    chrome.storage.local.set({ isEnabled: toggleBot.checked });
  });

  openDashboardBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: 'http://localhost:5173' });
  });
});
