const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const logger = require('./logger');

const SESSION_PATH = path.join(__dirname, '../.sessions');

class BrowserSession {
  constructor() {
    this.browser = null;
    this.context = null;
    this.page = null;
  }

  async launch(headless = true) {
    if (!fs.existsSync(SESSION_PATH)) fs.mkdirSync(SESSION_PATH, { recursive: true });

    this.browser = await chromium.launch({
      headless,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-blink-features=AutomationControlled',
        '--disable-dev-shm-usage',
        '--window-size=1280,900',
      ],
    });

    // Load saved session if exists
    const sessionFile = path.join(SESSION_PATH, 'linkedin-session.json');
    const storageState = fs.existsSync(sessionFile) ? sessionFile : undefined;

    this.context = await this.browser.newContext({
      storageState,
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      viewport: { width: 1280, height: 900 },
      locale: 'en-GB',
      timezoneId: 'Europe/London',
      extraHTTPHeaders: {
        'Accept-Language': 'en-GB,en;q=0.9',
      },
    });

    // Mask automation signals
    await this.context.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
      window.chrome = { runtime: {} };
    });

    this.page = await this.context.newPage();
    logger.info('Browser launched');
    return this;
  }

  async login(email, password) {
    logger.info('Logging into LinkedIn...');
    await this.page.goto('https://www.linkedin.com/login', { waitUntil: 'domcontentloaded' });
    await this.humanDelay(1000, 2000);

    await this.page.fill('#username', email);
    await this.humanDelay(300, 700);
    await this.page.fill('#password', password);
    await this.humanDelay(500, 1000);
    await this.page.click('[data-litms-control-urn="login-submit"]');
    await this.page.waitForURL('**/feed/**', { timeout: 30000 });

    // Save session
    const sessionFile = path.join(SESSION_PATH, 'linkedin-session.json');
    await this.context.storageState({ path: sessionFile });
    logger.info('Login successful, session saved');
  }

  async isLoggedIn() {
    try {
      await this.page.goto('https://www.linkedin.com/feed/', { waitUntil: 'domcontentloaded', timeout: 30000 });
      return this.page.url().includes('/feed/');
    } catch {
      return false;
    }
  }

  async ensureLoggedIn() {
    const loggedIn = await this.isLoggedIn();
    if (!loggedIn) {
      const { LINKEDIN_EMAIL, LINKEDIN_PASSWORD } = process.env;
      if (!LINKEDIN_EMAIL || !LINKEDIN_PASSWORD) throw new Error('LinkedIn credentials not set');
      await this.login(LINKEDIN_EMAIL, LINKEDIN_PASSWORD);
    }
  }

  // Human-like random delay with ±25 % jitter so patterns never repeat
  async humanDelay(min = 500, max = 2000) {
    const jitter = 0.75 + Math.random() * 0.5; // 0.75 – 1.25
    const ms = Math.floor((Math.random() * (max - min) + min) * jitter);
    await new Promise(r => setTimeout(r, ms));
  }

  // Random scroll before interacting — makes browser look human
  async randomScroll() {
    const scrollY = Math.floor(Math.random() * 400 + 100);
    await this.page.evaluate(y => window.scrollBy(0, y), scrollY);
    await this.humanDelay(300, 800);
  }

  // Human-like typing with variable speed per character
  async humanType(selectorOrElement, text) {
    // Support both string selectors and element handles
    if (typeof selectorOrElement === 'string') {
      await this.page.click(selectorOrElement);
    } else {
      await selectorOrElement.click();
    }
    await this.humanDelay(200, 400);
    for (const char of text) {
      await this.page.keyboard.type(char);
      // Variable speed: fast for common letters, slower for special chars
      const base = /[a-zA-Z ]/.test(char) ? 40 : 80;
      await new Promise(r => setTimeout(r, Math.random() * 120 + base));
    }
  }

  async close() {
    if (this.browser) await this.browser.close();
  }
}

module.exports = BrowserSession;
