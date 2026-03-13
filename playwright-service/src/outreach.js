const logger = require('./logger');

class LinkedInOutreach {
  constructor(session) {
    this.session = session;
    this.page = session.page;
  }

  // Send a connection request with optional personalised note
  async sendConnectionRequest(profileUrl, note = null) {
    logger.info(`Sending connection request to: ${profileUrl}`);

    await this.page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await this.session.humanDelay(2000, 4000);

    // Check if already connected/pending
    const status = await this.page.evaluate(() => {
      const buttons = [...document.querySelectorAll('button')];
      const texts = buttons.map(b => b.innerText.trim().toLowerCase());
      if (texts.some(t => t.includes('message'))) return 'connected';
      if (texts.some(t => t.includes('pending'))) return 'pending';
      return 'available';
    });

    if (status !== 'available') {
      logger.info(`Skipping ${profileUrl} — status: ${status}`);
      return { success: false, skipped: true, reason: status };
    }

    // Click Connect button
    const connectBtn = await this.page.$('button[aria-label*="Connect"], button:has-text("Connect")');
    if (!connectBtn) {
      // Try "More" dropdown
      const moreBtn = await this.page.$('button[aria-label="More actions"]');
      if (moreBtn) {
        await moreBtn.click();
        await this.session.humanDelay(500, 1000);
        const connectOption = await this.page.$('[aria-label*="Connect"]');
        if (connectOption) await connectOption.click();
        else return { success: false, reason: 'connect_not_found' };
      } else {
        return { success: false, reason: 'connect_not_found' };
      }
    } else {
      await connectBtn.click();
    }

    await this.session.humanDelay(1000, 2000);

    // Add a note if provided
    if (note && note.length > 0) {
      const addNoteBtn = await this.page.$('button[aria-label="Add a note"]');
      if (addNoteBtn) {
        await addNoteBtn.click();
        await this.session.humanDelay(500, 1000);
        const noteField = await this.page.$('textarea[name="message"]');
        if (noteField) {
          const truncated = note.substring(0, 300); // LinkedIn 300 char limit
          await this.session.humanType('textarea[name="message"]', truncated);
          await this.session.humanDelay(500, 1000);
        }
      }
    }

    // Submit
    const sendBtn = await this.page.$(
      'button[aria-label="Send now"], button[aria-label="Send invitation"]'
    );
    if (sendBtn) {
      await sendBtn.click();
      await this.session.humanDelay(2000, 3000);
      logger.info(`Connection request sent to ${profileUrl}`);
      return { success: true };
    }

    return { success: false, reason: 'send_button_not_found' };
  }

  // Send a message to an existing connection
  async sendMessage(profileUrl, messageText) {
    logger.info(`Sending message to: ${profileUrl}`);

    await this.page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await this.session.humanDelay(2000, 3500);

    const messageBtn = await this.page.$('button[aria-label*="Message"], a[href*="/messaging/"]');
    if (!messageBtn) {
      return { success: false, reason: 'not_connected' };
    }

    await messageBtn.click();
    await this.session.humanDelay(1500, 2500);

    const msgBox = await this.page.$('.msg-form__contenteditable, div[role="textbox"]');
    if (!msgBox) return { success: false, reason: 'message_box_not_found' };

    await msgBox.click();
    await this.session.humanDelay(300, 600);

    // Type message character by character (human-like)
    for (const char of messageText) {
      await this.page.keyboard.type(char);
      await new Promise(r => setTimeout(r, Math.random() * 80 + 30));
    }

    await this.session.humanDelay(800, 1500);

    // Send
    await this.page.keyboard.press('Control+Enter');
    await this.session.humanDelay(2000, 3000);

    logger.info('Message sent');
    return { success: true };
  }

  // Check messages / inbox for new replies
  async checkNewReplies() {
    await this.page.goto('https://www.linkedin.com/messaging/', {
      waitUntil: 'domcontentloaded',
      timeout: 45000,
    });
    await this.session.humanDelay(2000, 3500);

    const conversations = await this.page.evaluate(() => {
      const items = document.querySelectorAll('.msg-conversation-listitem');
      return [...items].slice(0, 20).map(item => {
        const nameEl = item.querySelector('.msg-conversation-listitem__participant-names');
        const previewEl = item.querySelector('.msg-conversation-card__message-snippet');
        const timeEl = item.querySelector('time');
        const unread = item.classList.contains('msg-conversation-listitem--unread');
        const href = item.querySelector('a')?.href;

        return {
          name: nameEl?.innerText?.trim(),
          preview: previewEl?.innerText?.trim(),
          timestamp: timeEl?.getAttribute('datetime'),
          unread,
          thread_url: href,
        };
      });
    });

    return conversations.filter(c => c.unread);
  }

  // Read a specific conversation thread
  async readConversation(threadUrl) {
    await this.page.goto(threadUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await this.session.humanDelay(1500, 2500);

    const messages = await this.page.evaluate(() => {
      const items = document.querySelectorAll('.msg-s-message-list-content .msg-s-event-listitem');
      return [...items].map(item => {
        const text = item.querySelector('.msg-s-event__content')?.innerText?.trim();
        const sender = item.querySelector('.msg-s-message-group__name')?.innerText?.trim();
        const time = item.querySelector('time')?.getAttribute('datetime');
        const isInbound = item.classList.contains('msg-s-event-listitem--other');
        return { text, sender, time, isInbound };
      }).filter(m => m.text);
    });

    return messages;
  }
}

module.exports = LinkedInOutreach;
