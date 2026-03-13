/**
 * Smoke tests for pure-logic functions (no external dependencies).
 * Run with: node src/test.js
 */
const assert = require('assert');

// ─── Test: RateLimiter ────────────────────────────────────────────────────────
const RateLimiter = require('./rateLimiter');

{
  const rl = new RateLimiter(3);

  assert.strictEqual(rl.canProceed(), true, 'should allow actions under limit');
  assert.strictEqual(rl.remaining(), 3, 'remaining should be 3');

  rl.increment();
  rl.increment();
  rl.increment();

  assert.strictEqual(rl.canProceed(), false, 'should block when limit reached');
  assert.strictEqual(rl.remaining(), 0, 'remaining should be 0');

  // Simulate day rollover
  rl.resetDate = 'Mon Jan 01 2000';
  assert.strictEqual(rl.canProceed(), true, 'should reset on new day');
  assert.strictEqual(rl.remaining(), 3, 'remaining should reset to 3');

  console.log('PASS RateLimiter');
}

// ─── Test: parseJSON (from ai.js) ────────────────────────────────────────────
// Inline the function since it's not exported
function parseJSON(text) {
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  return JSON.parse(cleaned);
}

{
  // Plain JSON
  const plain = parseJSON('{"score": 75, "icp_fit": "strong"}');
  assert.strictEqual(plain.score, 75, 'should parse plain JSON');

  // Fenced with ```json
  const fenced = parseJSON('```json\n{"score": 80, "icp_fit": "moderate"}\n```');
  assert.strictEqual(fenced.score, 80, 'should parse ```json fenced JSON');

  // Fenced with plain ```
  const fenced2 = parseJSON('```\n{"score": 60}\n```');
  assert.strictEqual(fenced2.score, 60, 'should parse plain fenced JSON');

  // Throws on invalid JSON
  assert.throws(() => parseJSON('not json'), SyntaxError, 'should throw on invalid JSON');

  console.log('PASS parseJSON');
}

// ─── Test: isInbound logic in outreach.js readConversation ───────────────────
{
  // Simulates the DOM classList logic used in outreach.js readConversation
  // 'msg-s-event-listitem--other' means the OTHER person sent it = inbound
  function classifyItem(classNames) {
    return classNames.includes('msg-s-event-listitem--other');
  }

  assert.strictEqual(classifyItem(['msg-s-event-listitem', 'msg-s-event-listitem--other']), true, 'other person message is inbound');
  assert.strictEqual(classifyItem(['msg-s-event-listitem']), false, 'own message is not inbound');

  console.log('PASS isInbound logic');
}

console.log('\nAll tests passed.');
