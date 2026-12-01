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
const MEMORY_WINDOW = Object.create(null);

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
      return raw ? JSON.parse(raw) : (MEMORY_WINDOW[key] || null);
    } catch {
      return MEMORY_WINDOW[key] || null;
    }
  },
  /** @param {string} key @param {unknown} value */
  set(key, value) {
    MEMORY_WINDOW[key] = value;
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* Storage unavailable (private mode, quota): the timer still runs for this page view. */
    }
  },
};

/**
 * Resolves the visitor's daily offer window record, migrating any pre-existing today record
 * from `legacyKey` so first-visit 30-min timers never drift across reloads or components.
 * @param {{ windowKey: string, legacyWindowKey?: string, durationMs: number }} opts
 */
function resolveDailyWindow({ windowKey, legacyWindowKey = '', durationMs }) {
  const now = Date.now();
  const today = dayKey();

  /** @param {unknown} rec */
  const isValidToday = (rec) =>
    Boolean(
      rec &&
        typeof rec === 'object' &&
        /** @type {{ day?: unknown }} */ (rec).day === today &&
        typeof (/** @type {{ start?: unknown }} */ (rec).start) === 'number' &&
        Number.isFinite(/** @type {{ start: number }} */ (rec).start) &&
        /** @type {{ start: number }} */ (rec).start > 0 &&
        /** @type {{ start: number }} */ (rec).start <= now + 5000
    );

  let record = storage.get(windowKey);
  if (!isValidToday(record) && legacyWindowKey) {
    const legacyRec = storage.get(legacyWindowKey);
    if (isValidToday(legacyRec)) record = legacyRec;
  }
  if (!isValidToday(record)) {
    const pre = window.__nazarOffer;
    if (
      pre &&
      pre.day === today &&
      typeof pre.start === 'number' &&
      Number.isFinite(pre.start) &&
      pre.start <= now + 5000 &&
      pre.windowKey === windowKey
    ) {
      record = { day: today, start: pre.start };
    }
  }
  if (!isValidToday(record)) {
    record = { day: today, start: now };
  }
  storage.set(windowKey, record);
  const start = /** @type {{ start: number }} */ (record).start;
  return {
    day: today,
    start,
    end: start + durationMs,
    now,
  };
}

class OfferCountdownBar extends HTMLElement {
  /** @type {number | undefined} */
  #tick;
  /** @type {number | undefined} */
  #rotation;
  /** @type {number | undefined} */
  #midnightReset;
  #current = 0;
  /** @type {number} */
  #deadline = 0;

  connectedCallback() {
    this.mode = this.dataset.mode || 'first_visit';
    this.durationMinutes = Math.max(1, Number(this.dataset.duration || 30) || 30);
    this.durationMs = this.durationMinutes * MINUTE;
    this.afterExpiry = this.dataset.afterExpiry || 'midnight';
    this.campaignId = this.dataset.campaignId || 'daily-deals';
    this.storageKey = this.dataset.storageKey || 'nazar-offer';
    this.windowKey = `nazar-offer:${this.campaignId}:window`;
    this.legacyWindowKey = `${this.storageKey}:window`;
    this.designMode = this.hasAttribute('data-design-mode');

    this.timer = /** @type {HTMLElement | null} */ (this.querySelector('[data-timer]'));
    this.timerLabel = this.querySelector('[data-timer-label]');
    this.initialTimerLabel = this.timerLabel?.textContent?.trim() || 'Ends in';
    this.messages = /** @type {HTMLElement[]} */ (Array.from(this.querySelectorAll('[data-offer-index]')));
    this.units = {
      h: this.querySelector('[data-unit="h"]'),
      m: this.querySelector('[data-unit="m"]'),
      s: this.querySelector('[data-unit="s"]'),
    };
    this.hourParts = Array.from(this.querySelectorAll('[data-unit-wrap="h"]'));

    this.#bindEvents();
    this.#startRotation();
    this.#resolveDeadline();
  }

  disconnectedCallback() {
    window.clearInterval(this.#tick);
    window.clearInterval(this.#rotation);
    window.clearTimeout(this.#midnightReset);
    document.removeEventListener('visibilitychange', this.#onVisibilityChange);
    window.removeEventListener('pageshow', this.#onVisibilityChange);
    window.removeEventListener('storage', this.#onStorageChange);
  }

  /* ---------------------------------------------------------------- timer */

  #scheduleMidnightReset() {
    window.clearTimeout(this.#midnightReset);
    const delay = Math.min(Math.max(500, nextMidnight() - Date.now() + 250), 24 * 60 * 60 * 1000 + 5000);
    this.#midnightReset = window.setTimeout(() => {
      this.#resolveDeadline();
    }, delay);
  }

  #resolveDeadline() {
    window.clearInterval(this.#tick);
    this.#scheduleMidnightReset();

    if (!this.designMode && this.#isDismissedToday()) {
      this.dataset.state = 'hidden';
      return;
    }

    if (this.dataset.state === 'hidden' || this.dataset.state === 'closing') {
      delete this.dataset.state;
    }
    if (this.timerLabel && this.initialTimerLabel) {
      this.timerLabel.textContent = this.initialTimerLabel;
    }

    if (this.mode === 'none') return;

    if (this.mode === 'midnight') {
      this.#runCountdown(nextMidnight(), () => this.#resolveDeadline());
      return;
    }

    // first_visit: one personal window per browser per calendar day (resets daily).
    const { day, start, end, now } = resolveDailyWindow({
      windowKey: this.windowKey,
      legacyWindowKey: this.legacyWindowKey,
      durationMs: this.durationMs,
    });

    window.__nazarOffer = {
      campaignId: this.campaignId,
      durationMinutes: this.durationMinutes,
      windowKey: this.windowKey,
      day,
      start,
      end,
    };
    window.dispatchEvent(new CustomEvent('nazar:offer-window-updated', { detail: window.__nazarOffer }));

    if (now < end) {
      this.#runCountdown(end, () => this.#resolveDeadline());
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
    window.addEventListener('pageshow', this.#onVisibilityChange);
    window.addEventListener('storage', this.#onStorageChange);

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

  // Timers are throttled in background tabs and frozen across bfcache/midnight; always re-sync.
  #onVisibilityChange = () => {
    if (!document.hidden) this.#resolveDeadline();
  };

  /** @param {StorageEvent} event */
  #onStorageChange = (event) => {
    if (!event.key || event.key === this.windowKey || event.key === `${this.storageKey}:dismissed`) {
      this.#resolveDeadline();
    }
  };

  #isDismissedToday() {
    return storage.get(`${this.storageKey}:dismissed`) === dayKey();
  }
}

if (!customElements.get('offer-countdown-bar')) {
  customElements.define('offer-countdown-bar', OfferCountdownBar);
}
