// Classic end condition picker (S47.3), used by the local setup and the online
// lobby: "until the limit" (default) or "by time" with a few durations.
// Markup: [data-end="limit"|"time"] buttons plus a .time-choice row of
// [data-time="<seconds>"] buttons, shown only for "by time".
import { t } from '../i18n.js';
import { TIME_LIMITS } from '../../../shared/protocol.js';

export { TIME_LIMITS };
export const DEFAULT_TIME = 180;

// Human text for a time limit (seconds) or null.
export function endConditionText(timeLimit) {
  if (timeLimit == null) return t('untilLimit');
  return `${t('byTime')} — ${t('minutes', { n: Math.round(timeLimit / 60) })}`;
}

// Mark the selected buttons for `timeLimit` and show the durations when timed.
export function renderEndChoice(root, timeLimit) {
  if (!root) return;
  const timed = timeLimit != null;
  root.querySelectorAll('[data-end]').forEach((b) => b.classList.toggle('selected', (b.dataset.end === 'time') === timed));
  root.querySelector('.time-choice')?.classList.toggle('hidden', !timed);
  root.querySelectorAll('[data-time]').forEach((b) => {
    b.textContent = t('minutes', { n: Math.round(Number(b.dataset.time) / 60) });
    b.classList.toggle('selected', timed && Number(b.dataset.time) === timeLimit);
  });
}

// Wire the buttons; `onChange(timeLimit)` gets null or the seconds. `current()`
// returns the value shown now (the picker remembers the last duration).
export function bindEndChoice(root, onChange, initial = null) {
  let time = initial ?? DEFAULT_TIME;
  let timed = initial != null;
  const value = () => (timed ? time : null);
  root.querySelectorAll('[data-end]').forEach((b) => b.addEventListener('click', () => {
    timed = b.dataset.end === 'time';
    renderEndChoice(root, value());
    onChange(value());
  }));
  root.querySelectorAll('[data-time]').forEach((b) => b.addEventListener('click', () => {
    time = Number(b.dataset.time);
    timed = true;
    renderEndChoice(root, value());
    onChange(value());
  }));
  renderEndChoice(root, value());
  return {
    current: value,
    // Follow an external value (the lobby's room state) without firing onChange.
    set(next) {
      timed = next != null;
      if (timed) time = next;
      renderEndChoice(root, value());
    },
  };
}
