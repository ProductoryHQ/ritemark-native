/**
 * Sprint 180 PR 5 (R7): Google's failure texts, and when a Gemini turn that ended is a failure.
 * Run: npx tsx src/gemini/geminiFailures.test.ts
 */
import assert from 'node:assert/strict';
import { GEMINI_QUOTA_TEXT, geminiFailureReason, geminiTurnFailure } from './geminiFailures';

// Each of Google's texts (agy 1.5.24), whole
assert.equal(geminiFailureReason('You have exhausted your quota on this model.'), 'quota');
assert.equal(geminiFailureReason('Your AI credits balance is too low to continue.'), 'credits');
assert.equal(geminiFailureReason("Your organization's prepaid balance is insufficient. Contact your administrator to add funds."), 'credits');
assert.equal(geminiFailureReason('Account ineligible: location_not_eligible'), 'region');
assert.equal(geminiFailureReason('Account ineligible: tier_not_eligible'), 'subscription');
assert.equal(geminiFailureReason('Ineligible tier: {id: free}'), 'subscription');
assert.equal(geminiFailureReason('Your account is blocked due to a Terms of Service violation. Appeal: https://support.google.com/x'), 'blocked');
assert.equal(geminiFailureReason('Verify your account to continue. https://accounts.google.com/signin/continue'), 'verify');

// An answer that talks about these is an answer: the text must be the whole message, from its start
assert.equal(geminiFailureReason('Here is what "You have exhausted your quota on this model." means: …'), undefined);
assert.equal(geminiFailureReason('If you see "Account ineligible", check your region.'), undefined);
assert.equal(geminiFailureReason(`You have exhausted your quota on this model.${' And more.'.repeat(60)}`), undefined, 'not a long message');
assert.equal(geminiFailureReason(undefined), undefined);
assert.equal(geminiFailureReason(''), undefined);

// A turn ended as a refusal is the quota's, in Google's words when it gave some
assert.equal(geminiTurnFailure('refusal', undefined), GEMINI_QUOTA_TEXT);
assert.equal(geminiTurnFailure('refusal', 'You have exhausted your quota on this model.'), 'You have exhausted your quota on this model.');
// The Development manager's review of #1200: a refusal isn't only the quota's (a model's safety block ends that way too)
assert.equal(geminiTurnFailure('refusal', "I can't help with that request."), "I can't help with that request.", 'short words: a failure in those words');
assert.equal(geminiTurnFailure('refusal', 'x'.repeat(500)), undefined, 'a longer reply is the answer, never the quota card');
// A turn that ended normally with one of Google's failure texts, or agy's generic one, is a failure
assert.equal(geminiTurnFailure('end_turn', 'Your AI credits balance is too low to continue.'), 'Your AI credits balance is too low to continue.');
assert.equal(geminiTurnFailure('end_turn', 'Agent execution terminated due to error.'), 'Agent execution terminated due to error.');
// An answer stays an answer
assert.equal(geminiTurnFailure('end_turn', 'The summary is ready.'), undefined);
assert.equal(geminiTurnFailure('end_turn', undefined), undefined);
assert.equal(geminiTurnFailure(undefined, 'Done.'), undefined);

console.log('geminiFailures: all assertions passed');
