/**
 * <offer-countdown-bar>
 *
 * Top-of-page offer strip with a per-visitor countdown.
 *
 * Timer modes (data-mode):
 * - first_visit: the first visit of the day starts a personal window of `data-duration`
 *   minutes. It is stored in localStorage and restarts on the next calendar day.
 * - midnight: counts down to the end of the visitor's current day.
 * - none: no timer, only the rotating messages.
 *
 * When a first_visit window ends, `data-after-expiry` is one of:
 * - midnight: switches to a countdown to the end of the day
 * - hide: hides the bar until tomorrow
 * - static: keeps the messages and hides the timer
 */

const MINUTE = 60 * 1000;
const URGENT_THRESHOLD = 5 * MINUTE;

/** @param {Date} date */
function dayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function nextMidnight() {
  const d = new Date();
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}

const storage = {
  /** @param {string} key */
  get(key) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },
  /** @param {string} key @param {unknown} value */
  set(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* Storage unavailable (private mode, quota): the timer still runs for this page view. */
    }
  },
};

class OfferCountdownBar extends HTMLElement {
  /** @type {number | undefined} */
  #tick;
  /** @type {number | undefined} */
  #rotation;
  #current = 0;
  /** @type {number} */
  #deadline = 0;

  connectedCallback() {
    this.mode = this.dataset.mode || 'first_visit';
    this.durationMs = Number(this.dataset.duration || 30) * MINUTE;
    this.afterExpiry = this.dataset.afterExpiry || 'midnight';
    this.storageKey = this.dataset.storageKey || 'nazar-offer';
    this.designMode = this.hasAttribute('data-design-mode');

    this.timer = /** @type {HTMLElement | null} */ (this.querySelector('[data-timer]'));
    this.timerLabel = this.querySelector('[data-timer-label]');
    this.messages = /** @type {HTMLElement[]} */ (Array.from(this.querySelectorAll('[data-offer-index]')));
    this.units = {
      h: this.querySelector('[data-unit="h"]'),
      m: this.querySelector('[data-unit="m"]'),
      s: this.querySelector('[data-unit="s"]'),
    };
    this.hourParts = Array.from(this.querySelectorAll('[data-unit-wrap="h"]'));

    if (!this.designMode && this.#isDismissedToday()) {
      this.dataset.state = 'hidden';
      return;
    }

    this.#bindEvents();
    this.#startRotation();
    this.#resolveDeadline();
  }

  disconnectedCallback() {
    window.clearInterval(this.#tick);
    window.clearInterval(this.#rotation);
    document.removeEventListener('visibilitychange', this.#onVisibilityChange);
  }

  /* ---------------------------------------------------------------- timer */

  #resolveDeadline() {
    window.clearInterval(this.#tick);

    if (this.mode === 'none') return;

    if (this.mode === 'midnight') {
      this.#runCountdown(nextMidnight());
      return;
    }

    // first_visit: one window per browser per day.
    const now = Date.now();
    const today = dayKey();
    const windowKey = `${this.storageKey}:window`;
    let record = storage.get(windowKey);

    if (!record || record.day !== today || typeof record.start !== 'number') {
      record = { day: today, start: now };
      storage.set(windowKey, record);
    }

    const windowEnd = record.start + this.durationMs;

    if (now < windowEnd) {
      this.#runCountdown(windowEnd, () => this.#resolveDeadline());
      return;
    }

    this.#handleExpiry();
  }

  #handleExpiry() {
    // Keep the bar visible in the theme editor so the merchant can edit it.
    const behaviour = this.designMode && this.afterExpiry === 'hide' ? 'static' : this.afterExpiry;

    if (behaviour === 'hide') {
      this.dataset.state = 'hidden';
      return;
    }

    if (behaviour === 'midnight') {
      const label = this.querySelector('template[data-midnight-label]');
      const text = label instanceof HTMLTemplateElement ? label.content.textContent?.trim() : '';
      if (text && this.timerLabel) this.timerLabel.textContent = text;
      this.#runCountdown(nextMidnight(), () => this.#resolveDeadline());
      return;
    }

    if (this.timer) this.timer.hidden = true;
  }

  /**
   * @param {number} deadline - epoch ms
   * @param {() => void} [onComplete]
   */
  #runCountdown(deadline, onComplete) {
    this.#deadline = deadline;
    if (this.timer) this.timer.hidden = false;

    const update = () => {
      const remaining = Math.max(0, this.#deadline - Date.now());
      this.#render(remaining);

      if (remaining <= 0) {
        window.clearInterval(this.#tick);
        onComplete?.();
      }
    };

    update();
    this.#tick = window.setInterval(update, 1000);
  }

  /** @param {number} ms */
  #render(ms) {
    const totalSeconds = Math.floor(ms / 1000);
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;

    const showHours = h > 0;
    for (const el of this.hourParts) /** @type {HTMLElement} */ (el).hidden = !showHours;

    if (this.units.h) this.units.h.textContent = String(h).padStart(2, '0');
    if (this.units.m) this.units.m.textContent = String(m).padStart(2, '0');
    if (this.units.s) this.units.s.textContent = String(s).padStart(2, '0');

    this.toggleAttribute('data-urgent', ms > 0 && ms <= URGENT_THRESHOLD);
  }

  /* ------------------------------------------------------------- messages */

  #startRotation() {
    if (this.messages.length < 2) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const seconds = Number(this.dataset.rotate || 5);
    this.#rotation = window.setInterval(() => {
      if (this.matches(':hover') || this.contains(document.activeElement) || document.hidden) return;
      this.#show(this.#current + 1);
    }, seconds * 1000);
  }

  /** @param {number} index */
  #show(index) {
    const count = this.messages.length;
    this.#current = ((index % count) + count) % count;
    this.messages.forEach((el, i) => {
      if (i === this.#current) el.removeAttribute('aria-hidden');
      else el.setAttribute('aria-hidden', 'true');
    });
  }

  /* --------------------------------------------------------------- events */

  #bindEvents() {
    this.addEventListener('click', this.#onClick);
    document.addEventListener('visibilitychange', this.#onVisibilityChange);

    // Theme editor: show the selected block.
    this.addEventListener('shopify:block:select', (event) => {
      const target = /** @type {HTMLElement} */ (event.target);
      const index = this.messages.indexOf(target);
      if (index > -1) this.#show(index);
    });
  }

  /** @param {MouseEvent} event */
  #onClick = (event) => {
    const target = /** @type {HTMLElement} */ (event.target);

    const copyButton = /** @type {HTMLElement | null} */ (target.closest('[data-copy-code]'));
    if (copyButton) {
      const code = copyButton.dataset.copyCode || '';
      navigator.clipboard?.writeText(code).then(() => {
        copyButton.setAttribute('data-copied', '');
        window.setTimeout(() => copyButton.removeAttribute('data-copied'), 2000);
      });
      return;
    }

    if (target.closest('[data-dismiss]')) {
      this.dataset.state = 'closing';
      if (!this.designMode) storage.set(`${this.storageKey}:dismissed`, dayKey());
      window.setTimeout(() => {
        this.dataset.state = 'hidden';
        window.dispatchEvent(new Event('resize')); // let the sticky header re-measure
      }, 400);
    }
  };

  // Timers are throttled in background tabs; re-sync on return.
  #onVisibilityChange = () => {
    if (!document.hidden && this.dataset.state !== 'hidden') this.#resolveDeadline();
  };

  #isDismissedToday() {
    return storage.get(`${this.storageKey}:dismissed`) === dayKey();
  }
}

if (!customElements.get('offer-countdown-bar')) {
  customElements.define('offer-countdown-bar', OfferCountdownBar);
}
