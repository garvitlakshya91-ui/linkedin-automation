const path = require('path');
const fs = require('fs');
const logger = require('./logger');

const SCRAPER_VERSION = '2.0.0';
const SCREENSHOT_DIR = path.join(__dirname, '../logs/screenshots');

class LinkedInScraper {
  constructor(session) {
    this.session = session;
    this.page = session.page;
  }

  // ── Screenshot on failure for debugging ──────────────
  async captureScreenshot(label) {
    try {
      if (!fs.existsSync(SCREENSHOT_DIR)) fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
      const ts = new Date().toISOString().replace(/[:.]/g, '-');
      const filePath = path.join(SCREENSHOT_DIR, `${label}_${ts}.png`);
      await this.page.screenshot({ path: filePath, fullPage: false });
      logger.info(`Screenshot saved: ${filePath}`);
      return filePath;
    } catch (err) {
      logger.warn(`Screenshot failed: ${err.message}`);
      return null;
    }
  }

  // ── Selector fallback helper ─────────────────────────
  // Tries each selector in order, returns the first match
  async $fallback(...selectors) {
    for (const sel of selectors) {
      const el = await this.page.$(sel);
      if (el) return el;
    }
    return null;
  }

  // Scrape a LinkedIn people search URL and return profile URLs
  async scrapeSearchResults(searchUrl, maxPages = 5) {
    logger.info(`[v${SCRAPER_VERSION}] Scraping search: ${searchUrl}`);
    const profileUrls = [];

    for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
      const url = `${searchUrl}&page=${pageNum}`;
      await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await this.session.humanDelay(2000, 4000);

      // Random scroll before extraction — looks more human
      if (this.session.randomScroll) await this.session.randomScroll();

      // Check for CAPTCHA (multiple selectors)
      const captcha = await this.$fallback(
        '.captcha-container',
        '#captcha-challenge',
        '[data-test="captcha"]'
      );
      if (captcha) {
        logger.warn('CAPTCHA detected, stopping scrape');
        await this.captureScreenshot('captcha');
        break;
      }

      // Extract profile links
      const links = await this.page.evaluate(() => {
        const anchors = document.querySelectorAll('a[href*="/in/"]');
        const urls = new Set();
        anchors.forEach(a => {
          const match = a.href.match(/linkedin\.com\/in\/([^/?]+)/);
          if (match) urls.add(`https://www.linkedin.com/in/${match[1]}/`);
        });
        return [...urls];
      });

      if (links.length === 0) {
        logger.warn(`Page ${pageNum}: 0 profiles — possible DOM change`);
        await this.captureScreenshot(`empty-search-p${pageNum}`);
      }

      profileUrls.push(...links);
      logger.info(`Page ${pageNum}: found ${links.length} profiles`);

      // Check if next page exists (fallback selectors)
      const hasNext = await this.$fallback(
        'button[aria-label="Next"]',
        'button.artdeco-pagination__button--next',
        '[aria-label="Forward"]'
      );
      if (!hasNext) break;

      await this.session.humanDelay(3000, 6000);
    }

    return [...new Set(profileUrls)]; // deduplicate
  }

  // Scrape a full LinkedIn profile page
  async scrapeProfile(profileUrl) {
    logger.info(`[v${SCRAPER_VERSION}] Scraping profile: ${profileUrl}`);
    await this.page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await this.session.humanDelay(2000, 3500);

    // Scroll to load lazy content
    await this.page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 3));
    await this.session.humanDelay(800, 1500);
    await this.page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2));
    await this.session.humanDelay(800, 1500);

    const profile = await this.page.evaluate(() => {
      // ── Selector fallback helper (runs in browser context) ──
      const getText = (...selectors) => {
        for (const sel of selectors) {
          const el = document.querySelector(sel);
          if (el) {
            const text = el.innerText?.trim();
            if (text) return text;
          }
        }
        return null;
      };
      const getAttr = (selectors, attr) => {
        const sels = Array.isArray(selectors) ? selectors : [selectors];
        for (const sel of sels) {
          const el = document.querySelector(sel);
          if (el) {
            const val = el.getAttribute(attr);
            if (val) return val;
          }
        }
        return null;
      };

      // ── Name (multiple selectors) ──
      const fullName = getText(
        'h1.text-heading-xlarge',
        'h1.top-card-layout__title',
        'h1'
      );
      const nameParts = fullName ? fullName.split(' ') : [];

      // ── Headline (multiple selectors) ──
      const headline = getText(
        '.text-body-medium.break-words',
        '[data-generated-suggestion-target]',
        '.top-card-layout__headline'
      );

      // ── Location (multiple selectors) ──
      const location = getText(
        '.text-body-small.inline.t-black--light.break-words',
        '.top-card-layout__first-subline .top-card__subline-item',
        'span.t-black--light.break-words'
      );

      // ── Connections ──
      const connectionsEl =
        document.querySelector('.t-bold span.t-black') ||
        document.querySelector('.t-bold span');
      const connections = connectionsEl ? connectionsEl.innerText.trim() : null;

      // ── Current title & company — scoped to experience section ──
      let currentTitle = null;
      let currentCompany = null;

      // Strategy 1: #experience anchor → section → first list item
      const expAnchor = document.querySelector('#experience');
      if (expAnchor) {
        const expContainer = expAnchor.closest('section') ||
          expAnchor.parentElement?.parentElement;
        if (expContainer) {
          const firstItem = expContainer.querySelector(
            '.pvs-list__paged-list-item, li.pvs-list__item--line-separated'
          );
          if (firstItem) {
            // Primary: aria-hidden spans (LinkedIn 2024/2025 DOM)
            const boldSpans = firstItem.querySelectorAll('.t-bold span[aria-hidden="true"]');
            const normalSpans = firstItem.querySelectorAll('.t-14.t-normal span[aria-hidden="true"]');
            currentTitle = boldSpans[0]?.innerText?.trim() || null;
            const rawCompany = normalSpans[0]?.innerText?.trim() || null;
            currentCompany = rawCompany ? rawCompany.split(' · ')[0].trim() : null;

            // Fallback: visually-hidden accessible text
            if (!currentTitle) {
              const srOnly = firstItem.querySelector('.visually-hidden');
              if (srOnly) currentTitle = srOnly.innerText?.trim() || null;
            }
          }
        }
      }

      // Strategy 2: parse from headline as fallback
      if (!currentTitle && headline) {
        const primary = headline.split(' | ')[0].trim();
        const atMatch = primary.match(/^(.+?)\s*@\s*(.+)$/);
        if (atMatch) {
          currentTitle = atMatch[1].trim();
          currentCompany = currentCompany || atMatch[2].trim();
        } else {
          const atWordMatch = primary.match(/^(.+?)\s+at\s+(.+)$/i);
          if (atWordMatch) {
            currentTitle = atWordMatch[1].trim();
            currentCompany = currentCompany || atWordMatch[2].trim();
          } else {
            currentTitle = primary;
          }
        }
      }

      // ── About / Summary (multiple selectors) ──
      const about = getText(
        '#about ~ div .inline-show-more-text',
        '[data-field="summary"]',
        '#about + .pvs-list__outer-container .inline-show-more-text'
      );

      // ── Profile picture (multiple selectors) ──
      const profilePic = getAttr(
        ['.pv-top-card-profile-picture__image--show', 'img.profile-photo-edit__preview', '.presence-entity__image'],
        'src'
      );

      // LinkedIn ID from URL
      const urlMatch = window.location.href.match(/\/in\/([^/?]+)/);
      const linkedinId = urlMatch ? urlMatch[1] : null;

      return {
        linkedin_url: window.location.href,
        linkedin_id: linkedinId,
        full_name: fullName,
        first_name: nameParts[0] || null,
        last_name: nameParts.slice(1).join(' ') || null,
        headline,
        current_title: currentTitle,
        current_company: currentCompany,
        location,
        connections_count: connections ? parseInt(connections.replace(/\D/g, '')) : null,
        summary: about,
        profile_picture_url: profilePic,
        _scraper_version: '2.0.0',
      };
    });

    // Screenshot if profile extraction returned nothing useful — helps debug DOM changes
    if (!profile?.full_name) {
      await this.captureScreenshot('empty-profile');
    }

    return profile;
  }

  // Check if already connected (with fallback selectors)
  async getConnectionStatus(profileUrl) {
    await this.page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await this.session.humanDelay(1500, 2500);

    const status = await this.page.evaluate(() => {
      const buttons = [...document.querySelectorAll('button')];
      const buttonTexts = buttons.map(b => b.innerText.trim().toLowerCase());

      if (buttonTexts.some(t => t.includes('message'))) return 'connected';
      if (buttonTexts.some(t => t.includes('pending'))) return 'pending';
      if (buttonTexts.some(t => t.includes('connect'))) return 'not_connected';
      return 'unknown';
    });

    return status;
  }
}

module.exports = LinkedInScraper;
