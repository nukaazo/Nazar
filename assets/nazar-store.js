/**
 * NAZAR Storefront State: wishlist, account helpers, and the one shopping bag.
 *
 * The bag IS Shopify's cart. "+ Bag" / "Buy Now" buttons add through /cart/add.js, and every
 * bag counter on the page (header icon, phone tab bar, collection title bar) shows the real
 * cart count. Counters opt in with the attribute [data-cart-count].
 * BAG_KEY is the old browser-only "preview bag": any items left there are moved into the
 * real cart once, then it is cleared.
 */
const WISHLIST_KEY = 'nazar-wishlist-v1';
const BAG_KEY = 'nazar-preview-bag-v1';
const COUPON_KEY = 'nazar-coupon-v1';
const USER_KEY = 'nazar-user-v1';
const ORDERS_KEY = 'nazar-orders-v1';
const ADDRESSES_KEY = 'nazar-addresses-v1';

const readCookieOrStorage = (name) => {
  if (!name) return '';
  try {
    const lsVal = localStorage.getItem(name);
    if (lsVal) return lsVal;
  } catch {}
  try {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]*)`));
    if (m) return decodeURIComponent(m[1]);
  } catch {}
  return '';
};

const decodeKwikPhone = (raw) => {
  if (!raw) return '';
  let decoded = String(raw).trim();
  if (!decoded) return '';
  // KwikPass stores `notifyph` as base64("<country>|<phone>").
  if (!/^[+\d\s|-]+$/.test(decoded)) {
    try {
      decoded = atob(decoded);
    } catch {}
  }
  const parts = decoded.split('|');
  const candidate = parts.length > 1 ? parts[parts.length - 1] : parts[0];
  const digits = String(candidate || '').replace(/\D/g, '').slice(-10);
  return /^[6-9][0-9]{9}$/.test(digits) ? digits : '';
};

const getKwikPassSession = () => {
  try {
    const isLogout = sessionStorage.getItem('isLogout') === 'true';
    if (isLogout) return null;

    let phone = '';
    for (const key of ['notifyph', 'notify_phone_number', 'idb_ph_no', 'KC_PHONE', 'kp_phone_number']) {
      phone = decodeKwikPhone(readCookieOrStorage(key));
      if (phone) break;
    }
    if (!phone && typeof window.getValueFromCookiesOrLocalStorage === 'function') {
      try {
        const res = window.getValueFromCookiesOrLocalStorage('notify_phone_number');
        const val = typeof res === 'object' && res ? res.value : res;
        phone = decodeKwikPhone(val);
      } catch {}
    }

    const tokenKeys = new Set([
      'KWIKSESSIONTOKEN',
      'KWIKUSERTOKEN',
      'ELRTOKEN',
      'KWIKPASSTOKEN',
      'SANDBOXKWIKSESSIONTOKEN',
      'SANDBOXKWIKUSERTOKEN',
      'acs_tkn',
      'sc_tkn',
      'cap_tkn',
      'kpToken',
      'core_token',
      'kp_token',
      'gokwik_core_token',
      'kwikpass_token',
    ]);
    try {
      const env = window.merchantInfo?.environment || 'production';
      if (typeof window.XGokwikCoreToken === 'function') tokenKeys.add(window.XGokwikCoreToken(env));
      if (typeof window.XGokwikToken === 'function') tokenKeys.add(window.XGokwikToken(env));
      if (typeof window.XGokwikUniToken === 'function') tokenKeys.add(window.XGokwikUniToken());
      if (typeof window.getKwikpassCheckoutToken === 'function') tokenKeys.add(window.getKwikpassCheckoutToken(env));
    } catch {}

    let token = '';
    for (const k of tokenKeys) {
      if (!k) continue;
      const v =
        (typeof window.getValueFromCookiesOrLocalStorage === 'function'
          ? window.getValueFromCookiesOrLocalStorage(k)
          : '') || readCookieOrStorage(k);
      if (v) {
        token = v;
        break;
      }
    }

    const emailRaw = readCookieOrStorage('kp_email');
    const email = emailRaw && emailRaw.includes('@') ? emailRaw.trim() : '';
    const customerId = readCookieOrStorage('kp_customer_id');

    if (token || phone || customerId) {
      return {
        token: Boolean(token),
        phone,
        email,
        customerId: customerId || '',
      };
    }
  } catch {}
  return null;
};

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

  /* ---------- Bag = Shopify cart ---------- */

  /** Legacy browser-only bag; empty once migrated. Kept so older callers don't break. */
  getBag() {
    return readStore(BAG_KEY, []);
  },

  /** Variant id for an item: from the card, else the product's first available variant. */
  async resolveVariantId(item) {
    if (item.variantId) return Number(item.variantId);
    if (!item.slug) return null;
    try {
      const res = await fetch(`/products/${encodeURIComponent(item.slug)}.js`, { headers: { Accept: 'application/json' } });
      if (!res.ok) return null;
      const product = await res.json();
      const variant = product.variants.find((v) => v.available) || product.variants[0];
      return variant ? variant.id : null;
    } catch {
      return null;
    }
  },

  /** Update every bag counter on the page to the real cart count. */
  setCartCount(count) {
    const n = Math.max(0, Number(count) || 0);
    this.cartCount = n;
    document.querySelectorAll('[data-cart-count]').forEach((el) => {
      el.textContent = n > 99 ? '99+' : String(n);
      el.hidden = n === 0;
    });
    document.querySelectorAll('cart-icon').forEach((icon) => {
      if (typeof icon.renderCartBubble === 'function') icon.renderCartBubble(n, false);
    });
    window.dispatchEvent(new CustomEvent('nazar:cart-count', { detail: n }));
  },

  async refreshCart() {
    try {
      const res = await fetch('/cart.js', { headers: { Accept: 'application/json' } });
      const cart = await res.json();
      this.setCartCount(cart.item_count);
      return cart;
    } catch {
      return null;
    }
  },

  /** Tell the theme's cart icon, cart drawer and cart page that lines changed. */
  announceCartChange(variantId, quantity, cart) {
    import('@shopify/events')
      .then(({ CartLinesUpdateEvent }) => {
        document.dispatchEvent(
          new CartLinesUpdateEvent({
            action: 'add',
            context: 'product',
            lines: [{ merchandiseId: String(variantId), quantity }],
            promise: Promise.resolve({
              cart: CartLinesUpdateEvent.createCartFromAjaxResponse(cart),
              detail: { source: 'nazar-quick-add', itemCount: cart.item_count, items: cart.items },
            }),
          })
        );
      })
      .catch(() => {});
  },

  /**
   * Add an item to the Shopify cart. Resolves true on success.
   * @param {object} item - { variantId?, slug, title, image, qty? }
   */
  async addToBag(item, { openToast = true, silent = false } = {}) {
    if (!item || (!item.slug && !item.variantId)) return false;
    const variantId = await this.resolveVariantId(item);
    if (!variantId) {
      if (!silent) showToast('Sorry, this saree could not be added. Please open it and try again.');
      return false;
    }
    const quantity = Math.max(1, Number(item.qty || 1));
    try {
      const res = await fetch('/cart/add.js', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ items: [{ id: variantId, quantity }] }),
      });
      const data = await res.json();
      if (!res.ok || data.status) {
        if (!silent) showToast(escapeHtml(data.description || data.message || 'Could not add to bag.'));
        return false;
      }
    } catch {
      if (!silent) showToast('Network problem. Please try again.');
      return false;
    }
    const cart = await this.refreshCart();
    if (cart) this.announceCartChange(variantId, quantity, cart);
    window.dispatchEvent(new CustomEvent('nazar:bag-updated', { detail: cart }));
    if (openToast) {
      showToast(
        'Added to Bag',
        '<a href="/cart" class="nazar-toast__link">View Bag</a><a href="/checkout" class="nazar-toast__btn">Checkout</a>',
        { title: item.title, image: item.image, eyebrow: 'Added to Bag' }
      );
    }
    return true;
  },

  /** Add, then go straight to Shopify checkout. */
  async buyNow(item) {
    const ok = await this.addToBag(item, { openToast: false });
    if (ok) window.location.href = '/checkout';
  },

  /** One-time move of the old browser-only bag into the real cart. */
  async migrateLegacyBag() {
    if (this.migrating || !this.getBag().length) return;
    this.migrating = true;
    try {
      for (const item of this.getBag()) {
        // Sold out or deleted products can't move: drop them either way, so this never loops.
        await this.addToBag({ ...item, qty: item.qty || 1 }, { openToast: false, silent: true });
        writeStore(BAG_KEY, this.getBag().filter((x) => x !== item && !(x.slug === item.slug && (x.option || '') === (item.option || ''))));
      }
    } finally {
      this.migrating = false;
    }
  },

  clearBag() {
    writeStore(BAG_KEY, []);
    writeStore(COUPON_KEY, '');
    window.dispatchEvent(new CustomEvent('nazar:bag-updated', { detail: [] }));
  },

  getCoupon() {
    return readStore(COUPON_KEY, '');
  },

  setCoupon(code) {
    writeStore(COUPON_KEY, (code || '').trim().toUpperCase());
    window.dispatchEvent(new CustomEvent('nazar:bag-updated', { detail: this.getBag() }));
  },

  /** Items in the bag (the Shopify cart), as last read. */
  getBagCount() {
    return Number(this.cartCount || 0);
  },

  getUser() {
    return readStore(USER_KEY, null);
  },

  setUser(user, { silent = false } = {}) {
    writeStore(USER_KEY, user || null);
    this.syncUI();
    window.dispatchEvent(new CustomEvent('nazar:user-updated', { detail: user || null }));
    if (!silent && user && user.phone) {
      showToast(`Signed in with <strong>+91 ${user.phone}</strong>`);
    }
  },

  syncShopifySession() {
    const sc = window.__NAZAR_SHOPIFY_CUSTOMER__ || null;
    const kp = getKwikPassSession();
    const current = this.getUser();

    if (sc && sc.id) {
      const phone = String(sc.phone || kp?.phone || current?.phone || '').replace(/\D/g, '').slice(-10);
      const nextName = sc.name || (current?.source !== 'shopify' ? current?.name : '') || 'NAZAR Member';
      if (
        current?.source !== 'shopify' ||
        current.customerId !== sc.id ||
        (phone && current.phone !== phone) ||
        (sc.email && current.email !== sc.email)
      ) {
        writeStore(USER_KEY, {
          source: 'shopify',
          customerId: sc.id,
          phone,
          fullPhone: phone ? `+91 ${phone}` : '',
          name: nextName,
          email: sc.email || '',
          loggedInAt: current?.loggedInAt || new Date().toISOString(),
        });
      }

      // Sync real Shopify addresses without overwriting local edits
      if (Array.isArray(sc.addresses) && sc.addresses.length > 0) {
        const existing = this.getAddresses();
        let changed = false;
        sc.addresses.forEach((sa) => {
          if (!sa.address || !sa.pincode) return;
          const dup = existing.some((ea) => ea.id === sa.id || (ea.pincode === sa.pincode && ea.address === sa.address));
          if (!dup) {
            existing.push({ ...sa, isDefault: existing.length === 0 ? Boolean(sa.isDefault) : false });
            changed = true;
          }
        });
        if (changed) writeStore(ADDRESSES_KEY, existing.slice(0, 8));
      }
      return;
    }

    if (kp && (kp.phone || kp.token || kp.customerId)) {
      const nextPhone = kp.phone || (current?.source === 'kwikpass' ? current?.phone : '') || '';
      const nextEmail = kp.email || (current?.source === 'kwikpass' ? current?.email : '') || '';
      const nextCid = kp.customerId || (current?.source === 'kwikpass' ? current?.customerId : '') || '';
      if (
        current?.source !== 'kwikpass' ||
        (nextPhone && current.phone !== nextPhone) ||
        (nextEmail && current.email !== nextEmail) ||
        (nextCid && current.customerId !== nextCid)
      ) {
        const nextUser = {
          source: 'kwikpass',
          customerId: nextCid,
          phone: nextPhone,
          fullPhone: nextPhone ? `+91 ${nextPhone}` : '',
          name: (current?.source === 'kwikpass' ? current?.name : '') || 'NAZAR Member',
          email: nextEmail,
          loggedInAt: current?.loggedInAt || new Date().toISOString(),
        };
        writeStore(USER_KEY, nextUser);
        window.dispatchEvent(new CustomEvent('nazar:user-updated', { detail: nextUser }));
      }
      return;
    }

    if (current && (current.source === 'shopify' || current.source === 'kwikpass')) {
      writeStore(USER_KEY, null);
      window.dispatchEvent(new CustomEvent('nazar:user-updated', { detail: null }));
    }
  },

  getShopifyOrders() {
    const sc = window.__NAZAR_SHOPIFY_CUSTOMER__;
    return Array.isArray(sc?.orders) ? sc.orders : [];
  },

  triggerKwikPassLogin(returnToTarget = '/pages/account') {
    try {
      if (typeof returnToTarget === 'string' && returnToTarget.startsWith('/') && !returnToTarget.startsWith('//')) {
        sessionStorage.setItem('nazar-post-login-target', returnToTarget);
      }
      // Clear previous logout marker before launching OTP modal so KwikPass does not bounce to /account/logout.
      sessionStorage.removeItem('isLogout');
    } catch {}

    const tryOpenModal = () => {
      const kpIframe = document.getElementById('iframe-kp');
      if (kpIframe || typeof window.handleKpAndShopifyLogin === 'function') {
        try {
          window.dispatchEvent(
            new CustomEvent('open_login_modal', {
              detail: { customLogin: false, params: { from: 'nazar_account' } },
            })
          );
          return true;
        } catch {}
      }
      const kpBtn =
        document.getElementById('kp-login-button-header-logo') ||
        document.getElementById('kp-login-button-header-logo-mobile');
      if (kpBtn) {
        kpBtn.click();
        return true;
      }
      return false;
    };

    if (tryOpenModal()) return true;

    // Wait briefly if KwikPass SDK scripts are still finishing initialization.
    let attempts = 0;
    const poll = setInterval(() => {
      attempts += 1;
      if (tryOpenModal() || attempts >= 15) {
        clearInterval(poll);
      }
    }, 150);
    return true;
  },

  logout({ redirect = false, redirectTo = '/pages/account' } = {}) {
    writeStore(USER_KEY, null);
    this.syncUI();
    window.dispatchEvent(new CustomEvent('nazar:user-updated', { detail: null }));
    if (redirect && typeof window.handleLogout === 'function') {
      try {
        const hasShopifyLiquidSession = Boolean(window.__NAZAR_SHOPIFY_CUSTOMER__?.id);
        window.handleLogout(hasShopifyLiquidSession ? '/account/logout' : redirectTo, {}, !hasShopifyLiquidSession);
        return;
      } catch {}
    }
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

    const user = this.getUser();
    const signedIn = Boolean(user && (user.phone || user.customerId || user.source === 'shopify' || user.source === 'kwikpass'));
    document.querySelectorAll('[data-open-account-modal], .header-actions__account-trigger, .nazar-drawer-account-btn').forEach((btn) => {
      btn.classList.toggle('is-signed-in', signedIn);
      if (btn.tagName === 'A') {
        if (!btn.dataset.guestHref) btn.dataset.guestHref = btn.getAttribute('href') || '/pages/account';
        if (signedIn) {
          btn.setAttribute('href', '/pages/account');
          btn.removeAttribute('data-nazar-login-link');
        } else {
          btn.setAttribute('href', btn.dataset.guestHref);
          btn.setAttribute('data-nazar-login-link', '');
        }
      }
      btn.setAttribute('aria-label', signedIn ? `Account (${user.name || (user.phone ? '+91 ' + user.phone : 'Member')})` : 'Login with KwikPass');
      btn.setAttribute('title', signedIn ? `Signed in${user.phone ? ': +91 ' + user.phone : ''}` : 'Login with KwikPass');
      const drawerLbl = btn.querySelector('[data-drawer-account-label]');
      if (drawerLbl) {
        drawerLbl.textContent = signedIn ? (user.phone ? `${user.name || 'Account'} (+91 ${user.phone})` : (user.name || 'My Account')) : 'Login / My Account';
      }
    });
  },

  formatINR,
};

window.NazarStore = NazarStore;
NazarStore.syncShopifySession();
window.dispatchEvent(new CustomEvent('nazar:ready', { detail: NazarStore }));

const itemFromDataset = (el) => ({
  slug: el.dataset.slug || el.getAttribute('data-wishlist-toggle') || el.getAttribute('data-quick-bag-add') || '',
  title: el.dataset.title || '',
  price: Number(el.dataset.priceNum || 0),
  compare: Number(el.dataset.compareNum || 0),
  off: el.dataset.off || '',
  image: el.dataset.image || '',
  variantId: el.dataset.variantId || '',
  url: el.dataset.url || (el.dataset.slug ? `/products/${el.dataset.slug}` : window.location.pathname),
  color: el.dataset.color || '',
  fabric: el.dataset.fabric || '',
  option: el.dataset.option || 'Unstitched Blouse Piece',
});

if (!window.__nazarGlobalStoreEvents) {
  window.__nazarGlobalStoreEvents = true;

  const syncAll = () => {
    NazarStore.syncShopifySession();
    NazarStore.syncUI();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', syncAll);
  } else {
    syncAll();
  }
  window.addEventListener('pageshow', syncAll);
  window.addEventListener('storage', syncAll);
  window.addEventListener('update-dom', syncAll);
  window.addEventListener('account_access_token', syncAll);
  window.addEventListener('user-loggedin', () => {
    try { sessionStorage.removeItem('isLogout'); } catch {}
    syncAll();
    // KwikPass populates customerId/email/acs_tkn asynchronously after user-loggedin.
    setTimeout(syncAll, 350);
    setTimeout(syncAll, 1100);
  });
  window.addEventListener('kp_user_logged_out', () => {
    NazarStore.logout();
  });

  // Hydrate from KwikPass IndexedDB backup without preempting KwikPass DB creation.
  try {
    if (
      !getKwikPassSession() &&
      window.indexedDB?.databases &&
      sessionStorage.getItem('isLogout') !== 'true'
    ) {
      window.indexedDB
        .databases()
        .then((dbs) => {
          if (!Array.isArray(dbs) || !dbs.some((d) => d?.name === 'KP_DB')) return;
          const req = window.indexedDB.open('KP_DB');
          req.onsuccess = () => {
            try {
              const db = req.result;
              if (!db.objectStoreNames.contains('kp_storage')) {
                db.close();
                return;
              }
              const tx = db.transaction('kp_storage', 'readonly');
              const getReq = tx.objectStore('kp_storage').get('KWIKSESSIONTOKEN');
              getReq.onsuccess = () => {
                if (getReq.result) {
                  try { localStorage.setItem('KWIKSESSIONTOKEN', getReq.result); } catch {}
                  syncAll();
                }
                db.close();
              };
              getReq.onerror = () => db.close();
            } catch {}
          };
        })
        .catch(() => {});
    }
  } catch {}

  // Bag = Shopify cart: move any old browser-only items in, then show the real count.
  const bootCart = () => NazarStore.migrateLegacyBag().finally(() => NazarStore.refreshCart());
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootCart);
  else bootCart();
  // Back/forward cache restores an old page: re-read the cart.
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) NazarStore.refreshCart();
  });

  // Product page "Add to Cart", cart page qty changes, drawer edits: follow the theme's cart events.
  import('@shopify/events')
    .then(({ StandardEvents }) => {
      document.addEventListener(StandardEvents.cartLinesUpdate, (event) => {
        event.promise
          ?.then(({ cart, detail }) => {
            if (detail?.source === 'nazar-quick-add') return; // already counted by addToBag
            const n = cart?.totalQuantity ?? detail?.itemCount;
            if (typeof n === 'number') NazarStore.setCartCount(n);
            else NazarStore.refreshCart();
          })
          .catch(() => NazarStore.refreshCart());
      });
    })
    .catch(() => {});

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
      if (bagBtn.getAttribute('aria-busy') === 'true') return;
      bagBtn.setAttribute('aria-busy', 'true');
      NazarStore.addToBag(item).then((ok) => {
        bagBtn.removeAttribute('aria-busy');
        if (!ok) return;
        const labelEl = bagBtn.querySelector('span') || bagBtn;
        if (labelEl && labelEl.textContent.trim().length > 0 && labelEl.textContent.trim().length <= 16) {
          const origText = labelEl.dataset.origLabel || labelEl.textContent;
          labelEl.dataset.origLabel = origText;
          labelEl.textContent = 'Added ✓';
          setTimeout(() => {
            labelEl.textContent = origText;
          }, 1500);
        }
      });
      return;
    }

    const buyBtn = event.target.closest('[data-quick-buy-now]');
    if (buyBtn) {
      event.preventDefault();
      event.stopPropagation();
      const source = buyBtn.closest('[data-saree-item]') || buyBtn;
      const item = itemFromDataset(source);
      if (item.slug) NazarStore.buyNow(item);
    }
  });
}
