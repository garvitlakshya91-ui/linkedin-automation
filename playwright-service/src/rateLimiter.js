const logger = require('./logger');

class RateLimiter {
  constructor(dailyLimit = 30) {
    this.dailyLimit = dailyLimit;
    this.actionCount = 0;
    this.resetDate = new Date().toDateString();
  }

  reset() {
    const today = new Date().toDateString();
    if (today !== this.resetDate) {
      this.actionCount = 0;
      this.resetDate = today;
      logger.info('Daily rate limit counter reset');
    }
  }

  canProceed() {
    this.reset();
    return this.actionCount < this.dailyLimit;
  }

  increment() {
    this.actionCount++;
    logger.info(`Actions today: ${this.actionCount}/${this.dailyLimit}`);
  }

  remaining() {
    this.reset();
    return Math.max(0, this.dailyLimit - this.actionCount);
  }

  // Random delay between actions (30–90 seconds by default)
  async wait(minMs = 30000, maxMs = 90000) {
    const ms = Math.floor(Math.random() * (maxMs - minMs) + minMs);
    logger.info(`Waiting ${(ms / 1000).toFixed(1)}s before next action...`);
    await new Promise(r => setTimeout(r, ms));
  }

  // Short wait for page interactions (1–3 seconds)
  async shortWait() {
    await this.wait(1000, 3000);
  }

  // Medium wait between profile views (5–15 seconds)
  async mediumWait() {
    await this.wait(5000, 15000);
  }

  // Long wait between batches (2–5 minutes)
  async batchWait() {
    await this.wait(120000, 300000);
  }
}

module.exports = RateLimiter;
