const logger = require('./logger');

class RateLimiter {
  constructor(dailyLimit = 25) {
    this.dailyLimit = dailyLimit;
    this.actionCount = 0;
    this.resetDate = new Date().toDateString();

    // Weekly tracking — LinkedIn flags accounts that sustain high daily
    // volumes even if each individual day is below the threshold.
    this.weeklyLimit = dailyLimit * 5; // Mon-Fri budget
    this.weeklyCount = 0;
    this.weekStartDate = this._weekStart();
  }

  // ── helpers ────────────────────────────────────────────
  _weekStart() {
    const d = new Date();
    d.setDate(d.getDate() - d.getDay()); // Sunday
    return d.toDateString();
  }

  _jitter(minMs, maxMs) {
    return Math.floor(Math.random() * (maxMs - minMs) + minMs);
  }

  // ── resets ─────────────────────────────────────────────
  reset() {
    const today = new Date().toDateString();
    if (today !== this.resetDate) {
      this.actionCount = 0;
      this.resetDate = today;
      logger.info('Daily rate-limit counter reset');
    }
    const ws = this._weekStart();
    if (ws !== this.weekStartDate) {
      this.weeklyCount = 0;
      this.weekStartDate = ws;
      logger.info('Weekly rate-limit counter reset');
    }
  }

  // ── guards ─────────────────────────────────────────────
  canProceed() {
    this.reset();
    if (this.actionCount >= this.dailyLimit) {
      logger.warn(`Daily limit reached (${this.actionCount}/${this.dailyLimit})`);
      return false;
    }
    if (this.weeklyCount >= this.weeklyLimit) {
      logger.warn(`Weekly limit reached (${this.weeklyCount}/${this.weeklyLimit})`);
      return false;
    }
    return true;
  }

  increment() {
    this.actionCount++;
    this.weeklyCount++;
    logger.info(`Actions today: ${this.actionCount}/${this.dailyLimit} | week: ${this.weeklyCount}/${this.weeklyLimit}`);
  }

  remaining() {
    this.reset();
    const dailyRemain = Math.max(0, this.dailyLimit - this.actionCount);
    const weeklyRemain = Math.max(0, this.weeklyLimit - this.weeklyCount);
    return Math.min(dailyRemain, weeklyRemain);
  }

  // ── delays (all with ±30 % jitter so timings never repeat) ──
  async wait(minMs = 30000, maxMs = 90000) {
    // Add ±30 % jitter to the range itself
    const jitterFactor = 0.7 + Math.random() * 0.6; // 0.7 – 1.3
    const ms = Math.floor(this._jitter(minMs, maxMs) * jitterFactor);
    logger.info(`Waiting ${(ms / 1000).toFixed(1)}s before next action…`);
    await new Promise(r => setTimeout(r, ms));
  }

  async shortWait() {
    await this.wait(1000, 3000);
  }

  async mediumWait() {
    await this.wait(5000, 15000);
  }

  async batchWait() {
    await this.wait(120000, 300000);
  }

  // ── schedule-level jitter (call before starting a pipeline run) ──
  // Adds 0 – maxMinutes of random delay so the n8n cron doesn't always
  // fire at exactly the same wall-clock second.
  async scheduleJitter(maxMinutes = 45) {
    const ms = this._jitter(0, maxMinutes * 60 * 1000);
    if (ms > 5000) {
      logger.info(`Schedule jitter: delaying start by ${(ms / 60000).toFixed(1)} min`);
      await new Promise(r => setTimeout(r, ms));
    }
  }
}

module.exports = RateLimiter;
