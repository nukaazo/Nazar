/**
 * NAZAR Storefront State: Minimum-Click Wishlist, Preview Bag, and Express Checkout helpers.
 * Persists across Catalogue, Saree Detail, Wishlist, Cart, and Express Checkout pages.
 */
const WISHLIST_KEY = 'nazar-wishlist-v1';
const BAG_KEY = 'nazar-preview-bag-v1';
const COUPON_KEY = 'nazar-coupon-v1';
const USER_KEY = 'nazar-user-v1';
const ORDERS_KEY = 'nazar-orders-v1';
const ADDRESSES_KEY = 'nazar-addresses-v1';

const readStore = (key, fallback = []) => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

const writeStore = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore storage quota errors */
  }
};

const formatINR = (num) => `₹${Number(num || 0).toLocaleString('en-IN')}`;

const escapeHtml = (value) =>
  String(value || '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

const showToast = (message, actionsHtml = '', options = {}) => {
  let toast = document.getElementById('NazarActionToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'NazarActionToast';
    toast.className = 'nazar-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    document.body.appendChild(toast);
  }
  const media = options.image
    ? `<img class="nazar-toast__img" src="${escapeHtml(options.image)}" alt="" width="56" height="70" loading="eager">`
    : '';
  const body = options.title
    ? `<div class="nazar-toast__msg">
        <span class="nazar-toast__eyebrow">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>
          ${escapeHtml(options.eyebrow || message)}
        </span>
        <span class="nazar-toast__title">${escapeHtml(options.title)}</span>
      </div>`
    : `<div class="nazar-toast__msg"><span class="nazar-toast__text">${message}</span></div>`;
  toast.classList.toggle('nazar-toast--rich', Boolean(options.title));
  toast.classList.toggle('nazar-toast--has-media', Boolean(media));
  toast.innerHTML = `${media}${body}${actionsHtml ? `<div class="nazar-toast__actions">${actionsHtml}</div>` : ''}`;
  toast.classList.add('is-visible');
  clearTimeout(window.__nazarToastTimer);
  window.__nazarToastTimer = setTimeout(() => {
    toast.classList.remove('is-visible');
  }, 4000);
};

const NazarStore = {
  getWishlist() {
    return readStore(WISHLIST_KEY, []);
  },

  isWishlisted(slug) {
    return this.getWishlist().some((item) => item.slug === slug);
  },

  toggleWishlist(item) {
    if (!item || !item.slug) return false;
    const list = this.getWishlist();
    const idx = list.findIndex((x) => x.slug === item.slug);
    let saved = false;
    if (idx === -1) {
      list.unshift(item);
      saved = true;
    } else {
      list.splice(idx, 1);
      saved = false;
    }
    writeStore(WISHLIST_KEY, list);
    this.syncUI();
    window.dispatchEvent(new CustomEvent('nazar:wishlist-updated', { detail: list }));
    showToast(
      saved ? `Saved <strong>${item.title}</strong> to Wishlist` : 'Removed from Wishlist',
      saved ? '<a href="/collections/all?view=wishlist" class="nazar-toast__link">View Wishlist</a>' : ''
    );
    return saved;
  },

  removeFromWishlist(slug) {
    const list = this.getWishlist().filter((x) => x.slug !== slug);
    writeStore(WISHLIST_KEY, list);
    this.syncUI();
    window.dispatchEvent(new CustomEvent('nazar:wishlist-updated', { detail: list }));
  },

  getBag() {
    return readStore(BAG_KEY, []);
  },

  addToBag(item, { openToast = true } = {}) {
    if (!item || !item.slug) return;
    const bag = this.getBag();
    const option = item.option || 'Unstitched Blouse Piece';
    const qty = Math.max(1, Number(item.qty || 1));
    const idx = bag.findIndex((x) => x.slug === item.slug && (x.option || '') === option);
    if (idx !== -1) {
      bag[idx].qty = Number(bag[idx].qty || 1) + qty;
    } else {
      bag.push({ ...item, option, qty });
    }
    writeStore(BAG_KEY, bag);
    this.syncUI();
    window.dispatchEvent(new CustomEvent('nazar:bag-updated', { detail: bag }));
    if (openToast) {
      showToast(
        'Added to Cart',
        '<a href="/cart" class="nazar-toast__link">View Cart</a><a href="/cart?view=checkout" class="nazar-toast__btn">Checkout</a>',
        { title: item.title, image: item.image, eyebrow: 'Added to Cart' }
      );
    }
  },

  updateBagQty(slug, option, delta) {
    const bag = this.getBag();
    const idx = bag.findIndex((x) => x.slug === slug && (x.option || '') === (option || ''));
    if (idx === -1) return;
    const next = Number(bag[idx].qty || 1) + delta;
    if (next <= 0) {
      bag.splice(idx, 1);
    } else {
      bag[idx].qty = next;
    }
    writeStore(BAG_KEY, bag);
    this.syncUI();
    window.dispatchEvent(new CustomEvent('nazar:bag-updated', { detail: bag }));
  },

  removeFromBag(slug, option) {
    const bag = this.getBag().filter((x) => !(x.slug === slug && (x.option || '') === (option || '')));
    writeStore(BAG_KEY, bag);
    this.syncUI();
    window.dispatchEvent(new CustomEvent('nazar:bag-updated', { detail: bag }));
  },

  clearBag() {
    writeStore(BAG_KEY, []);
    writeStore(COUPON_KEY, '');
    this.syncUI();
    window.dispatchEvent(new CustomEvent('nazar:bag-updated', { detail: [] }));
  },

  getCoupon() {
    return readStore(COUPON_KEY, '');
  },

  setCoupon(code) {
    writeStore(COUPON_KEY, (code || '').trim().toUpperCase());
    window.dispatchEvent(new CustomEvent('nazar:bag-updated', { detail: this.getBag() }));
  },

  getBagCount() {
    return this.getBag().reduce((sum, item) => sum + Number(item.qty || 1), 0);
  },

  getUser() {
    return readStore(USER_KEY, null);
  },

  setUser(user) {
    writeStore(USER_KEY, user || null);
    this.syncUI();
    window.dispatchEvent(new CustomEvent('nazar:user-updated', { detail: user || null }));
    if (user && user.phone) {
      showToast(`Signed in with <strong>+91 ${user.phone}</strong>`);
    }
  },

  logout() {
    writeStore(USER_KEY, null);
    this.syncUI();
    window.dispatchEvent(new CustomEvent('nazar:user-updated', { detail: null }));
    showToast('Signed out');
  },

  getOrders() {
    return readStore(ORDERS_KEY, []);
  },

  addOrder(order) {
    if (!order) return;
    const orders = this.getOrders();
    orders.unshift(order);
    writeStore(ORDERS_KEY, orders.slice(0, 20));
    window.dispatchEvent(new CustomEvent('nazar:orders-updated', { detail: orders }));
  },

  cancelOrder(orderId) {
    const orders = this.getOrders().map((ord) =>
      ord.id === orderId ? { ...ord, status: 'Cancelled' } : ord
    );
    writeStore(ORDERS_KEY, orders);
    window.dispatchEvent(new CustomEvent('nazar:orders-updated', { detail: orders }));
  },

  getAddresses() {
    return readStore(ADDRESSES_KEY, []);
  },

  getDefaultAddress() {
    const list = this.getAddresses();
    return list.find((a) => a.isDefault) || list[0] || null;
  },

  saveAddress(addr) {
    if (!addr || !addr.address || !addr.pincode) return null;
    let list = this.getAddresses();
    const id = addr.id || `addr-${Date.now()}`;
    const makeDefault = addr.isDefault || list.length === 0;
    if (makeDefault) {
      list = list.map((a) => ({ ...a, isDefault: false }));
    }
    const existingIdx = list.findIndex((a) => a.id === id);
    const record = { ...addr, id, isDefault: makeDefault };
    if (existingIdx !== -1) {
      list[existingIdx] = record;
    } else {
      list.unshift(record);
    }
    writeStore(ADDRESSES_KEY, list.slice(0, 8));
    window.dispatchEvent(new CustomEvent('nazar:addresses-updated', { detail: list }));
    return record;
  },

  setDefaultAddress(id) {
    const list = this.getAddresses().map((a) => ({ ...a, isDefault: a.id === id }));
    writeStore(ADDRESSES_KEY, list);
    window.dispatchEvent(new CustomEvent('nazar:addresses-updated', { detail: list }));
  },

  removeAddress(id) {
    let list = this.getAddresses().filter((a) => a.id !== id);
    if (list.length > 0 && !list.some((a) => a.isDefault)) {
      list[0].isDefault = true;
    }
    writeStore(ADDRESSES_KEY, list);
    window.dispatchEvent(new CustomEvent('nazar:addresses-updated', { detail: list }));
  },

  syncUI() {
    const wishlist = this.getWishlist();
    const wlCount = wishlist.length;
    document.querySelectorAll('[data-wishlist-count]').forEach((badge) => {
      badge.textContent = wlCount > 99 ? '99+' : String(wlCount);
      badge.hidden = wlCount === 0;
    });

    document.querySelectorAll('[data-wishlist-toggle]').forEach((btn) => {
      const slug = btn.getAttribute('data-wishlist-toggle');
      const active = wishlist.some((item) => item.slug === slug);
      btn.classList.toggle('is-saved', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      const lbl = btn.querySelector('[data-wishlist-label]');
      if (lbl) lbl.textContent = active ? 'Saved' : 'Save';
    });

    const previewCount = this.getBagCount();
    document.querySelectorAll('cart-icon[data-testid="cart-icon"], cart-icon').forEach((headerCart) => {
      const realCount = Number(headerCart.dataset.realCartCount || 0);
      const total = realCount + previewCount;
      headerCart.classList.toggle('header-actions__cart-icon--has-cart', total > 0);
      const bubble = headerCart.querySelector('.cart-bubble');
      const countSpan = headerCart.querySelector('.cart-bubble__text-count');
      if (bubble && countSpan) {
        if (total > 0) {
          bubble.classList.remove('visually-hidden');
          countSpan.classList.remove('hidden');
          countSpan.textContent = total > 99 ? '99+' : String(total);
        } else {
          bubble.classList.add('visually-hidden');
          countSpan.classList.add('hidden');
          countSpan.textContent = '';
        }
      }
    });

    const user = this.getUser();
    const signedIn = Boolean(user && user.phone);
    document.querySelectorAll('[data-open-account-modal]').forEach((btn) => {
      btn.classList.toggle('is-signed-in', signedIn);
      btn.setAttribute('aria-label', signedIn ? `Account (${user.name || '+91 ' + user.phone})` : 'Login with Phone Number');
      btn.setAttribute('title', signedIn ? `Signed in: +91 ${user.phone}` : 'Login with Phone Number');
      const drawerLbl = btn.querySelector('[data-drawer-account-label]');
      if (drawerLbl) {
        drawerLbl.textContent = signedIn ? `${user.name || 'Account'} (+91 ${user.phone})` : 'Login / My Account';
      }
    });
  },

  formatINR,
};

window.NazarStore = NazarStore;
window.dispatchEvent(new CustomEvent('nazar:ready', { detail: NazarStore }));

const itemFromDataset = (el) => ({
  slug: el.dataset.slug || el.getAttribute('data-wishlist-toggle') || el.getAttribute('data-quick-bag-add') || '',
  title: el.dataset.title || '',
  price: Number(el.dataset.priceNum || 0),
  compare: Number(el.dataset.compareNum || 0),
  off: el.dataset.off || '',
  image: el.dataset.image || '',
  url: el.dataset.url || (el.dataset.slug ? `/products/${el.dataset.slug}` : window.location.pathname),
  color: el.dataset.color || '',
  fabric: el.dataset.fabric || '',
  option: el.dataset.option || 'Unstitched Blouse Piece',
});

if (!window.__nazarGlobalStoreEvents) {
  window.__nazarGlobalStoreEvents = true;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => NazarStore.syncUI());
  } else {
    NazarStore.syncUI();
  }
  window.addEventListener('pageshow', () => NazarStore.syncUI());
  window.addEventListener('storage', () => NazarStore.syncUI());

  document.addEventListener('click', (event) => {
    const wishBtn = event.target.closest('[data-wishlist-toggle]');
    if (wishBtn) {
      event.preventDefault();
      event.stopPropagation();
      const source = wishBtn.closest('[data-saree-item]') || wishBtn;
      const item = itemFromDataset(source);
      if (!item.slug) return;
      NazarStore.toggleWishlist(item);
      return;
    }

    const bagBtn = event.target.closest('[data-quick-bag-add]');
    if (bagBtn) {
      event.preventDefault();
      event.stopPropagation();
      const source = bagBtn.closest('[data-saree-item]') || bagBtn;
      const item = itemFromDataset(source);
      if (!item.slug) return;
      NazarStore.addToBag(item);
      const labelEl = bagBtn.querySelector('span') || bagBtn;
      if (labelEl && labelEl.textContent.trim().length > 0 && labelEl.textContent.trim().length <= 16) {
        const origText = labelEl.dataset.origLabel || labelEl.textContent;
        labelEl.dataset.origLabel = origText;
        labelEl.textContent = 'Added ✓';
        setTimeout(() => {
          labelEl.textContent = origText;
        }, 1500);
      }
      return;
    }

    const buyBtn = event.target.closest('[data-quick-buy-now]');
    if (buyBtn) {
      event.preventDefault();
      event.stopPropagation();
      const source = buyBtn.closest('[data-saree-item]') || buyBtn;
      const item = itemFromDataset(source);
      if (item.slug) {
        NazarStore.addToBag(item, { openToast: false });
      }
      window.location.href = '/cart?view=checkout';
    }
  });
}
