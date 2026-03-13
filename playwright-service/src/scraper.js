const logger = require('./logger');

class LinkedInScraper {
  constructor(session) {
    this.session = session;
    this.page = session.page;
  }

  // Scrape a LinkedIn people search URL and return profile URLs
  async scrapeSearchResults(searchUrl, maxPages = 5) {
    logger.info(`Scraping search: ${searchUrl}`);
    const profileUrls = [];

    for (let page = 1; page <= maxPages; page++) {
      const url = `${searchUrl}&page=${page}`;
      await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await this.session.humanDelay(2000, 4000);

      // Check for CAPTCHA
      if (await this.page.$('.captcha-container')) {
        logger.warn('CAPTCHA detected, stopping scrape');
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

      profileUrls.push(...links);
      logger.info(`Page ${page}: found ${links.length} profiles`);

      // Check if next page exists
      const hasNext = await this.page.$('button[aria-label="Next"]');
      if (!hasNext) break;

      await this.session.humanDelay(3000, 6000);
    }

    return [...new Set(profileUrls)]; // deduplicate
  }

  // Scrape a full LinkedIn profile page
  async scrapeProfile(profileUrl) {
    logger.info(`Scraping profile: ${profileUrl}`);
    await this.page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await this.session.humanDelay(2000, 3500);

    // Scroll to load lazy content
    await this.page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 3));
    await this.session.humanDelay(800, 1500);
    await this.page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2));
    await this.session.humanDelay(800, 1500);

    const profile = await this.page.evaluate(() => {
      const getText = selector => {
        const el = document.querySelector(selector);
        return el ? el.innerText.trim() : null;
      };
      const getAttr = (selector, attr) => {
        const el = document.querySelector(selector);
        return el ? el.getAttribute(attr) : null;
      };

      // Extract name
      const fullName = getText('h1.text-heading-xlarge') || getText('h1');
      const nameParts = fullName ? fullName.split(' ') : [];

      // Extract headline
      const headline = getText('.text-body-medium.break-words') ||
        getText('[data-generated-suggestion-target]');

      // Extract location
      const location = getText('.text-body-small.inline.t-black--light.break-words');

      // Extract connections
      const connectionsEl = document.querySelector('.t-bold span');
      const connections = connectionsEl ? connectionsEl.innerText.trim() : null;

      // Extract current title and company — scoped to the experience section
      // to avoid matching "You both worked at X" or mutual connections callouts
      let currentTitle = null;
      let currentCompany = null;

      // Strategy 1: find the experience section and get first list item
      const expAnchor = document.querySelector('#experience');
      if (expAnchor) {
        // Walk up to the section container, then find the first pvs list item
        const expContainer = expAnchor.closest('section') ||
          expAnchor.parentElement?.parentElement;
        if (expContainer) {
          const firstItem = expContainer.querySelector('.pvs-list__paged-list-item');
          if (firstItem) {
            // aria-hidden spans hold the visible text in LinkedIn's 2024/2025 DOM
            const boldSpans = firstItem.querySelectorAll('.t-bold span[aria-hidden="true"]');
            const normalSpans = firstItem.querySelectorAll('.t-14.t-normal span[aria-hidden="true"]');
            currentTitle = boldSpans[0]?.innerText?.trim() || null;
            // Company may include " · Full-time" — strip the employment type
            const rawCompany = normalSpans[0]?.innerText?.trim() || null;
            currentCompany = rawCompany ? rawCompany.split(' · ')[0].trim() : null;
          }
        }
      }

      // Strategy 2: parse from headline if experience section gave nothing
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

      // Extract summary / about
      const about = getText('#about ~ div .inline-show-more-text') ||
        getText('[data-field="summary"]');

      // Profile image
      const profilePic = getAttr('.pv-top-card-profile-picture__image--show', 'src') ||
        getAttr('img.profile-photo-edit__preview', 'src');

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
      };
    });

    return profile;
  }

  // Check if already connected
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
