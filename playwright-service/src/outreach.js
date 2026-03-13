const logger = require('./logger');

class LinkedInOutreach {
  constructor(session) {
    this.session = session;
    this.page = session.page;
  }

  // ─────────────────────────────────────────
  // Detect profile connection status
  // Uses aria-labels which are reliable even when class names are obfuscated
  // ─────────────────────────────────────────
  async _detectStatus(profileFirstName) {
    return this.page.evaluate((firstName) => {
      const fLower = (firstName || '').toLowerCase();

      // Find action buttons that belong to THIS profile (not sidebar people)
      // Profile owner buttons have aria-label like "Message Georgia", "Follow Georgia Green"
      // Sidebar buttons have labels like "Invite Adam Aldrete to connect"
      const buttons = [...document.querySelectorAll('button')];

      let hasConnect = false;
      let hasFollow = false;
      let hasPending = false;
      let hasMessage = false;
      let hasMore = false;

      for (const btn of buttons) {
        const text = (btn.innerText || '').trim().toLowerCase();
        const label = (btn.getAttribute('aria-label') || '').toLowerCase();

        // Check if this button is for the profile owner
        const isForOwner = !label || label.includes(fLower) || label === 'more actions';

        // Skip buttons for other people
        if (!isForOwner && (label.startsWith('invite ') || label.startsWith('follow ') || label.startsWith('message '))) {
          continue;
        }

        if (text === 'connect' && isForOwner) hasConnect = true;
        if (text === 'follow' && isForOwner) hasFollow = true;
        if (text === 'pending' || label.includes('pending')) hasPending = true;
        if (text === 'message' && isForOwner) hasMessage = true;
        if (text === 'more' && label === 'more actions') hasMore = true;
      }

      if (hasPending) return 'pending';
      if (hasConnect) return 'available';

      // Connect might be in "More" dropdown
      if (hasMore) return 'check_more';

      // Follow only (no connect, no more)
      if (hasFollow && !hasConnect) return 'follow_only';

      // Message but no connect → already 1st degree
      if (hasMessage && !hasConnect && !hasMore) return 'connected';

      return 'check_more'; // default: try the dropdown
    }, profileFirstName);
  }

  // ─────────────────────────────────────────
  // Send connection request with note
  // ─────────────────────────────────────────
  async sendConnectionRequest(profileUrl, note = null) {
    logger.info(`Sending connection request to: ${profileUrl}`);

    await this.page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await this.session.humanDelay(2500, 5000);

    // Get first name from URL slug for scoping
    const slug = profileUrl.split('/in/')[1]?.replace(/\//g, '') || '';
    const firstName = slug.split('-')[0] || '';

    let status = await this._detectStatus(firstName);
    logger.info(`[STATUS] ${profileUrl} → ${status}`);

    // ── If check_more: open the "More" dropdown and look for Connect ──
    if (status === 'check_more') {
      // Find the VISIBLE "More actions" button (there may be hidden ones on the page)
      let moreBtn = null;
      const moreCandidates = await this.page.$$('button[aria-label="More actions"]');
      for (const btn of moreCandidates) {
        const visible = await btn.isVisible();
        if (visible) { moreBtn = btn; break; }
      }
      if (moreBtn) {
        await moreBtn.click({ timeout: 5000 });
        await this.session.humanDelay(800, 1500);

        // Check dropdown items for Connect
        const hasConnectInMore = await this.page.evaluate(() => {
          const items = document.querySelectorAll('[role="listitem"] span, .artdeco-dropdown__content span, [role="menuitem"] span');
          for (const item of items) {
            const t = (item.innerText || '').trim().toLowerCase();
            if (t === 'connect' || t.includes('connect')) return true;
          }
          return false;
        });

        if (hasConnectInMore) {
          status = 'available_in_more';
          logger.info(`[STATUS] Connect found in More dropdown`);
        } else {
          // Close dropdown
          await this.page.keyboard.press('Escape');
          await this.session.humanDelay(300, 500);
          // Re-assess — if Follow + Message exist, it's follow-only
          status = 'follow_only';
          logger.info(`[STATUS] No Connect in More dropdown → follow_only`);
        }
      } else {
        status = 'follow_only';
      }
    }

    if (status === 'pending') {
      logger.info(`Skipping ${profileUrl} — request already pending`);
      return { success: false, skipped: true, reason: 'pending' };
    }
    if (status === 'connected') {
      logger.info(`Skipping ${profileUrl} — already 1st degree connected`);
      return { success: false, skipped: true, reason: 'connected' };
    }
    if (status === 'follow_only') {
      logger.info(`Profile ${profileUrl} is follow-only (no Connect option)`);
      return { success: false, skipped: true, reason: 'follow_only' };
    }

    // ── Click Connect ──
    let clicked = false;

    if (status === 'available_in_more') {
      // Dropdown is already open — click the Connect item
      const items = await this.page.$$('[role="listitem"], .artdeco-dropdown__content li, [role="menuitem"]');
      for (const item of items) {
        const text = await item.innerText();
        if (text?.trim().toLowerCase().includes('connect')) {
          await item.click();
          clicked = true;
          break;
        }
      }
      if (!clicked) {
        // Try clicking span with text "Connect" inside dropdown
        const connectSpan = await this.page.$('.artdeco-dropdown__content span:text-is("Connect")');
        if (connectSpan) {
          await connectSpan.click();
          clicked = true;
        }
      }
    } else {
      // Direct Connect button — use aria-label to scope to the profile owner
      const btns = await this.page.$$('button');
      for (const btn of btns) {
        const text = await btn.innerText();
        const label = await btn.getAttribute('aria-label');
        if (text?.trim().toLowerCase() === 'connect') {
          // Verify it's for the profile owner, not sidebar
          const labelLower = (label || '').toLowerCase();
          if (!label || labelLower.includes(firstName.toLowerCase()) || labelLower.startsWith('invite')) {
            // Double check: sidebar buttons have "Invite X to connect" where X isn't our profile
            if (labelLower.startsWith('invite ') && !labelLower.includes(firstName.toLowerCase())) {
              continue; // Skip — this is for someone else
            }
            await btn.click();
            clicked = true;
            break;
          }
        }
      }
    }

    if (!clicked) {
      logger.warn(`Could not find Connect button on ${profileUrl}`);
      return { success: false, reason: 'connect_not_found' };
    }

    await this.session.humanDelay(1500, 2500);

    // ── Handle the connection modal ──
    // LinkedIn may show:
    // 1. Modal with "Add a note" + "Send without a note" buttons
    // 2. Modal with "How do you know X?" radio buttons
    // 3. Direct send (no modal)

    // Check if "How do you know" modal appeared — select "Other" and continue
    const howDoYouKnow = await this.page.$('label:has-text("Other")');
    if (howDoYouKnow) {
      await howDoYouKnow.click();
      await this.session.humanDelay(500, 800);
      const connectNext = await this.page.$('button[aria-label="Connect"]');
      if (connectNext) {
        await connectNext.click();
        await this.session.humanDelay(1000, 1500);
      }
    }

    // ── Add a note if provided ──
    let noteAdded = false;
    if (note && note.length > 0) {
      const addNoteBtn = await this.page.$(
        'button[aria-label="Add a note"], button:has-text("Add a note")'
      );
      if (addNoteBtn) {
        await addNoteBtn.click();
        await this.session.humanDelay(800, 1500);
      }

      // Find textarea (might already be visible)
      const noteField = await this.page.$(
        'textarea[name="message"], textarea#custom-message, textarea'
      );
      if (noteField) {
        const truncated = note.substring(0, 200);
        // Use fill() to properly trigger React/LinkedIn input handlers
        await noteField.fill(truncated);
        await this.session.humanDelay(800, 1200);

        // Verify text was entered
        const actualValue = await noteField.inputValue().catch(() => null);
        if (actualValue && actualValue.length > 0) {
          noteAdded = true;
          logger.info(`Added connection note (${actualValue.length} chars)`);
        } else {
          // Fallback: click + keyboard type
          logger.warn('fill() may not have worked, trying keyboard input');
          await noteField.click();
          await this.session.humanDelay(200, 400);
          await noteField.selectText().catch(() => {});
          await this.page.keyboard.press('Backspace');
          await this.page.keyboard.type(truncated, { delay: 30 });
          await this.session.humanDelay(500, 800);
          noteAdded = true;
          logger.info(`Added connection note via keyboard (${truncated.length} chars)`);
        }
      } else {
        logger.warn('No note textarea found — sending without note');
      }
    }

    // ── Submit ──
    await this.session.humanDelay(500, 1000);

    // Find the Send button — try aria-label first, then text inside modal
    let sendBtn = null;
    const sendSelectors = [
      'button[aria-label="Send now"]',
      'button[aria-label="Send invitation"]',
      'button[aria-label="Send without a note"]',
    ];
    for (const sel of sendSelectors) {
      const btn = await this.page.$(sel);
      if (btn && await btn.isVisible()) {
        sendBtn = btn;
        break;
      }
    }
    if (!sendBtn) {
      const modalBtns = await this.page.$$('[role="dialog"] button, .artdeco-modal button');
      for (const btn of modalBtns) {
        const text = (await btn.innerText())?.trim().toLowerCase() || '';
        const visible = await btn.isVisible();
        if (visible && (text === 'send' || text === 'send now' || text === 'send invitation' || text === 'send without a note')) {
          sendBtn = btn;
          break;
        }
      }
    }

    if (sendBtn) {
      const sendText = await sendBtn.innerText();
      const isDisabled = await sendBtn.isDisabled();
      logger.info(`Send button: "${sendText?.trim()}" disabled=${isDisabled}`);

      if (isDisabled) {
        // Note likely exceeds LinkedIn's 200 char limit — trim and retry
        logger.warn('Send button disabled — likely char limit exceeded, retrimming note');
        const textarea = await this.page.$('[role="dialog"] textarea, .artdeco-modal textarea');
        if (textarea) {
          const currentVal = await textarea.inputValue().catch(() => '');
          if (currentVal.length > 200) {
            // Trim to 195 chars to leave margin
            await textarea.fill(currentVal.substring(0, 195));
            await this.session.humanDelay(800, 1200);
          }
          // Dispatch events to trigger validation
          await textarea.evaluate(el => {
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          });
          await this.session.humanDelay(500, 800);
        }
        // Re-check
        const stillDisabled = await sendBtn.isDisabled();
        if (stillDisabled) {
          logger.warn('Send button still disabled — sending without note');
          // Close modal and try "Send without a note" instead
          await this.page.keyboard.press('Escape');
          await this.session.humanDelay(500, 800);
          return { success: false, reason: 'send_button_disabled' };
        }
      }

      await sendBtn.click({ timeout: 5000 });
      await this.session.humanDelay(2000, 3000);

      // Verify modal closed (= request actually sent)
      const modalGone = await this.page.evaluate(() => {
        return !document.querySelector('[role="dialog"] button[aria-label="Send invitation"]');
      });
      if (modalGone) {
        logger.info(`Connection request SENT to ${profileUrl}`);
        return { success: true };
      }
      logger.warn(`Modal still open after clicking Send — request may not have been sent`);
      return { success: false, reason: 'modal_still_open' };
    }

    logger.warn(`Send button not found on ${profileUrl}`);
    return { success: false, reason: 'send_button_not_found' };
  }

  // ─────────────────────────────────────────
  // Follow a profile + try to message
  // ─────────────────────────────────────────
  async followAndMessage(profileUrl, messageText) {
    logger.info(`Following and messaging: ${profileUrl}`);

    await this.page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await this.session.humanDelay(2000, 4000);

    // Click Follow using aria-label (scoped)
    const slug = profileUrl.split('/in/')[1]?.replace(/\//g, '') || '';
    const firstName = slug.split('-')[0] || '';
    const btns = await this.page.$$('button');
    let followed = false;
    for (const btn of btns) {
      const text = await btn.innerText();
      const label = await btn.getAttribute('aria-label');
      if (text?.trim().toLowerCase() === 'follow' && (label || '').toLowerCase().includes(firstName.toLowerCase())) {
        await btn.click();
        followed = true;
        await this.session.humanDelay(1000, 2000);
        logger.info(`Followed ${profileUrl}`);
        break;
      }
    }

    if (!followed) {
      logger.warn(`Could not find Follow button for ${profileUrl}`);
    }

    // Try to send a message
    if (messageText) {
      const msgBtn = await this.page.$(`button[aria-label*="Message ${firstName}" i]`);
      if (msgBtn) {
        await msgBtn.click();
        await this.session.humanDelay(1500, 2500);

        // Check for premium upsell modal — dismiss it
        const premiumModal = await this.page.$('button[aria-label="Dismiss"], button:has-text("Not now"), button:has-text("Got it")');
        if (premiumModal) {
          logger.info('Premium upsell detected — dismissing');
          await premiumModal.click();
          await this.session.humanDelay(500, 1000);
        }

        // Check for subject field (InMail)
        const subjectField = await this.page.$('input[name="subject"], input[placeholder*="Subject"]');
        if (subjectField) {
          await this.session.humanType(subjectField, 'Quick question');
          await this.session.humanDelay(500, 800);
        }

        const msgBox = await this.page.$('.msg-form__contenteditable, div[role="textbox"], textarea');
        if (msgBox) {
          await msgBox.click();
          await this.session.humanDelay(300, 600);
          for (const char of messageText) {
            await this.page.keyboard.type(char);
            await new Promise(r => setTimeout(r, Math.random() * 80 + 30));
          }
          await this.session.humanDelay(800, 1500);

          const sendBtn = await this.page.$('button[aria-label*="Send"], button:has-text("Send")');
          if (sendBtn) {
            await sendBtn.click();
            await this.session.humanDelay(2000, 3000);
            logger.info(`Message sent to ${profileUrl}`);
            return { success: true, followed, messaged: true };
          }
        }
        return { success: true, followed, messaged: false, reason: 'msg_box_not_found' };
      }
      return { success: true, followed, messaged: false, reason: 'no_message_button' };
    }

    return { success: true, followed, messaged: false };
  }

  // ─────────────────────────────────────────
  // Send a message to an existing connection
  // ─────────────────────────────────────────
  async sendMessage(profileUrl, messageText) {
    logger.info(`Sending message to: ${profileUrl}`);

    await this.page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await this.session.humanDelay(2000, 3500);

    const messageBtn = await this.page.$('button[aria-label*="Message"], a[href*="/messaging/"]');
    if (!messageBtn) return { success: false, reason: 'not_connected' };

    await messageBtn.click();
    await this.session.humanDelay(1500, 2500);

    const msgBox = await this.page.$('.msg-form__contenteditable, div[role="textbox"]');
    if (!msgBox) return { success: false, reason: 'message_box_not_found' };

    await msgBox.click();
    await this.session.humanDelay(300, 600);

    for (const char of messageText) {
      await this.page.keyboard.type(char);
      await new Promise(r => setTimeout(r, Math.random() * 80 + 30));
    }

    await this.session.humanDelay(800, 1500);
    await this.page.keyboard.press('Control+Enter');
    await this.session.humanDelay(2000, 3000);

    logger.info('Message sent');
    return { success: true };
  }

  // ─────────────────────────────────────────
  // Check inbox for new replies
  // ─────────────────────────────────────────
  async checkNewReplies() {
    await this.page.goto('https://www.linkedin.com/messaging/', {
      waitUntil: 'domcontentloaded', timeout: 45000,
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
