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

const kpIdbCache = Object.create(null);
const kpEventCache = Object.create(null);
let kpIdbHydrationPromise = null;
let kpIdbHydrated = false;
let kpProfileSyncPromise = null;
let kpOrdersSyncPromise = null;
let kpLastSyncedToken = '';
let kpLastOrdersToken = '';
let kpCachedOrders = [];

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

const readKwikValue = (name) => {
  if (!name) return '';
  if (kpEventCache[name]) return kpEventCache[name];
  if (typeof window.getValueFromCookiesOrLocalStorage === 'function') {
    try {
      const res = window.getValueFromCookiesOrLocalStorage(name);
      const val = typeof res === 'object' && res !== null && 'value' in res ? res.value : res;
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        return String(val).trim();
      }
    } catch {}
  }
  const direct = readCookieOrStorage(name);
  if (direct) return direct;
  if (kpIdbCache[name]) return kpIdbCache[name];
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

const readKwikProfileBlob = () => {
  const candidates = [window.kpUserInfo, window.kpUserDetails, window.gokwikUser];
  for (const key of ['kp_user_details', 'gokwik_user', 'kpUserInfo', 'user_details']) {
    const raw = readKwikValue(key);
    if (!raw) continue;
    try {
      candidates.push(JSON.parse(raw));
    } catch {}
  }
  const out = { phone: '', email: '', name: '', customerId: '' };
  for (const obj of candidates) {
    if (!obj || typeof obj !== 'object') continue;
    if (!out.phone) {
      out.phone = decodeKwikPhone(obj.phone || obj.phoneNumber || obj.phone_number || obj.mobile || '');
    }
    const emailVal = String(obj.email || obj.emailId || obj.email_id || '').trim();
    if (!out.email && emailVal.includes('@')) out.email = emailVal;
    const fullName = String(
      obj.name ||
        obj.fullName ||
        obj.full_name ||
        [obj.firstName || obj.first_name, obj.lastName || obj.last_name].filter(Boolean).join(' ') ||
        ''
    ).trim();
    if (!out.name && fullName && fullName !== 'undefined' && fullName !== 'null') out.name = fullName;
    const cid = String(
      obj.customerId || obj.customer_id || obj.shopifyCustomerId || obj.shopify_customer_id || ''
    ).trim();
    if (!out.customerId && cid && cid !== 'undefined' && cid !== 'null') out.customerId = cid;
  }
  return out;
};

const cacheKwikEventDetail = (detail) => {
  if (!detail || typeof detail !== 'object') return;
  const source = detail.user && typeof detail.user === 'object' ? detail.user : detail.data && typeof detail.data === 'object' ? detail.data : detail;
  if (!source || typeof source !== 'object') return;
  const phone = decodeKwikPhone(source.phone || source.phoneNumber || source.phone_number || source.mobile || '');
  if (phone) kpEventCache.notify_phone_number = phone;
  const email = String(source.email || source.emailId || source.email_id || '').trim();
  if (email.includes('@')) kpEventCache.kp_email = email;
  const name = String(
    source.name ||
      source.fullName ||
      source.full_name ||
      [source.firstName || source.first_name, source.lastName || source.last_name].filter(Boolean).join(' ') ||
      ''
  ).trim();
  if (name && name !== 'undefined' && name !== 'null') kpEventCache.kp_name = name;
  const cid = String(
    source.customerId || source.customer_id || source.shopifyCustomerId || source.shopify_customer_id || ''
  ).trim();
  if (cid && cid !== 'undefined' && cid !== 'null') kpEventCache.kp_customer_id = cid;
};

const getKwikPassSession = () => {
  try {
    const isLogout = sessionStorage.getItem('isLogout') === 'true';
    if (isLogout) return null;

    const blob = readKwikProfileBlob();

    let phone = '';
    for (const key of ['notifyph', 'notify_phone_number', 'idb_ph_no', 'KC_PHONE', 'kp_phone_number', 'gokwik_phone', 'kwik_phone']) {
      phone = decodeKwikPhone(readKwikValue(key));
      if (phone) break;
    }
    if (!phone) phone = blob.phone;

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
      const v = readKwikValue(k);
      if (v) {
        token = v;
        break;
      }
    }

    let email = '';
    for (const key of ['kp_email', 'kp_user_email', 'gokwik_email']) {
      const raw = readKwikValue(key);
      if (raw && raw.includes('@')) {
        email = raw.trim();
        break;
      }
    }
    if (!email) email = blob.email;

    let customerId = '';
    for (const key of ['kp_customer_id', 'shopify_customer_id']) {
      const raw = readKwikValue(key);
      if (raw && raw !== 'undefined' && raw !== 'null') {
        customerId = raw.trim();
        break;
      }
    }
    if (!customerId) customerId = blob.customerId;

    let name = '';
    for (const key of ['kp_name', 'kp_user_name', 'kp_full_name']) {
      const raw = readKwikValue(key);
      if (raw && raw !== 'undefined' && raw !== 'null') {
        name = raw.trim();
        break;
      }
    }
    if (!name) name = blob.name;

    if (token || phone || customerId || email) {
      return {
        token: Boolean(token),
        phone,
        email,
        name,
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

const isPlaceholderText = (value) => {
  const str = String(value || '').trim();
  if (!str) return true;
  return /^(nazar member|nazar guest|undefined|null|n\/a|na)$/i.test(str);
};

const cleanFieldValue = (value) => {
  const str = String(value || '').trim();
  return isPlaceholderText(str) ? '' : str;
};

const normalizePincode = (value) => {
  const digits = String(value || '').replace(/\D/g, '').trim();
  return /^[1-9][0-9]{5}$/.test(digits) ? digits : '';
};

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

const INDIA_STATE_MAP = {
  dl: 'Delhi', delhi: 'Delhi', 'new delhi': 'Delhi',
  hr: 'Haryana', haryana: 'Haryana', gurugram: 'Haryana', gurgaon: 'Haryana', faridabad: 'Haryana',
  up: 'Uttar Pradesh', 'uttar pradesh': 'Uttar Pradesh', noida: 'Uttar Pradesh', ghaziabad: 'Uttar Pradesh', lucknow: 'Uttar Pradesh',
  mh: 'Maharashtra', maharashtra: 'Maharashtra', mumbai: 'Maharashtra', pune: 'Maharashtra', nagpur: 'Maharashtra', thane: 'Maharashtra',
  ka: 'Karnataka', karnataka: 'Karnataka', bengaluru: 'Karnataka', bangalore: 'Karnataka', mysuru: 'Karnataka',
  tn: 'Tamil Nadu', 'tamil nadu': 'Tamil Nadu', chennai: 'Tamil Nadu', coimbatore: 'Tamil Nadu',
  ts: 'Telangana', tg: 'Telangana', telangana: 'Telangana', hyderabad: 'Telangana',
  ap: 'Andhra Pradesh', 'andhra pradesh': 'Andhra Pradesh', vishakhapatnam: 'Andhra Pradesh', vijayawada: 'Andhra Pradesh',
  gj: 'Gujarat', gujarat: 'Gujarat', ahmedabad: 'Gujarat', surat: 'Gujarat', vadodara: 'Gujarat',
  rj: 'Rajasthan', rajasthan: 'Rajasthan', jaipur: 'Rajasthan', udaipur: 'Rajasthan', jodhpur: 'Rajasthan',
  wb: 'West Bengal', 'west bengal': 'West Bengal', kolkata: 'West Bengal',
  pb: 'Punjab', punjab: 'Punjab', ludhiana: 'Punjab', amritsar: 'Punjab', mohali: 'Punjab',
  ch: 'Chandigarh', chandigarh: 'Chandigarh',
  kl: 'Kerala', kerala: 'Kerala', kochi: 'Kerala', trivandrum: 'Kerala',
  mp: 'Madhya Pradesh', 'madhya pradesh': 'Madhya Pradesh', bhopal: 'Madhya Pradesh', indore: 'Madhya Pradesh',
  br: 'Bihar', bihar: 'Bihar', patna: 'Bihar',
  or: 'Odisha', od: 'Odisha', odisha: 'Odisha', bhubaneswar: 'Odisha',
  as: 'Assam', assam: 'Assam', guwahati: 'Assam',
  jh: 'Jharkhand', jharkhand: 'Jharkhand', ranchi: 'Jharkhand',
  uk: 'Uttarakhand', ut: 'Uttarakhand', uttarakhand: 'Uttarakhand', dehradun: 'Uttarakhand',
  hp: 'Himachal Pradesh', 'himachal pradesh': 'Himachal Pradesh', shimla: 'Himachal Pradesh',
  jk: 'Jammu and Kashmir', 'jammu and kashmir': 'Jammu and Kashmir', srinagar: 'Jammu and Kashmir',
  ga: 'Goa', goa: 'Goa', panaji: 'Goa',
  cg: 'Chhattisgarh', chhattisgarh: 'Chhattisgarh', raipur: 'Chhattisgarh',
};

const inferIndiaProvince = (cityRaw, zip) => {
  const parts = String(cityRaw || '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const stateToken = (parts[1] || parts[0] || '').toLowerCase();
  const cityToken = (parts[0] || '').toLowerCase();
  if (INDIA_STATE_MAP[stateToken]) return INDIA_STATE_MAP[stateToken];
  if (INDIA_STATE_MAP[cityToken]) return INDIA_STATE_MAP[cityToken];
  const n = Number(String(zip || '').slice(0, 2));
  if (!n) return '';
  if (n === 11) return 'Delhi';
  if (n === 12 || n === 13) return 'Haryana';
  if (n === 14 || n === 15) return 'Punjab';
  if (n === 16) return 'Chandigarh';
  if (n === 17) return 'Himachal Pradesh';
  if (n === 18 || n === 19) return 'Jammu and Kashmir';
  if (n >= 20 && n <= 28) return 'Uttar Pradesh';
  if (n >= 30 && n <= 34) return 'Rajasthan';
  if (n >= 36 && n <= 39) return 'Gujarat';
  if (n >= 40 && n <= 44) return 'Maharashtra';
  if (n >= 45 && n <= 48) return 'Madhya Pradesh';
  if (n === 49) return 'Chhattisgarh';
  if (n === 50) return 'Telangana';
  if (n >= 51 && n <= 53) return 'Andhra Pradesh';
  if (n >= 56 && n <= 59) return 'Karnataka';
  if (n >= 60 && n <= 64) return 'Tamil Nadu';
  if (n >= 67 && n <= 69) return 'Kerala';
  if (n >= 70 && n <= 74) return 'West Bengal';
  if (n >= 75 && n <= 77) return 'Odisha';
  if (n === 78) return 'Assam';
  if (n >= 80 && n <= 85) return 'Bihar';
  return '';
};

const PINCODE_CITY_PREFIXES = [
  ['2013', 'Noida'],
  ['110', 'New Delhi'],
  ['122', 'Gurugram'],
  ['160', 'Chandigarh'],
  ['226', 'Lucknow'],
  ['302', 'Jaipur'],
  ['380', 'Ahmedabad'],
  ['400', 'Mumbai'],
  ['411', 'Pune'],
  ['500', 'Hyderabad'],
  ['560', 'Bengaluru'],
  ['600', 'Chennai'],
  ['700', 'Kolkata'],
  ['11', 'New Delhi'],
];

const inferIndiaCity = (cityRaw, zip) => {
  const firstSegment = String(cityRaw || '')
    .split(',')
    .map((part) => cleanFieldValue(part))
    .find(Boolean);
  if (firstSegment) return firstSegment;
  const cleanZip = normalizePincode(zip);
  if (!cleanZip) return '';
  const match = PINCODE_CITY_PREFIXES.find(([prefix]) => cleanZip.startsWith(prefix));
  return match ? match[1] : '';
};

const pincodeGeoCache = new Map();

const sanitizeAddressRecord = (addr) => {
  if (!addr || typeof addr !== 'object') return null;
  const pincode = normalizePincode(addr.pincode || addr.zip);
  const address = cleanFieldValue(addr.address || [addr.address1, addr.address2].filter(Boolean).join(', '));
  if (!address || !pincode) return null;

  const cleanCityParts = String(addr.city || '')
    .split(',')
    .map((part) => cleanFieldValue(part))
    .filter(Boolean);
  const cityOnly = cleanCityParts[0] || inferIndiaCity('', pincode);
  const stateVal = inferIndiaProvince(cleanCityParts.join(', '), pincode);
  const city = [cityOnly, stateVal && cityOnly.toLowerCase() !== stateVal.toLowerCase() ? stateVal : '']
    .filter(Boolean)
    .join(', ');

  return {
    ...addr,
    id: String(addr.id || `addr-${Date.now()}`),
    label: cleanFieldValue(addr.label) || 'Home',
    name: cleanFieldValue(addr.name),
    phone: decodeKwikPhone(addr.phone || '') ? String(addr.phone).trim() : cleanFieldValue(addr.phone),
    pincode,
    city,
    address,
    isDefault: Boolean(addr.isDefault),
  };
};

const normalizeRemoteAddress = (raw, { fallbackName = '', fallbackPhone = '', isDefault = false } = {}) => {
  if (!raw || typeof raw !== 'object') return null;
  const street = [raw.address1, raw.address2]
    .map((part) => cleanFieldValue(part))
    .filter(Boolean)
    .join(', ');
  const pincode = normalizePincode(raw.zip || raw.pincode || raw.postalCode);
  if (!street || !pincode) return null;

  const fullName = cleanFieldValue(
    raw.name || [raw.firstName, raw.first_name, raw.lastName, raw.last_name].filter(Boolean).join(' ')
  ) || cleanFieldValue(fallbackName);
  const phoneDigits = decodeKwikPhone(raw.phone || raw.phoneNumber || fallbackPhone || '');
  const cityParts = [raw.city, raw.province || raw.state]
    .map((part) => cleanFieldValue(part))
    .filter(Boolean);

  return sanitizeAddressRecord({
    id: `kp-${raw.id || raw.addressId || `${pincode}-${street.slice(0, 16)}`}`,
    label: cleanFieldValue(raw.label) || (isDefault ? 'Saved Default' : 'Saved Address'),
    name: fullName,
    phone: phoneDigits ? `+91 ${phoneDigits}` : '',
    pincode,
    city: cityParts.join(', '),
    address: street,
    isDefault: Boolean(isDefault || raw.isDefault || raw.default),
  });
};

const CUSTOM_CHECKOUT_URL = '/checkout';

const getShopifyCheckoutBaseUrl = () => {
  const root = window.Shopify?.routes?.root || '/';
  return `${root.replace(/\/+$/, '')}/checkout`;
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
      const checkoutHref = getShopifyCheckoutBaseUrl();
      showToast(
        'Added to Bag',
        `<a href="/cart" class="nazar-toast__link">View Bag</a><a href="${checkoutHref}" class="nazar-toast__btn" data-nazar-checkout-link>Checkout</a>`,
        { title: item.title, image: item.image, eyebrow: 'Added to Bag' }
      );
    }
    return true;
  },

  getCheckoutPrefillQuery() {
    const sc = window.__NAZAR_SHOPIFY_CUSTOMER__ || null;
    const kp = getKwikPassSession();
    const user = this.getUser();
    const addr = this.getDefaultAddress();

    const emailCandidate = [addr?.email, user?.email, kp?.email, sc?.email]
      .map((v) => String(v || '').trim())
      .find((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v));

    const phoneDigits = [addr?.phone, user?.phone, kp?.phone, sc?.phone]
      .map((v) => decodeKwikPhone(v))
      .find(Boolean);

    const fullName =
      [addr?.name, user?.name, kp?.name, sc?.name].map(cleanFieldValue).find(Boolean) || '';

    let firstName = '';
    let lastName = '';
    if (fullName) {
      const parts = fullName.split(/\s+/).filter(Boolean);
      if (parts.length === 1) {
        lastName = parts[0];
      } else if (parts.length > 1) {
        firstName = parts[0];
        lastName = parts.slice(1).join(' ');
      }
    }

    const address1 = cleanFieldValue(addr?.address);
    const zip = normalizePincode(addr?.pincode);
    const cleanCitySegments = String(addr?.city || '')
      .split(',')
      .map((part) => cleanFieldValue(part))
      .filter(Boolean);
    const cityRaw = cleanCitySegments[0] || inferIndiaCity('', zip);
    const province = inferIndiaProvince(cleanCitySegments.join(', '), zip);

    const params = new URLSearchParams();
    if (emailCandidate) params.set('checkout[email]', emailCandidate);

    let hasShipping = false;
    const setShip = (field, val) => {
      if (!val) return;
      params.set(`checkout[shipping_address][${field}]`, val);
      hasShipping = true;
    };

    if (phoneDigits) setShip('phone', `+91${phoneDigits}`);
    if (firstName) setShip('first_name', firstName);
    if (lastName) setShip('last_name', lastName);
    if (address1) setShip('address1', address1);
    if (cityRaw) setShip('city', cityRaw);
    if (province) setShip('province', province);
    if (zip) setShip('zip', zip);
    if (hasShipping) params.set('checkout[shipping_address][country]', 'India');

    return params.toString().replace(/\+/g, '%20');
  },

  hasCheckoutPrefill() {
    return Boolean(this.getCheckoutPrefillQuery());
  },

  getCheckoutUrl() {
    return getShopifyCheckoutBaseUrl();
  },

  buildCheckoutUrl() {
    const base = getShopifyCheckoutBaseUrl();
    const qs = this.getCheckoutPrefillQuery();
    return qs ? `${base}?${qs}` : base;
  },

  /**
   * Proceeds directly to Shopify's native /checkout (waiting briefly for GoKwik profile
   * hydration to prefill email/phone/address, and persisting any unsaved cart note or legacy bag).
   */
  proceedToCheckout({ saveNoteFirst = true } = {}) {
    const waitForHydration =
      kpIdbHydrationPromise && !kpIdbHydrated
        ? Promise.race([kpIdbHydrationPromise, new Promise((resolve) => setTimeout(resolve, 150))]).catch(() => {})
        : Promise.resolve();
    const waitForLegacyBag = this.getBag().length > 0 ? this.migrateLegacyBag().catch(() => {}) : Promise.resolve();
    const noteEl = saveNoteFirst ? document.querySelector('#cart-note, textarea[name="note"]') : null;
    const waitForNote =
      noteEl && noteEl.value !== noteEl.defaultValue
        ? fetch('/cart/update.js', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ note: noteEl.value }),
          }).catch(() => {})
        : Promise.resolve();

    Promise.all([waitForHydration, waitForLegacyBag, waitForNote]).finally(() => {
      window.location.href = this.buildCheckoutUrl();
    });
  },

  /** Add item to Shopify cart, then go straight to native Shopify /checkout. */
  async buyNow(item) {
    const ok = await this.addToBag(item, { openToast: false });
    if (ok) this.proceedToCheckout({ saveNoteFirst: false });
  },

  /** One-time move of the old browser-only bag into the real cart. */
  async migrateLegacyBag() {
    if (this.migrating || !this.getBag().length) return;
    this.migrating = true;
    try {
      for (const item of this.getBag()) {
        // Sold out or deleted products can't move: drop them either way, so this never loops.
        await this.addToBag({ ...item, qty: item.qty || 1 }, { openToast: false, silent: true });
        writeStore(
          BAG_KEY,
          this.getBag().filter((x) => x !== item && !(x.slug === item.slug && (x.option || '') === (item.option || '')))
        );
      }
    } finally {
      this.migrating = false;
    }
  },

  clearBag({ clearRemote = true } = {}) {
    writeStore(BAG_KEY, []);
    writeStore(COUPON_KEY, '');
    if (clearRemote) {
      this.setCartCount(0);
      fetch('/cart/clear.js', {
        method: 'POST',
        headers: { Accept: 'application/json' },
      })
        .then(() => this.refreshCart())
        .catch(() => {});
    }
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

  isSignedIn() {
    this.syncShopifySession();
    if (window.__NAZAR_SHOPIFY_CUSTOMER__?.id) return true;
    const user = this.getUser();
    return Boolean(
      user && (user.phone || user.customerId || user.email || user.source === 'shopify' || user.source === 'kwikpass')
    );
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
      const nextName =
        sc.name ||
        kp?.name ||
        (current?.name && current.name !== 'NAZAR Member' ? current.name : '') ||
        'NAZAR Member';
      const nextEmail = sc.email || kp?.email || current?.email || '';
      const userChanged =
        current?.source !== 'shopify' ||
        current.customerId !== sc.id ||
        (phone && current.phone !== phone) ||
        (nextEmail && current.email !== nextEmail) ||
        (nextName && current.name !== nextName);

      if (userChanged) {
        const nextUser = {
          source: 'shopify',
          customerId: sc.id,
          phone,
          fullPhone: phone ? `+91 ${phone}` : '',
          name: nextName,
          email: nextEmail,
          loggedInAt: current?.loggedInAt || new Date().toISOString(),
        };
        writeStore(USER_KEY, nextUser);
        window.dispatchEvent(new CustomEvent('nazar:user-updated', { detail: nextUser }));
      }

      // Sync real Shopify addresses without overwriting local edits or importing placeholders
      const shopifyAddrs = Array.isArray(sc.addresses) && sc.addresses.length > 0
        ? sc.addresses
        : sc.defaultAddress
          ? [sc.defaultAddress]
          : [];
      if (shopifyAddrs.length > 0) {
        this.mergeRemoteAddresses(shopifyAddrs);
      }
      return;
    }

    if (kp && (kp.phone || kp.token || kp.customerId || kp.email)) {
      const nextPhone = kp.phone || (current?.source === 'kwikpass' ? current?.phone : '') || '';
      const nextEmail = kp.email || (current?.source === 'kwikpass' ? current?.email : '') || '';
      const nextCid = kp.customerId || (current?.source === 'kwikpass' ? current?.customerId : '') || '';
      const nextName =
        kp.name ||
        (current?.source === 'kwikpass' && current?.name && current.name !== 'NAZAR Member' ? current.name : '') ||
        'NAZAR Member';
      if (
        current?.source !== 'kwikpass' ||
        (nextPhone && current.phone !== nextPhone) ||
        (nextEmail && current.email !== nextEmail) ||
        (nextCid && current.customerId !== nextCid) ||
        (nextName !== 'NAZAR Member' && current?.name !== nextName)
      ) {
        const nextUser = {
          source: 'kwikpass',
          customerId: nextCid,
          phone: nextPhone,
          fullPhone: nextPhone ? `+91 ${nextPhone}` : '',
          name: nextName,
          email: nextEmail,
          loggedInAt: current?.loggedInAt || new Date().toISOString(),
        };
        writeStore(USER_KEY, nextUser);
        window.dispatchEvent(new CustomEvent('nazar:user-updated', { detail: nextUser }));
      }
      return;
    }

    const canClearSession = (() => {
      try {
        if (sessionStorage.getItem('isLogout') === 'true') return true;
      } catch {}
      if (!kpIdbHydrated) return false;
      return current?.source === 'shopify' || (current?.source === 'kwikpass' && !current?.manualFallback);
    })();

    if (current && canClearSession && (current.source === 'shopify' || current.source === 'kwikpass')) {
      writeStore(USER_KEY, null);
      window.dispatchEvent(new CustomEvent('nazar:user-updated', { detail: null }));
    }
  },

  getShopifyOrders() {
    const sc = window.__NAZAR_SHOPIFY_CUSTOMER__;
    const liquidOrders = Array.isArray(sc?.orders) ? sc.orders : [];
    const seen = new Set(liquidOrders.map((o) => o.id));
    return [...liquidOrders, ...kpCachedOrders.filter((o) => o?.id && !seen.has(o.id))];
  },

  async syncKwikPassBackend({ force = false, includeOrders = false } = {}) {
    try {
      if (sessionStorage.getItem('isLogout') === 'true') return null;
    } catch {}

    const sessionToken =
      readKwikValue('KWIKSESSIONTOKEN') || readKwikValue('SANDBOXKWIKSESSIONTOKEN');
    let accessToken = readKwikValue('ELRTOKEN') || readKwikValue('KWIKUSERTOKEN');
    const acsTkn = readKwikValue('acs_tkn');
    if (!sessionToken && !accessToken) return null;

    const mid = window.merchantInfo?.mid || '19pjitjarap2';
    const reqId = readKwikValue('kp-request-id') || 'kwikPass_plugin';
    const tokenKey = `${sessionToken || accessToken}|${acsTkn || ''}`;

    const fetchProfile = async () => {
      try {
        if (!accessToken && sessionToken) {
          const authRes = await fetch('https://gkx.gokwik.co/kp/api/v1/auth/core-token/login', {
            method: 'GET',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              'kp-merchant-id': mid,
              'gk-merchant-id': mid,
              'kp-request-id': reqId,
              token: sessionToken,
              'kp-integration-type': 'PLUGIN',
              'gk-platform': 'shopify',
            },
          });
          if (authRes.status === 401) {
            return null;
          }
          if (authRes.ok) {
            const authJson = await authRes.json().catch(() => ({}));
            const nextToken = authJson?.data?.token;
            if (nextToken) {
              accessToken = String(nextToken);
              try {
                localStorage.setItem('KWIKUSERTOKEN', accessToken);
              } catch {}
            }
          }
        }

        if (!accessToken) return null;

        const baseHeaders = {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'gk-access-token': accessToken,
          'kp-request-id': reqId,
          'kp-merchant-id': mid,
          'gk-merchant-id': mid,
          'kp-integration-type': 'PLUGIN',
          'gk-platform': 'shopify',
          ...(acsTkn ? { 'X-Shopify-Customer-Access-Token': acsTkn } : {}),
        };

        const [profRes, addrRes] = await Promise.all([
          fetch('https://gkx.gokwik.co/kp/api/v1/customer/profile', { method: 'GET', headers: baseHeaders }),
          fetch('https://gkx.gokwik.co/kp/api/v1/customer/address', { method: 'GET', headers: baseHeaders }).catch(() => null),
        ]);
        if (!profRes.ok) return null;
        const profJson = await profRes.json().catch(() => null);
        const profile = profJson?.data;
        if (!profile || typeof profile !== 'object') return null;

        const fullName = cleanFieldValue(
          profile.fullName || [profile.firstName, profile.lastName].filter(Boolean).join(' ')
        );
        const phone = decodeKwikPhone(profile.phone || '');
        const email = String(profile.email || '').trim();
        if (fullName) kpEventCache.kp_name = fullName;
        if (phone) kpEventCache.notify_phone_number = phone;
        if (email.includes('@')) kpEventCache.kp_email = email;

        this.syncShopifySession();

        const remoteCandidates = [];
        if (profile.defaultAddress) {
          remoteCandidates.push({ raw: profile.defaultAddress, isDefault: true });
        }
        if (addrRes && addrRes.ok) {
          const addrJson = await addrRes.json().catch(() => null);
          const listNode = addrJson?.data?.addresses || addrJson?.data?.edges || addrJson?.data;
          const addrItems = Array.isArray(listNode?.edges)
            ? listNode.edges.map((e) => e?.node || e)
            : Array.isArray(listNode)
              ? listNode.map((e) => e?.node || e)
              : [];
          addrItems.forEach((item) => {
            if (item && typeof item === 'object') {
              remoteCandidates.push({ raw: item, isDefault: Boolean(item.isDefault || item.default) });
            }
          });
        }

        const normalizedAddrs = [];
        for (const { raw, isDefault } of remoteCandidates) {
          const norm = normalizeRemoteAddress(raw, { fallbackName: fullName, fallbackPhone: phone, isDefault });
          if (!norm) continue;
          if (!norm.city || !norm.city.split(',')[0]?.trim()) {
            const geo = await this.lookupPincode(norm.pincode);
            if (geo?.city) {
              norm.city = [geo.city, geo.state && geo.city.toLowerCase() !== geo.state.toLowerCase() ? geo.state : '']
                .filter(Boolean)
                .join(', ');
            }
          }
          normalizedAddrs.push(norm);
        }
        if (normalizedAddrs.length > 0) {
          this.mergeRemoteAddresses(normalizedAddrs);
        }

        kpLastSyncedToken = tokenKey;
        this.syncUI();
        return profile;
      } catch {
        return null;
      }
    };

    if (force || (kpLastSyncedToken !== tokenKey && !kpProfileSyncPromise)) {
      kpProfileSyncPromise = fetchProfile().finally(() => {
        kpProfileSyncPromise = null;
      });
    }
    if (kpProfileSyncPromise) await kpProfileSyncPromise;

    if (includeOrders && accessToken && acsTkn && (force || kpLastOrdersToken !== tokenKey)) {
      if (!kpOrdersSyncPromise) {
        kpOrdersSyncPromise = (async () => {
          try {
            const res = await fetch('https://gkx.gokwik.co/kp/api/v1/customer/orders', {
              method: 'GET',
              headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
                'gk-access-token': accessToken,
                'kp-request-id': reqId,
                'kp-merchant-id': mid,
                'gk-merchant-id': mid,
                'X-Shopify-Customer-Access-Token': acsTkn,
                'kp-integration-type': 'PLUGIN',
                'gk-platform': 'shopify',
                first: '10',
              },
            });
            if (!res.ok) return [];
            const json = await res.json().catch(() => null);
            const edges = json?.data?.orders?.edges;
            if (!Array.isArray(edges)) return [];
            kpCachedOrders = edges
              .map(({ node }) => {
                if (!node) return null;
                const items = Array.isArray(node.lineItems?.edges)
                  ? node.lineItems.edges.map(({ node: li }) => {
                      const prod = li?.variant?.product;
                      const imgEdge = prod?.images?.edges?.[0]?.node?.url || prod?.images?.edges?.[0]?.url;
                      return {
                        title: prod?.title || li?.variant?.title || li?.title || 'Saree',
                        qty: Number(li?.quantity || 1),
                        option: li?.variant?.title && li.variant.title !== 'Default Title' ? li.variant.title : '',
                        price: Number(li?.originalTotalPrice?.amount || 0),
                        image: li?.variant?.image?.url || imgEdge || '',
                        url: li?.variant?.handle ? `/products/${li.variant.handle}` : '/collections/all',
                      };
                    })
                  : [];
                const total =
                  Number(node.totalPrice?.amount || 0) ||
                  items.reduce((sum, it) => sum + Number(it.price || 0) * Number(it.qty || 1), 0);
                return {
                  id: String(node.name || node.id || ''),
                  orderNumber: String(node.id || ''),
                  fromShopify: true,
                  date: node.createdAt
                    ? new Date(node.createdAt).toLocaleDateString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })
                    : 'Recent',
                  status: node.fulfillmentStatus || node.status || 'Confirmed',
                  pay: 'Shopify / KwikPass',
                  total,
                  itemsCount: items.reduce((s, it) => s + Number(it.qty || 1), 0) || 1,
                  items,
                  orderUrl: '/pages/kp-account',
                };
              })
              .filter(Boolean);
            kpLastOrdersToken = tokenKey;
            window.dispatchEvent(new CustomEvent('nazar:orders-updated', { detail: kpCachedOrders }));
            return kpCachedOrders;
          } catch {
            return [];
          }
        })().finally(() => {
          kpOrdersSyncPromise = null;
        });
      }
      await kpOrdersSyncPromise;
    }

    return this.getUser();
  },

  triggerKwikPassLogin(returnToTarget = '/pages/account', { onUnavailable } = {}) {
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
      if (tryOpenModal()) {
        clearInterval(poll);
        return;
      }
      if (attempts >= 12) {
        clearInterval(poll);
        if (typeof onUnavailable === 'function') onUnavailable();
      }
    }, 150);
    return true;
  },

  logout({ redirect = false, redirectTo = '/pages/account' } = {}) {
    Object.keys(kpIdbCache).forEach((k) => delete kpIdbCache[k]);
    Object.keys(kpEventCache).forEach((k) => delete kpEventCache[k]);
    kpCachedOrders = [];
    kpLastSyncedToken = '';
    kpLastOrdersToken = '';
    writeStore(USER_KEY, null);
    if (!redirect) {
      try {
        sessionStorage.setItem('isLogout', 'true');
      } catch {}
    }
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
    try {
      localStorage.removeItem(ORDERS_KEY);
    } catch {}
    return [];
  },

  addOrder() {
    window.dispatchEvent(new CustomEvent('nazar:orders-updated', { detail: [] }));
  },

  cancelOrder() {
    window.dispatchEvent(new CustomEvent('nazar:orders-updated', { detail: [] }));
  },

  cleanFieldValue,

  async lookupPincode(rawPin) {
    const pincode = normalizePincode(rawPin);
    if (!pincode) return null;
    if (pincodeGeoCache.has(pincode)) return pincodeGeoCache.get(pincode);

    let city = '';
    let state = '';
    const accessToken = readKwikValue('ELRTOKEN') || readKwikValue('KWIKUSERTOKEN');
    if (accessToken) {
      try {
        const mid = window.merchantInfo?.mid || '19pjitjarap2';
        const reqId = readKwikValue('kp-request-id') || 'kwikPass_plugin';
        const res = await fetch(`https://gkx.gokwik.co/v3/address/geoinfo?pincode=${pincode}`, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'gk-access-token': accessToken,
            'gk-request-id': reqId,
            'gk-source': 'kp',
            'kp-merchant-id': mid,
            'gk-merchant-id': mid,
          },
        });
        if (res.ok) {
          const json = await res.json().catch(() => null);
          const geo = json?.data || json;
          city = cleanFieldValue(geo?.city || geo?.district || '');
          state = cleanFieldValue(geo?.state || geo?.province || '');
        }
      } catch {}
    }

    if (!city) city = inferIndiaCity('', pincode);
    if (!state) state = inferIndiaProvince(city, pincode);
    const result = city || state ? { pincode, city, state } : null;
    if (result) pincodeGeoCache.set(pincode, result);
    return result;
  },

  getAddresses() {
    const raw = readStore(ADDRESSES_KEY, []);
    if (!Array.isArray(raw)) return [];
    const cleaned = raw.map(sanitizeAddressRecord).filter(Boolean);
    if (cleaned.length > 0 && !cleaned.some((a) => a.isDefault)) {
      cleaned[0].isDefault = true;
    }
    if (cleaned.length !== raw.length) {
      writeStore(ADDRESSES_KEY, cleaned);
    }
    return cleaned;
  },

  getDefaultAddress() {
    const list = this.getAddresses();
    return list.find((a) => a.isDefault) || list[0] || null;
  },

  mergeRemoteAddresses(candidates) {
    if (!Array.isArray(candidates) || candidates.length === 0) return false;
    const existing = this.getAddresses();
    let changed = false;
    candidates.forEach((raw) => {
      const sa = sanitizeAddressRecord(raw);
      if (!sa) return;
      const dup = existing.some(
        (ea) =>
          ea.id === sa.id ||
          (ea.pincode === sa.pincode && ea.address.toLowerCase() === sa.address.toLowerCase())
      );
      if (!dup) {
        existing.push({ ...sa, isDefault: existing.length === 0 ? Boolean(sa.isDefault) : false });
        changed = true;
      }
    });
    if (existing.length > 0 && !existing.some((a) => a.isDefault)) {
      existing[0].isDefault = true;
      changed = true;
    }
    if (changed) {
      const next = existing.slice(0, 8);
      writeStore(ADDRESSES_KEY, next);
      window.dispatchEvent(new CustomEvent('nazar:addresses-updated', { detail: next }));
    }
    return changed;
  },

  saveAddress(addr) {
    const record = sanitizeAddressRecord(addr);
    if (!record) return null;
    let list = this.getAddresses();
    const id = record.id || `addr-${Date.now()}`;
    const makeDefault = Boolean(addr.isDefault) || list.length === 0;
    if (makeDefault) {
      list = list.map((a) => ({ ...a, isDefault: false }));
    }
    const existingIdx = list.findIndex((a) => a.id === id);
    const saved = { ...record, id, isDefault: makeDefault };
    if (existingIdx !== -1) {
      list[existingIdx] = saved;
    } else {
      list.unshift(saved);
    }
    const trimmed = list.slice(0, 8);
    writeStore(ADDRESSES_KEY, trimmed);
    window.dispatchEvent(new CustomEvent('nazar:addresses-updated', { detail: trimmed }));
    return saved;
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
    const signedIn = Boolean(
      window.__NAZAR_SHOPIFY_CUSTOMER__?.id ||
        (user && (user.phone || user.customerId || user.email || user.source === 'shopify' || user.source === 'kwikpass'))
    );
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
      btn.setAttribute('aria-label', signedIn ? `Account (${user?.name || (user?.phone ? '+91 ' + user.phone : 'Member')})` : 'Login with KwikPass');
      btn.setAttribute('title', signedIn ? `Signed in${user?.phone ? ': +91 ' + user.phone : ''}` : 'Login with KwikPass');
      const drawerLbl = btn.querySelector('[data-drawer-account-label]');
      if (drawerLbl) {
        drawerLbl.textContent = signedIn
          ? user?.phone
            ? `${user.name || 'Account'} (+91 ${user.phone})`
            : user?.name || 'My Account'
          : 'Login / My Account';
      }
    });

    const addrs = this.getAddresses();
    const activeAddr = addrs.find((a) => a.isDefault) || addrs[0] || null;
    const returnToCheckout = encodeURIComponent(this.getCheckoutUrl());
    document.querySelectorAll('[data-nazar-cart-delivery]').forEach((box) => {
      if (!signedIn && !activeAddr) {
        box.hidden = true;
        box.innerHTML = '';
        return;
      }

      box.hidden = false;
      if (activeAddr) {
        const displayName = cleanFieldValue(activeAddr.name) || cleanFieldValue(user?.name);
        const chips =
          addrs.length > 1
            ? `<div class="nz-cart-delivery__chips">${addrs
                .slice(0, 4)
                .map(
                  (a) =>
                    `<button type="button" class="nz-cart-delivery__chip ${a.id === activeAddr.id ? 'is-active' : ''}" data-cart-pick-addr="${escapeHtml(a.id)}">${escapeHtml(a.label || 'Home')} · ${escapeHtml(a.pincode || '')}</button>`
                )
                .join('')}</div>`
            : '';
        box.innerHTML = `
          <div class="nz-cart-delivery__row">
            <div class="nz-cart-delivery__main">
              <span class="nz-cart-delivery__eyebrow">Delivering to · ${escapeHtml(activeAddr.label || 'Saved Address')}</span>
              <p class="nz-cart-delivery__addr">${escapeHtml(displayName)}${activeAddr.address ? ` — ${escapeHtml(activeAddr.address)}` : ''}${activeAddr.city ? `, ${escapeHtml(activeAddr.city)}` : ''}${activeAddr.pincode ? ` ${escapeHtml(activeAddr.pincode)}` : ''}</p>
            </div>
            <a href="/pages/account?return_to=${returnToCheckout}#addresses" class="nz-cart-delivery__action">Change</a>
          </div>
          ${chips}
        `;
      } else {
        const identity = user?.phone ? `+91 ${escapeHtml(user.phone)}` : user?.email ? escapeHtml(user.email) : '';
        box.innerHTML = `
          <div class="nz-cart-delivery__row">
            <div class="nz-cart-delivery__main">
              <span class="nz-cart-delivery__eyebrow">Signed in${identity ? ` (${identity})` : ''}</span>
              <p class="nz-cart-delivery__addr">Save a delivery address once to auto-fill every checkout.</p>
            </div>
            <a href="/pages/account?return_to=${returnToCheckout}#addresses" class="nz-cart-delivery__action">+ Add Address</a>
          </div>
        `;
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
    NazarStore.syncKwikPassBackend();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', syncAll);
  } else {
    syncAll();
  }
  window.addEventListener('pageshow', syncAll);
  window.addEventListener('storage', syncAll);
  window.addEventListener('update-dom', (e) => {
    cacheKwikEventDetail(e?.detail);
    syncAll();
  });
  window.addEventListener('account_access_token', (e) => {
    cacheKwikEventDetail(e?.detail);
    NazarStore.syncShopifySession();
    NazarStore.syncUI();
    NazarStore.syncKwikPassBackend({ force: true });
  });
  window.addEventListener('user-loggedin', (e) => {
    try {
      sessionStorage.removeItem('isLogout');
    } catch {}
    cacheKwikEventDetail(e?.detail);
    NazarStore.syncShopifySession();
    NazarStore.syncUI();
    NazarStore.syncKwikPassBackend({ force: true });
    // KwikPass populates customerId/email/acs_tkn asynchronously after user-loggedin.
    setTimeout(() => {
      NazarStore.syncShopifySession();
      NazarStore.syncUI();
      NazarStore.syncKwikPassBackend({ force: true });
    }, 400);
    setTimeout(() => {
      NazarStore.syncShopifySession();
      NazarStore.syncUI();
      NazarStore.syncKwikPassBackend({ force: true });
    }, 1200);
  });
  window.addEventListener('kp_user_logged_out', () => {
    NazarStore.logout();
  });

  // Hydrate from KwikPass IndexedDB backup without preempting KwikPass DB creation.
  try {
    const kpNow = getKwikPassSession();
    if (
      (!kpNow || !kpNow.phone || !kpNow.email || !kpNow.customerId) &&
      window.indexedDB?.databases &&
      sessionStorage.getItem('isLogout') !== 'true'
    ) {
      kpIdbHydrationPromise = window.indexedDB
        .databases()
        .then(
          (dbs) =>
            new Promise((resolve) => {
              if (!Array.isArray(dbs) || !dbs.some((d) => d?.name === 'KP_DB')) {
                resolve();
                return;
              }
              const req = window.indexedDB.open('KP_DB');
              req.onsuccess = () => {
                try {
                  const db = req.result;
                  if (!db.objectStoreNames.contains('kp_storage')) {
                    db.close();
                    resolve();
                    return;
                  }
                  const keys = [
                    'KWIKSESSIONTOKEN',
                    'KWIKUSERTOKEN',
                    'KWIKPASSTOKEN',
                    'notifyph',
                    'notify_phone_number',
                    'idb_ph_no',
                    'kp_email',
                    'kp_customer_id',
                    'kp_name',
                    'acs_tkn',
                  ];
                  const tx = db.transaction('kp_storage', 'readonly');
                  const store = tx.objectStore('kp_storage');
                  let pending = keys.length;
                  let foundAny = false;
                  keys.forEach((key) => {
                    try {
                      const getReq = store.get(key);
                      getReq.onsuccess = () => {
                        if (getReq.result) {
                          const val = String(getReq.result);
                          kpIdbCache[key] = val;
                          if (key === 'KWIKSESSIONTOKEN') {
                            try {
                              localStorage.setItem('KWIKSESSIONTOKEN', val);
                            } catch {}
                          }
                          foundAny = true;
                        }
                        pending -= 1;
                        if (pending === 0) {
                          db.close();
                          if (foundAny) syncAll();
                          resolve();
                        }
                      };
                      getReq.onerror = () => {
                        pending -= 1;
                        if (pending === 0) {
                          db.close();
                          if (foundAny) syncAll();
                          resolve();
                        }
                      };
                    } catch {
                      pending -= 1;
                      if (pending === 0) {
                        db.close();
                        if (foundAny) syncAll();
                        resolve();
                      }
                    }
                  });
                } catch {
                  resolve();
                }
              };
              req.onerror = () => resolve();
            })
        )
        .catch(() => {})
        .finally(() => {
          kpIdbHydrated = true;
        });
    } else {
      kpIdbHydrated = true;
    }
  } catch {
    kpIdbHydrated = true;
  }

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
            setTimeout(() => NazarStore.syncUI(), 60);
          })
          .catch(() => NazarStore.refreshCart());
      });
      if (StandardEvents.cartDiscountUpdate) {
        document.addEventListener(StandardEvents.cartDiscountUpdate, (event) => {
          event.promise
            ?.then(() => {
              setTimeout(() => NazarStore.syncUI(), 80);
            })
            .catch(() => {});
        });
      }
    })
    .catch(() => {});

  window.addEventListener('nazar:user-updated', () => NazarStore.syncUI());
  window.addEventListener('nazar:addresses-updated', () => NazarStore.syncUI());
  document.addEventListener('cart:update', () => {
    setTimeout(() => NazarStore.syncUI(), 120);
    setTimeout(() => NazarStore.syncUI(), 380);
  });

  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || form.id !== 'cart-form' || event.defaultPrevented) return;
    if (event.submitter && event.submitter.getAttribute('name') && event.submitter.getAttribute('name') !== 'checkout') return;
    const noteEl = document.querySelector('#cart-note, textarea[name="note"]');
    const hasDirtyNote = Boolean(noteEl && noteEl.value !== noteEl.defaultValue);
    const shouldPrefill =
      NazarStore.hasCheckoutPrefill() ||
      NazarStore.getBag().length > 0 ||
      hasDirtyNote ||
      Boolean(kpIdbHydrationPromise && !kpIdbHydrated);
    if (!shouldPrefill) return;
    event.preventDefault();
    NazarStore.proceedToCheckout({ saveNoteFirst: true });
  });

  document.addEventListener('click', (event) => {
    const pickAddr = event.target.closest('[data-cart-pick-addr]');
    if (pickAddr) {
      event.preventDefault();
      NazarStore.setDefaultAddress(pickAddr.getAttribute('data-cart-pick-addr'));
      NazarStore.syncUI();
      return;
    }

    const checkoutLink = event.target.closest(
      'a[href="/checkout"], a[href="/checkout/"], a[href="/cart?view=checkout"], a[href^="/cart?view=checkout&"], [data-nazar-checkout-link]'
    );
    if (checkoutLink) {
      event.preventDefault();
      NazarStore.proceedToCheckout({ saveNoteFirst: true });
      return;
    }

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
