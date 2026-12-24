import { resolveUnifiedInteractionFrame } from './actor-interaction.mjs';

const none = reason => Object.freeze({ action: null, targetId: null, reason });

/**
 * Accept the shared unified snapshot or its raw inputs. Pass the displayed
 * candidate as intent.expected on dispatch. Only an explicit button click
 * (source: 'button', action, targetId) may select a secondary action.
 */
export function resolvePrimary(frame, intent = {}) {
  if (!frame) return none('missing-frame');
  const button = intent.source === 'button';
  const target = intent.event?.target ?? intent.activeElement;
  if (!button && (target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/i.test(target?.tagName))) {
    return none('editing');
  }
  if (!button && (intent.event?.repeat || intent.isRepeat || intent.guard?.getState().awaitRelease)) {
    return none('await-release');
  }
  const snapshot = frame.candidates ? frame : resolveUnifiedInteractionFrame({
    ...frame, streetCandidate: frame.streetCandidate ?? frame.spot ?? frame.candidate,
  });
  const expected = intent.expected ?? (intent.targetId != null ? intent : null);
  const matches = c => c?.action === expected?.action && c?.targetId === expected?.targetId;
  const candidate = button && expected ? snapshot.candidates.find(matches) : snapshot.primary;
  const now = intent.nowSec ?? frame.nowSec ?? 0;
  if (now > expected?.expiresAtSec || now > candidate?.expiresAtSec) return none('candidate-expired-refreshed');
  if (expected && (!candidate || !matches(candidate))) return none('candidate-changed-refreshed');
  if (!candidate || candidate.visible === false || candidate.available === false) return none('no-primary');
  if (candidate.action === 'venue-exit' && candidate.reason !== 'at-venue-exit' && !(button && expected)) {
    return none('independent-exit-only');
  }
  return candidate;
}
