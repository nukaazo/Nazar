/**
 * <royal-slideshow>
 *
 * Zara-inspired editorial hero carousel.
 * Autoplay timing is driven by the CSS progress animation on the active tab
 * (`.hero-slider__dot-fill`): when it ends, the slideshow advances. Pausing
 * uses `animation-play-state: paused` via [data-paused], keeping the bar
 * perfectly synchronized with the slide timer and updating the active tone
 * (`light` | `dark`) and chapter counter.
 */

const SWIPE_THRESHOLD = 50;

class RoyalSlideshow extends HTMLElement {
  #current = 0;
  /** @type {{ x: number, y: number } | null} */
  #pointerStart = null;
  #didSwipe = false;

  connectedCallback() {
    this.track = /** @type {HTMLElement | null} */ (this.querySelector('.hero-slider__track'));
    this.slides = /** @type {HTMLElement[]} */ (Array.from(this.querySelectorAll('[data-slide]')));
    this.tabs = /** @type {HTMLElement[]} */ (Array.from(this.querySelectorAll('[data-goto]')));
    this.counter = this.querySelector('[data-counter]');
    this.chapter = this.querySelector('[data-chapter]');

    if (this.slides.length === 0) return;

    this.#syncHud(0);
    if (this.slides.length < 2) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.autoplay = this.dataset.autoplay === 'true' && !reducedMotion;
    if (!this.autoplay) this.dataset.autoplay = 'false';

    this.addEventListener('click', this.#onClick);
    this.addEventListener('keydown', this.#onKeydown);
    this.addEventListener('animationend', this.#onAnimationEnd);
    this.addEventListener('pointerdown', this.#onPointerDown);
    this.addEventListener('pointerup', this.#onPointerUp);
    this.addEventListener('pointercancel', () => (this.#pointerStart = null));

    this.addEventListener('mouseenter', () => this.#setPaused('hover', true));
    this.addEventListener('mouseleave', () => this.#setPaused('hover', false));
    this.addEventListener('focusin', () => this.#setPaused('focus', true));
    this.addEventListener('focusout', (e) => {
      if (!this.contains(/** @type {Node | null} */ (e.relatedTarget))) this.#setPaused('focus', false);
    });
    document.addEventListener('visibilitychange', this.#onVisibilityChange);

    this.addEventListener('shopify:block:select', this.#onBlockSelect);
    this.addEventListener('shopify:block:deselect', () => this.#setPaused('editor', false));
  }

  disconnectedCallback() {
    document.removeEventListener('visibilitychange', this.#onVisibilityChange);
  }

  next() {
    this.goTo(this.#current + 1);
  }

  previous() {
    this.goTo(this.#current - 1);
  }

  /** @param {number} index */
  goTo(index) {
    const count = this.slides.length;
    const target = ((index % count) + count) % count;
    if (target === this.#current) return;

    this.#current = target;
    if (this.track) {
      this.track.style.transform = `translate3d(-${target * 100}%, 0, 0)`;
    }

    this.slides.forEach((slide, i) => {
      const active = i === target;
      slide.classList.toggle('is-active', active);
      slide.toggleAttribute('inert', !active);
      if (active) slide.removeAttribute('aria-hidden');
      else slide.setAttribute('aria-hidden', 'true');
      slide.querySelectorAll('a').forEach((link) => {
        if (active) link.removeAttribute('tabindex');
        else link.setAttribute('tabindex', '-1');
      });
    });

    this.tabs.forEach((tab, i) => {
      const active = i === target;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
    });

    this.#syncHud(target);
  }

  /** @param {number} index */
  #syncHud(index) {
    const activeSlide = this.slides[index];
    if (!activeSlide) return;

    this.dataset.activeTone = activeSlide.dataset.tone || 'light';
    if (this.counter) {
      this.counter.textContent = String(index + 1).padStart(2, '0');
    }
    if (this.chapter) {
      this.chapter.textContent = activeSlide.dataset.chapter || '';
    }
  }

  /* ------------------------------------------------------------ pausing */

  /** @type {Set<string>} */
  #pauseReasons = new Set();

  /**
   * @param {string} reason
   * @param {boolean} paused
   */
  #setPaused(reason, paused) {
    if (paused) this.#pauseReasons.add(reason);
    else this.#pauseReasons.delete(reason);
    this.toggleAttribute('data-paused', this.#pauseReasons.size > 0);
  }

  #togglePlay() {
    const paused = !this.#pauseReasons.has('user');
    this.#setPaused('user', paused);
    this.toggleAttribute('data-user-paused', paused);

    const button = this.querySelector('[data-toggle-play]');
    if (button) {
      button.setAttribute('aria-pressed', String(paused));
      button.setAttribute('aria-label', paused ? 'Play slideshow' : 'Pause slideshow');
    }
  }

  /* ------------------------------------------------------------- events */

  /** @param {MouseEvent} event */
  #onClick = (event) => {
    if (this.#didSwipe) {
      event.preventDefault();
      this.#didSwipe = false;
      return;
    }

    const target = /** @type {HTMLElement} */ (event.target);

    if (target.closest('[data-next]')) return this.next();
    if (target.closest('[data-prev]')) return this.previous();
    if (target.closest('[data-toggle-play]')) return this.#togglePlay();

    const tab = /** @type {HTMLElement | null} */ (target.closest('[data-goto]'));
    if (tab) this.goTo(Number(tab.dataset.goto));
  };

  /** @param {KeyboardEvent} event */
  #onKeydown = (event) => {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      this.next();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      this.previous();
    }
  };

  /** @param {AnimationEvent} event */
  #onAnimationEnd = (event) => {
    if (!this.autoplay || event.animationName !== 'hs-progress') return;
    this.next();
  };

  /** @param {PointerEvent} event */
  #onPointerDown = (event) => {
    this.#didSwipe = false;
    this.#pointerStart = { x: event.clientX, y: event.clientY };
  };

  /** @param {PointerEvent} event */
  #onPointerUp = (event) => {
    if (!this.#pointerStart) return;
    const dx = event.clientX - this.#pointerStart.x;
    const dy = event.clientY - this.#pointerStart.y;
    this.#pointerStart = null;

    if (Math.abs(dx) > SWIPE_THRESHOLD && Math.abs(dx) > Math.abs(dy)) {
      this.#didSwipe = true;
      dx < 0 ? this.next() : this.previous();
    }
  };

  #onVisibilityChange = () => {
    this.#setPaused('hidden', document.hidden);
  };

  /** @param {Event} event */
  #onBlockSelect = (event) => {
    const index = this.slides.indexOf(/** @type {HTMLElement} */ (event.target));
    if (index > -1) this.goTo(index);
    this.#setPaused('editor', true);
  };
}

if (!customElements.get('royal-slideshow')) {
  customElements.define('royal-slideshow', RoyalSlideshow);
}
