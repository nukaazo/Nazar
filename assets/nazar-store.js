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
const ORDER_ADDRESSES_KEY = 'nazar-order-addresses-v1';
const ORDER_CANCELLED_KEY = 'nazar-cancelled-orders-v1';

const kpIdbCache = Object.create(null);
const kpEventCache = Object.create(null);
let kpIdbHydrationPromise = null;
let kpIdbHydrated = false;
let kpProfileSyncPromise = null;
let kpOrdersSyncPromise = null;
let kpOrdersSyncActive = false;
let kpLastSyncedToken = '';
let kpLastOrdersToken = '';
let kpCachedOrders = [];
const resolvedProductCache = new Map();
let catalogProductsCachePromise = null;

const readCookieOrStorage = (name) => {
  if (!name) return '';
  try {
    const lsVal = localStorage.getItem(name);
    if (lsVal) return lsVal;
  } catch { }
  try {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]*)`));
    if (m) return decodeURIComponent(m[1]);
  } catch { }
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
    } catch { }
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
    } catch { }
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
    } catch { }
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
    } catch { }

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
  } catch { }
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

const formatINR = (num) =>
  `₹${Number(num || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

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

const extractNumericId = (raw) => {
  if (raw === null || raw === undefined) return '';
  const str = String(raw).trim();
  if (!str) return '';
  if (/^\d+$/.test(str)) return str;
  const match = str.match(/\/(\d+)(?:\?.*)?$/);
  return match ? match[1] : '';
};

const normalizeOrderId = (id) => String(id || '').trim().replace(/^#/, '');

const extractSlugFromUrl = (url) => {
  const str = String(url || '').trim();
  const match = str.match(/\/products\/([^/?#]+)/i);
  return match ? decodeURIComponent(match[1]) : '';
};

const normalizeTitle = (title) =>
  String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const formatOrderStatus = (raw, cancelled = false) => {
  if (cancelled) return 'Cancelled';
  const str = cleanFieldValue(raw);
  if (!str) return 'Confirmed';
  if (/^[A-Z0-9_]+$/.test(str)) {
    return str
      .toLowerCase()
      .split('_')
      .filter(Boolean)
      .map((w) => w[0].toUpperCase() + w.slice(1))
      .join(' ');
  }
  return str;
};

// Shopify OrderCancelReason codes → customer-facing text ("" hides the reason line).
const CANCEL_REASON_LABELS = {
  CUSTOMER: 'Requested by you',
  DECLINED: 'Payment declined',
  INVENTORY: 'Item no longer available',
  STAFF: 'Cancelled by our team',
  FRAUD: '',
  OTHER: '',
};
const formatCancelReason = (raw) => {
  const str = cleanFieldValue(raw);
  const key = str.toUpperCase();
  return Object.prototype.hasOwnProperty.call(CANCEL_REASON_LABELS, key) ? CANCEL_REASON_LABELS[key] : str;
};

const formatOrderDateParts = (raw) => {
  if (!raw) return { date: '', dateTime: '' };
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return { date: '', dateTime: '' };
  return {
    date: parsed.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }),
    dateTime: parsed.toLocaleString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }),
  };
};

const normalizeOrderAddress = (raw) => {
  if (!raw || typeof raw !== 'object') return null;
  const name = cleanFieldValue(
    raw.name || [raw.firstName || raw.first_name, raw.lastName || raw.last_name].filter(Boolean).join(' ')
  );
  const pick = (...keys) => {
    for (const k of keys) {
      const v = raw[k];
      if (v !== undefined && v !== null && typeof v !== 'object' && String(v).trim() !== '') return v;
    }
    return '';
  };
  const line1 = cleanFieldValue(
    pick('line', 'address1', 'line1', 'address_line1', 'address_line_1', 'addressLine1', 'street', 'address')
  );
  const address2 = cleanFieldValue(pick('address2', 'line2', 'address_line2', 'address_line_2', 'addressLine2', 'landmark'));
  const cityRaw = cleanFieldValue(pick('city', 'city_name', 'district'));
  const province = cleanFieldValue(pick('province', 'provinceCode', 'province_code', 'state', 'state_name', 'stateName'));
  const pinRaw = pick('pincode', 'zip', 'postalCode', 'postal_code', 'pin', 'zipcode');
  const pincode = normalizePincode(pinRaw) || cleanFieldValue(pinRaw);
  const country = cleanFieldValue(pick('country', 'countryCodeV2', 'countryCode', 'country_code')) || 'India';
  const phoneRaw = pick('phone', 'phoneNumber', 'phone_number', 'mobile');
  const phoneDigits = decodeKwikPhone(phoneRaw);
  const phone = phoneDigits ? `+91 ${phoneDigits}` : cleanFieldValue(phoneRaw);

  if (!name && !line1 && !cityRaw && !pincode) return null;
  const fullStreet = [line1, address2].filter(Boolean).join(', ');
  return {
    name,
    line: line1,
    address: fullStreet || line1,
    address2,
    city: cityRaw,
    province,
    pincode,
    country,
    phone,
  };
};

/**
 * Finds the shipping address on an order record whose shape we don't control
 * (Shopify Storefront vs. GoKwik KwikPass payloads name and nest it differently).
 * Tries the known keys first, then scans nested objects for anything address-like,
 * skipping billing addresses.
 */
const SHIPPING_ADDRESS_KEYS = [
  'shippingAddress',
  'shipping_address',
  'deliveryAddress',
  'delivery_address',
  'shipping_details',
  'shippingDetails',
  'customer_address',
  'customerAddress',
  'address',
];
const looksLikeAddress = (obj) =>
  Boolean(
    obj &&
    typeof obj === 'object' &&
    !Array.isArray(obj) &&
    ['address1', 'address2', 'line1', 'address_line1', 'address_line_1', 'addressLine1', 'street', 'address', 'line'].some(
      (k) => typeof obj[k] === 'string' && obj[k].trim()
    ) &&
    ['zip', 'pincode', 'postalCode', 'postal_code', 'pin', 'zipcode', 'city'].some(
      (k) => obj[k] !== undefined && obj[k] !== null && String(obj[k]).trim()
    )
  );
const findOrderShippingAddress = (node) => {
  if (!node || typeof node !== 'object') return null;
  for (const key of SHIPPING_ADDRESS_KEYS) {
    const val = node[key];
    if (looksLikeAddress(val)) return val;
    // e.g. { shipping_details: { address: {...} } } or { shippingAddress: { node: {...} } }
    if (val && typeof val === 'object') {
      const inner = val.address || val.node || val.data;
      if (looksLikeAddress(inner)) return inner;
    }
  }
  const seen = new Set();
  const walk = (obj, depth) => {
    if (!obj || typeof obj !== 'object' || depth > 3 || seen.has(obj)) return null;
    seen.add(obj);
    for (const [key, val] of Object.entries(obj)) {
      if (!val || typeof val !== 'object' || /billing|lineitem|line_item|items|product|variant/i.test(key)) continue;
      if (looksLikeAddress(val)) return val;
      const found = walk(val, depth + 1);
      if (found) return found;
    }
    return null;
  };
  return walk(node, 0);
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

  const rawIdStr = String(raw.id || raw.addressId || '').trim();
  const isShopifyGid = rawIdStr.startsWith('gid://shopify/MailingAddress/');
  const numericShopifyId = isShopifyGid ? extractNumericId(rawIdStr) : /^\d+$/.test(rawIdStr) ? rawIdStr : '';

  return sanitizeAddressRecord({
    id: numericShopifyId ? `sp-${numericShopifyId}` : `kp-${rawIdStr || `${pincode}-${street.slice(0, 16)}`}`,
    ...(rawIdStr ? { kwikAddressId: rawIdStr } : {}),
    ...(numericShopifyId ? { shopifyAddressId: numericShopifyId } : {}),
    ...(isShopifyGid ? { shopifyGid: rawIdStr, fromShopify: true } : {}),
    label: cleanFieldValue(raw.label || raw.company) || (isDefault ? 'Saved Default' : 'Saved Address'),
    name: fullName,
    phone: phoneDigits ? `+91 ${phoneDigits}` : '',
    pincode,
    city: cityParts.join(', '),
    address: street,
    isDefault: Boolean(isDefault || raw.isDefault || raw.default),
  });
};

const extractShopifyAddressNumericId = (addr) => {
  if (!addr) return '';
  const candidate =
    typeof addr === 'string'
      ? addr
      : addr.shopifyAddressId || addr.shopifyGid || addr.id || '';
  const str = String(candidate).trim();
  if (!str) return '';
  const prefixMatch = str.match(/^(?:sp|kp)-(\d+)$/i);
  if (prefixMatch) return prefixMatch[1];
  const gidOrNum = extractNumericId(str);
  return gidOrNum || '';
};

const toShopifyMailingAddressInput = (record) => {
  const nameTokens = cleanFieldValue(record?.name).split(/\s+/).filter(Boolean);
  const firstName = nameTokens[0] || '';
  const lastName = nameTokens.slice(1).join(' ');
  const cityParts = String(record?.city || '')
    .split(',')
    .map((part) => cleanFieldValue(part))
    .filter(Boolean);
  const zip = normalizePincode(record?.pincode || record?.zip);
  const city = cityParts[0] || inferIndiaCity('', zip) || '';
  const province = inferIndiaProvince(cityParts.join(', '), zip) || cityParts[1] || '';
  const digits10 = decodeKwikPhone(record?.phone || '');
  const phone = digits10 ? `+91${digits10}` : '';
  const address1 = cleanFieldValue(record?.address || record?.address1);
  const address2 = cleanFieldValue(record?.address2 || '');
  const company = cleanFieldValue(record?.label || record?.company || '');

  return {
    firstName,
    lastName,
    company,
    address1,
    address2,
    city,
    ...(province ? { province } : {}),
    country: 'India',
    zip,
    ...(phone ? { phone } : {}),
  };
};

const getStorefrontEndpointContext = () => {
  const sfToken = cleanFieldValue(window.__NAZAR_STOREFRONT_TOKEN__ || '');
  const acsTkn = readKwikValue('acs_tkn');
  if (!sfToken || !acsTkn) return null;
  // KwikPass stores an encrypted GoKwik token (JWE, dot-separated) here, not a Shopify
  // customer access token. Shopify Storefront API rejects it, so skip Storefront calls.
  if (decodeURIComponent(acsTkn).includes('.')) return null;
  const root = (window.Shopify?.routes?.root || '/').replace(/\/+$/, '');
  return {
    sfToken,
    acsTkn,
    endpoint: `${root}/api/2025-01/graphql.json`,
  };
};

const runStorefrontGraphql = async (query, variables = {}) => {
  const ctx = getStorefrontEndpointContext();
  if (!ctx) return { ok: false, reason: 'missing_token' };
  const res = await fetch(ctx.endpoint, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Shopify-Storefront-Access-Token': ctx.sfToken,
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json) {
    return { ok: false, reason: res.status === 401 || res.status === 403 ? 'unauthenticated' : 'network' };
  }
  if (Array.isArray(json.errors) && json.errors.length > 0) {
    return { ok: false, reason: 'graphql', error: json.errors[0]?.message || 'Shopify GraphQL error' };
  }
  return { ok: true, data: json.data, ctx };
};

const fetchStorefrontCustomerAddresses = async () => {
  const ctx = getStorefrontEndpointContext();
  if (!ctx) return null;
  const res = await runStorefrontGraphql(
    `query NazarCustomerAddresses($token: String!) {
      customer(customerAccessToken: $token) {
        defaultAddress { id }
        addresses(first: 20) {
          edges {
            node {
              id
              name
              firstName
              lastName
              company
              address1
              address2
              city
              province
              zip
              country
              phone
            }
          }
        }
      }
    }`,
    { token: ctx.acsTkn }
  );
  if (!res.ok || !res.data?.customer) return null;
  const defaultId = res.data.customer.defaultAddress?.id || '';
  const edges = res.data.customer.addresses?.edges || [];
  const items = [];
  edges.forEach((edge) => {
    const node = edge?.node;
    if (!node) return;
    const norm = normalizeRemoteAddress(node, {
      isDefault: Boolean(defaultId && node.id === defaultId),
    });
    if (norm) items.push(norm);
  });
  return { defaultId, items };
};

const resolveStorefrontAddressGid = async (addr) => {
  if (addr?.shopifyGid && String(addr.shopifyGid).startsWith('gid://shopify/MailingAddress/')) {
    return String(addr.shopifyGid);
  }
  const targetNum = extractShopifyAddressNumericId(addr);
  const remote = await fetchStorefrontCustomerAddresses().catch(() => null);
  if (!remote || !Array.isArray(remote.items)) return '';
  if (targetNum) {
    const byNum = remote.items.find((item) => extractShopifyAddressNumericId(item) === targetNum);
    if (byNum?.shopifyGid) return byNum.shopifyGid;
  }
  const targetPin = normalizePincode(addr?.pincode || addr?.zip);
  const targetAddr = cleanFieldValue(addr?.address || addr?.address1).toLowerCase();
  if (targetPin && targetAddr) {
    const byMatch = remote.items.find(
      (item) => item.pincode === targetPin && item.address.toLowerCase() === targetAddr
    );
    if (byMatch?.shopifyGid) return byMatch.shopifyGid;
  }
  return '';
};

const syncAddressViaStorefront = async (action, addr) => {
  const ctx = getStorefrontEndpointContext();
  if (!ctx) return { ok: false, unauthenticated: true, reason: 'missing_token' };

  if (action === 'delete') {
    const gid = await resolveStorefrontAddressGid(addr);
    if (!gid) return { ok: true, synced: false, reason: 'local_only' };
    const delRes = await runStorefrontGraphql(
      `mutation NazarAddressDelete($token: String!, $id: ID!) {
        customerAddressDelete(customerAccessToken: $token, id: $id) {
          deletedCustomerAddressId
          customerUserErrors { field message code }
        }
      }`,
      { token: ctx.acsTkn, id: gid }
    );
    if (!delRes.ok) return delRes;
    const payload = delRes.data?.customerAddressDelete;
    const errs = payload?.customerUserErrors || [];
    if (errs.length > 0) return { ok: false, validation: true, error: errs[0].message };
    return { ok: true, synced: true, provider: 'shopify_storefront' };
  }

  if (action === 'setDefault') {
    let gid = await resolveStorefrontAddressGid(addr);
    if (!gid) {
      const created = await syncAddressViaStorefront('create', { ...addr, isDefault: true });
      return created;
    }
    const defRes = await runStorefrontGraphql(
      `mutation NazarDefaultAddress($token: String!, $addressId: ID!) {
        customerDefaultAddressUpdate(customerAccessToken: $token, addressId: $addressId) {
          customer { defaultAddress { id } }
          customerUserErrors { field message code }
        }
      }`,
      { token: ctx.acsTkn, addressId: gid }
    );
    if (!defRes.ok) return defRes;
    const payload = defRes.data?.customerDefaultAddressUpdate;
    const errs = payload?.customerUserErrors || [];
    if (errs.length > 0) return { ok: false, validation: true, error: errs[0].message };
    return {
      ok: true,
      synced: true,
      provider: 'shopify_storefront',
      shopifyGid: gid,
      shopifyAddressId: extractNumericId(gid),
    };
  }

  const input = toShopifyMailingAddressInput(addr);
  let gid = action === 'update' ? await resolveStorefrontAddressGid(addr) : '';

  if (action === 'update' && gid) {
    const updRes = await runStorefrontGraphql(
      `mutation NazarAddressUpdate($token: String!, $id: ID!, $address: MailingAddressInput!) {
        customerAddressUpdate(customerAccessToken: $token, id: $id, address: $address) {
          customerAddress { id }
          customerUserErrors { field message code }
        }
      }`,
      { token: ctx.acsTkn, id: gid, address: input }
    );
    if (!updRes.ok) return updRes;
    const payload = updRes.data?.customerAddressUpdate;
    const errs = payload?.customerUserErrors || [];
    if (errs.length > 0) return { ok: false, validation: true, error: errs[0].message };
    gid = payload?.customerAddress?.id || gid;
  } else {
    const crRes = await runStorefrontGraphql(
      `mutation NazarAddressCreate($token: String!, $address: MailingAddressInput!) {
        customerAddressCreate(customerAccessToken: $token, address: $address) {
          customerAddress { id }
          customerUserErrors { field message code }
        }
      }`,
      { token: ctx.acsTkn, address: input }
    );
    if (!crRes.ok) return crRes;
    const payload = crRes.data?.customerAddressCreate;
    const errs = payload?.customerUserErrors || [];
    if (errs.length > 0) return { ok: false, validation: true, error: errs[0].message };
    gid = payload?.customerAddress?.id || '';
  }

  if (addr.isDefault && gid) {
    await runStorefrontGraphql(
      `mutation NazarDefaultAddress($token: String!, $addressId: ID!) {
        customerDefaultAddressUpdate(customerAccessToken: $token, addressId: $addressId) {
          customer { defaultAddress { id } }
          customerUserErrors { field message code }
        }
      }`,
      { token: ctx.acsTkn, addressId: gid }
    ).catch(() => null);
  }

  return {
    ok: true,
    synced: Boolean(gid),
    provider: 'shopify_storefront',
    shopifyGid: gid,
    shopifyAddressId: extractNumericId(gid),
  };
};

let shopifyClassicUnsupported = false;

const buildClassicAddressFormData = (fields, { method = '', isDefault = false } = {}) => {
  const fd = new FormData();
  fd.set('form_type', 'customer_address');
  fd.set('utf8', '✓');
  if (method) fd.set('_method', method);
  if (method !== 'delete') {
    fd.set('address[first_name]', fields.firstName || '');
    fd.set('address[last_name]', fields.lastName || '');
    fd.set('address[company]', fields.company || '');
    fd.set('address[address1]', fields.address1 || '');
    fd.set('address[address2]', fields.address2 || '');
    fd.set('address[city]', fields.city || '');
    if (fields.province) fd.set('address[province]', fields.province);
    fd.set('address[country]', fields.country || 'India');
    fd.set('address[zip]', fields.zip || '');
    fd.set('address[phone]', fields.phone || '');
    fd.set('address[default]', isDefault ? '1' : '0');
  }
  return fd;
};

const inspectClassicAddressesResponse = async (res) => {
  const resUrl = String(res?.url || '');
  if (/\/challenge/i.test(resUrl)) {
    return { blocked: true, reason: 'challenge', error: 'Security verification required. Please try again on Shopify account.' };
  }
  if (/\/account\/login|shopify\.com\/authentication/i.test(resUrl) || res.status === 401 || res.status === 403 || res.status === 404) {
    return { unauthenticated: true, reason: res.status === 404 ? 'classic_route_missing' : 'unauthenticated' };
  }
  const html = await res.text().catch(() => '');
  if (/shopify-challenge|g-recaptcha|h-captcha|cdn-cgi\/challenge/i.test(html)) {
    return { blocked: true, reason: 'challenge', error: 'Security verification required.' };
  }
  let validationError = '';
  const entries = [];
  if (html && typeof DOMParser === 'function') {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const errNode = doc.querySelector('.errors, [data-address-errors], .form-status--error, .alert--error');
    const errText = cleanFieldValue(errNode?.textContent || '');
    if (errText && (res.status === 422 || /error|invalid|blank|required|province|zip|postal|phone/i.test(errText))) {
      validationError = errText;
    }
    doc.querySelectorAll('form[action*="/account/addresses/"]').forEach((form) => {
      const m = String(form.getAttribute('action') || '').match(/\/account\/addresses\/(\d+)/);
      if (!m) return;
      const box = form.closest('li, .address-card, .customer-address, article, section, div') || form.parentElement;
      entries.push({
        numericId: m[1],
        text: String(box?.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase(),
      });
    });
  }
  if (validationError) return { validation: true, error: validationError };
  if (!res.ok) return { failed: true, status: res.status };
  return { ok: true, resUrl, entries };
};

const syncAddressViaClassic = async (action, addr, beforeList = []) => {
  if (shopifyClassicUnsupported && !window.__NAZAR_SHOPIFY_CUSTOMER__?.id) {
    return { ok: false, unauthenticated: true, reason: 'unauthenticated' };
  }
  const root = (window.Shopify?.routes?.root || '/').replace(/\/+$/, '');
  const numericId = extractShopifyAddressNumericId(addr);

  if (action === 'delete') {
    if (!numericId) return { ok: true, synced: false, reason: 'local_only' };
    try {
      const res = await fetch(`${root}/account/addresses/${numericId}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { Accept: 'text/html,application/xhtml+xml' },
        body: buildClassicAddressFormData({}, { method: 'delete' }),
      });
      const parsed = await inspectClassicAddressesResponse(res);
      if (parsed.blocked) return { ok: false, blocked: true, reason: parsed.reason, error: parsed.error };
      if (parsed.unauthenticated) {
        shopifyClassicUnsupported = true;
        return { ok: false, unauthenticated: true, reason: parsed.reason };
      }
      if (parsed.validation) return { ok: false, validation: true, error: parsed.error };
      if (!parsed.ok) return { ok: false, reason: 'network' };
      return { ok: true, synced: true, provider: 'shopify_classic' };
    } catch {
      return { ok: false, reason: 'network' };
    }
  }

  const fields = toShopifyMailingAddressInput(addr);
  const useUpdate = (action === 'update' || action === 'setDefault') && Boolean(numericId);
  const targetUrl = useUpdate ? `${root}/account/addresses/${numericId}` : `${root}/account/addresses`;
  const beforeIds = new Set(
    [
      ...beforeList.map(extractShopifyAddressNumericId),
      ...((window.__NAZAR_SHOPIFY_CUSTOMER__?.addresses || []).map((a) => extractShopifyAddressNumericId(a.id))),
    ].filter(Boolean)
  );

  try {
    const res = await fetch(targetUrl, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'text/html,application/xhtml+xml' },
      body: buildClassicAddressFormData(fields, {
        method: useUpdate ? 'put' : '',
        isDefault: Boolean(addr?.isDefault || action === 'setDefault'),
      }),
    });
    const parsed = await inspectClassicAddressesResponse(res);
    if (parsed.blocked) return { ok: false, blocked: true, reason: parsed.reason, error: parsed.error };
    if (parsed.unauthenticated) {
      shopifyClassicUnsupported = true;
      return { ok: false, unauthenticated: true, reason: parsed.reason };
    }
    if (parsed.validation) return { ok: false, validation: true, error: parsed.error };
    if (!parsed.ok) return { ok: false, reason: 'network' };

    let resolvedId = useUpdate ? numericId : '';
    if (!resolvedId && Array.isArray(parsed.entries) && parsed.entries.length > 0) {
      const zipNeedle = String(fields.zip || '').toLowerCase();
      const streetNeedle = String(fields.address1 || '').slice(0, 14).toLowerCase();
      const exactNew = parsed.entries.find(
        (entry) =>
          !beforeIds.has(entry.numericId) &&
          (!zipNeedle || entry.text.includes(zipNeedle)) &&
          (!streetNeedle || entry.text.includes(streetNeedle))
      );
      const anyNew = parsed.entries.find((entry) => !beforeIds.has(entry.numericId));
      const matchedExisting = parsed.entries.find(
        (entry) => zipNeedle && entry.text.includes(zipNeedle) && (!streetNeedle || entry.text.includes(streetNeedle))
      );
      resolvedId = (exactNew || anyNew || matchedExisting)?.numericId || '';
    }

    return {
      ok: true,
      synced: true,
      provider: 'shopify_classic',
      ...(resolvedId ? { shopifyAddressId: resolvedId } : {}),
    };
  } catch {
    return { ok: false, reason: 'network' };
  }
};

const kpOrderDetailPromises = new Map();

const normalizeCustomerOrderNode = (node, currentUser = null) => {
  if (!node || typeof node !== 'object') return null;
  const rawItems = Array.isArray(node.lineItems?.edges)
    ? node.lineItems.edges.map((e) => e?.node || e)
    : Array.isArray(node.lineItems)
      ? node.lineItems.map((e) => e?.node || e)
      : [];
  const items = rawItems
    .filter(Boolean)
    .map((li) => {
      const variant = li?.variant || null;
      const prod = variant?.product || li?.product || null;
      const imgEdge = prod?.images?.edges?.[0]?.node?.url || prod?.images?.edges?.[0]?.url || prod?.featuredImage?.url;
      const qty = Math.max(1, Number(li?.quantity || li?.qty || 1));
      const origLineRaw = Number(li?.originalTotalPrice?.amount ?? li?.original_total_price ?? 0);
      const discLineRaw = Number(
        li?.discountedTotalPrice?.amount ?? li?.discounted_total_price ?? li?.finalLinePrice?.amount ?? 0
      );
      const unitVarRaw = Number(variant?.price?.amount ?? variant?.price ?? li?.price?.amount ?? li?.price ?? 0);
      const lineTotal = discLineRaw || origLineRaw || (unitVarRaw ? unitVarRaw * qty : 0);
      const originalLineTotal = origLineRaw || (unitVarRaw ? unitVarRaw * qty : lineTotal);
      const price =
        discLineRaw && qty
          ? Math.round((discLineRaw / qty) * 100) / 100
          : unitVarRaw || (lineTotal && qty ? Math.round((lineTotal / qty) * 100) / 100 : 0);
      const originalPrice =
        origLineRaw && qty ? Math.round((origLineRaw / qty) * 100) / 100 : unitVarRaw || price;
      const slug = cleanFieldValue(prod?.handle || li?.product?.handle || li?.handle || '');
      const variantId = extractNumericId(variant?.id || li?.variantId || li?.variant_id || '');
      const productId = extractNumericId(prod?.id || li?.productId || li?.product_id || '');
      const rawOpt = cleanFieldValue(variant?.title || li?.variantTitle || li?.variant_title || '');
      const option = rawOpt && !/^default title$/i.test(rawOpt) ? rawOpt : '';
      const rawUrl = slug ? `/products/${slug}` : cleanFieldValue(prod?.onlineStoreUrl || li?.url) || '/collections/all';
      return {
        variantId,
        productId,
        slug,
        title: cleanFieldValue(prod?.title || li?.title || rawOpt) || 'Saree',
        sku: cleanFieldValue(variant?.sku || li?.sku || ''),
        qty,
        price,
        originalPrice,
        lineTotal,
        originalLineTotal,
        option,
        image: variant?.image?.url || li?.image?.url || li?.image || imgEdge || '',
        url: rawUrl,
      };
    });

  const itemsSum = items.reduce(
    (sum, it) => sum + Number(it.lineTotal || Number(it.price || 0) * Number(it.qty || 1)),
    0
  );
  const subtotal =
    Number(
      node.currentSubtotalPrice?.amount ??
      node.subtotalPrice?.amount ??
      node.subtotalPriceV2?.amount ??
      0
    ) || itemsSum;
  const shipping = Number(
    node.totalShippingPrice?.amount ?? node.totalShippingPriceV2?.amount ?? node.shippingPrice?.amount ?? 0
  );
  const tax = Number(node.totalTax?.amount ?? node.totalTaxV2?.amount ?? 0);
  const total =
    Number(
      node.currentTotalPrice?.amount ?? node.totalPrice?.amount ?? node.totalPriceV2?.amount ?? 0
    ) || Math.max(0, subtotal + shipping + tax);
  const explicitDiscount = Number(node.totalDiscounts?.amount ?? node.totalDiscountsV2?.amount ?? 0);
  const discount = explicitDiscount || Math.max(0, Math.round((subtotal + shipping + tax - total) * 100) / 100);
  const refunded = Number(node.totalRefunded?.amount ?? node.totalRefundedV2?.amount ?? 0);

  const discEdges = Array.isArray(node.discountApplications?.edges)
    ? node.discountApplications.edges.map((e) => e?.node || e)
    : Array.isArray(node.discountApplications)
      ? node.discountApplications
      : [];
  const discounts = discEdges
    .map((d) => ({
      title: cleanFieldValue(d?.code || d?.title || d?.description || 'Discount'),
      amount: Number(d?.value?.amount ?? d?.amount ?? 0),
    }))
    .filter((d) => d.title);

  const fulfillRaw = Array.isArray(node.successfulFulfillments)
    ? node.successfulFulfillments
    : Array.isArray(node.fulfillments)
      ? node.fulfillments
      : [];
  const fulfillments = fulfillRaw
    .map((f) => {
      const tInfo = Array.isArray(f?.trackingInfo) ? f.trackingInfo[0] : f?.trackingInfo || f;
      const company = cleanFieldValue(f?.trackingCompany || tInfo?.company || '');
      const number = cleanFieldValue(tInfo?.number || f?.trackingNumber || '');
      const url = cleanFieldValue(tInfo?.url || f?.trackingUrl || '');
      if (!company && !number && !url) return null;
      return { company, number, url };
    })
    .filter(Boolean);

  // GoKwik sends no cancel timestamp: a cancelled order has status "Canceled" (US spelling) and a cancelReason.
  const cancelled = Boolean(
    node.canceledAt ||
    node.cancelledAt ||
    node.cancelled ||
    cleanFieldValue(node.cancelReason || node.cancel_reason || '') ||
    /^cancell?ed$/i.test(String(node.status || '').trim()) ||
    /^cancell?ed$/i.test(String(node.fulfillmentStatus || '').trim())
  );
  const { date, dateTime } = formatOrderDateParts(
    node.processedAt || node.createdAt || node.created_at || node.orderDate || node.date
  );
  const financialStatus = formatOrderStatus(node.financialStatus || node.financial_status || '', false);
  const gateways = Array.isArray(node.paymentGatewayNames)
    ? node.paymentGatewayNames.map((g) => cleanFieldValue(g)).filter(Boolean).join(', ')
    : cleanFieldValue(node.paymentMethod || node.paymentMode || '');
  const payParts = [gateways, financialStatus && financialStatus !== 'Confirmed' ? financialStatus : ''].filter(Boolean);
  const address =
    normalizeOrderAddress(findOrderShippingAddress(node)) ||
    normalizeOrderAddress(node.billingAddress || node.billing_address);
  const billingAddress = normalizeOrderAddress(node.billingAddress || node.billing_address);
  const statusRaw = node.fulfillmentStatus || node.fulfillment_status || node.status || 'Confirmed';
  // Shopify keeps order-level status at FULFILLED after delivery; "delivered" lives on the fulfillment
  // (latestShipmentStatus / displayStatus / events) or on a "delivered" order tag added by Shopify Flow.
  const isDeliveredValue = (v) => /^delivered$/i.test(String(v || '').trim());
  const tagList = Array.isArray(node.tags)
    ? node.tags
    : String(node.tags || '').split(',');
  const delivered =
    !cancelled &&
    (tagList.some(isDeliveredValue) ||
      // Storefront API can't read tags; Flow also sets order metafield custom.delivery_status = "delivered".
      isDeliveredValue(node.deliveryStatus?.value ?? node.deliveryStatus) ||
      fulfillRaw.some(
        (f) =>
          isDeliveredValue(f?.latestShipmentStatus) ||
          isDeliveredValue(f?.shipmentStatus) ||
          isDeliveredValue(f?.shipment_status) ||
          isDeliveredValue(f?.displayStatus) ||
          isDeliveredValue(f?.status) ||
          Boolean(f?.deliveredAt) ||
          (Array.isArray(f?.events?.edges)
            ? f.events.edges.map((e) => e?.node)
            : Array.isArray(f?.events)
              ? f.events
              : []
          ).some((ev) => isDeliveredValue(ev?.status))
      ));

  return {
    id: String(node.name || node.orderNumber || node.id || ''),
    orderNumber: String(node.orderNumber || normalizeOrderId(node.name || node.id || '')),
    rawId: String(node.id || ''),
    fromShopify: true,
    date: date || 'Recent',
    dateTime,
    cancelled,
    cancelReason: formatCancelReason(node.cancelReason || node.cancel_reason || ''),
    status: formatOrderStatus(statusRaw, cancelled),
    fulfillmentStatus: cleanFieldValue(node.fulfillmentStatus || node.fulfillment_status || ''),
    delivered,
    financialStatus: financialStatus !== 'Confirmed' ? financialStatus : '',
    pay: payParts.length > 0 ? payParts.join(' · ') : 'Online / COD',
    subtotal,
    shipping,
    shippingMethod: cleanFieldValue(node.shippingLine?.title || ''),
    tax,
    discount,
    discounts,
    total,
    refunded,
    email: cleanFieldValue(node.email || node.customer?.email || currentUser?.email || ''),
    phone: cleanFieldValue(node.phone || address?.phone || (currentUser?.phone ? `+91 ${currentUser.phone}` : '')),
    note: cleanFieldValue(node.note || ''),
    address,
    billingAddress,
    fulfillments,
    itemsCount: items.reduce((s, it) => s + Number(it.qty || 1), 0) || 1,
    items,
    shopifyOrderUrl: cleanFieldValue(node.statusUrl || node.customerUrl || node.orderStatusUrl || ''),
  };
};

const mergeCustomerOrderRecords = (prev, incoming) => ({
  ...incoming,
  ...prev,
  rawId: prev.rawId || incoming.rawId || '',
  detailLoaded: Boolean(prev.detailLoaded || incoming.detailLoaded),
  // Any source reporting delivery wins (Liquid tag, Storefront/KwikPass fulfillment status).
  delivered: Boolean(prev.delivered || incoming.delivered) && !(prev.cancelled || incoming.cancelled),
  date: prev.date && prev.date !== 'Recent' ? prev.date : incoming.date,
  dateTime: prev.dateTime || incoming.dateTime,
  address: prev.address || incoming.address || null,
  billingAddress: prev.billingAddress || incoming.billingAddress || null,
  email: prev.email || incoming.email || '',
  phone: prev.phone || incoming.phone || '',
  note: prev.note || incoming.note || '',
  subtotal: prev.subtotal || incoming.subtotal || 0,
  shipping: prev.shipping || incoming.shipping || 0,
  shippingMethod: prev.shippingMethod || incoming.shippingMethod || '',
  tax: prev.tax || incoming.tax || 0,
  discount: prev.discount || incoming.discount || 0,
  discounts: prev.discounts?.length ? prev.discounts : incoming.discounts || [],
  fulfillments: prev.fulfillments?.length ? prev.fulfillments : incoming.fulfillments || [],
  shopifyOrderUrl: prev.shopifyOrderUrl || incoming.shopifyOrderUrl || '',
  items: prev.items?.length ? prev.items : incoming.items || [],
});

const resolveRemoteAddressId = (addr) => {
  if (!addr) return '';
  if (typeof addr === 'string') return cleanFieldValue(addr);
  return (
    cleanFieldValue(addr.kwikAddressId) ||
    cleanFieldValue(addr.shopifyGid) ||
    extractShopifyAddressNumericId(addr)
  );
};

const extractKwikPassAddressList = (json) => {
  const listNode = json?.data?.addresses || json?.data?.edges || json?.data;
  if (Array.isArray(listNode?.edges)) return listNode.edges.map((e) => e?.node || e).filter(Boolean);
  if (Array.isArray(listNode)) return listNode.map((e) => e?.node || e).filter(Boolean);
  return [];
};

const buildKwikPassHeaders = ({ accessToken, reqId, mid, acsTkn }) => ({
  Accept: 'application/json',
  'Content-Type': 'application/json',
  'gk-access-token': accessToken,
  'kp-request-id': reqId,
  'kp-merchant-id': mid,
  'gk-merchant-id': mid,
  'kp-integration-type': 'PLUGIN',
  'gk-platform': 'shopify',
  ...(acsTkn ? { 'X-Shopify-Customer-Access-Token': acsTkn } : {}),
});

let kpAuthTokenExchangePromise = null;

const resolveKwikPassRequestAuth = async () => {
  const sessionToken =
    readKwikValue('KWIKSESSIONTOKEN') || readKwikValue('SANDBOXKWIKSESSIONTOKEN');
  let accessToken = readKwikValue('ELRTOKEN') || readKwikValue('KWIKUSERTOKEN');
  const acsTkn = readKwikValue('acs_tkn');
  if (!sessionToken && !accessToken) return null;

  const mid = window.merchantInfo?.mid || '19pjitjarap2';
  const reqId = readKwikValue('kp-request-id') || 'kwikPass_plugin';

  if (!accessToken && sessionToken) {
    if (!kpAuthTokenExchangePromise) {
      kpAuthTokenExchangePromise = (async () => {
        try {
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
          if (!authRes.ok) return '';
          const authJson = await authRes.json().catch(() => ({}));
          const nextToken = authJson?.data?.token ? String(authJson.data.token) : '';
          if (nextToken) {
            try {
              localStorage.setItem('KWIKUSERTOKEN', nextToken);
            } catch { }
          }
          return nextToken;
        } catch {
          return '';
        }
      })().finally(() => {
        kpAuthTokenExchangePromise = null;
      });
    }
    accessToken = await kpAuthTokenExchangePromise;
  }

  if (!accessToken) return null;
  return {
    accessToken,
    sessionToken,
    acsTkn,
    mid,
    reqId,
    headers: buildKwikPassHeaders({ accessToken, reqId, mid, acsTkn }),
  };
};

const parseKwikPassApiResult = (res, json) => {
  if (res.status === 401 || res.status === 403) {
    return { ok: false, unauthenticated: true, reason: 'unauthenticated' };
  }
  const errMsg = cleanFieldValue(
    json?.error?.message ||
    json?.message ||
    (Array.isArray(json?.errors) ? json.errors[0]?.message : '') ||
    ''
  );
  if (!res.ok || json?.success === false) {
    if (
      res.status === 400 ||
      res.status === 422 ||
      /invalid|required|province|state|pincode|postal|zip|phone|address/i.test(errMsg)
    ) {
      return { ok: false, validation: true, error: errMsg || 'Please check the address details.' };
    }
    return { ok: false, reason: 'network', error: errMsg };
  }
  return { ok: true, data: json?.data ?? json };
};

const fetchKwikPassCustomerAddresses = async (auth) => {
  if (!auth?.headers) return null;
  const res = await fetch('https://gkx.gokwik.co/kp/api/v1/customer/address', {
    method: 'GET',
    headers: auth.headers,
  }).catch(() => null);
  if (!res || !res.ok) return null;
  const json = await res.json().catch(() => null);
  return extractKwikPassAddressList(json)
    .map((item) => normalizeRemoteAddress(item, { isDefault: Boolean(item?.isDefault || item?.default) }))
    .filter(Boolean);
};

let kpPushLocalAddressesPromise = null;

const syncAddressViaKwikPass = async (action, addr, beforeList = []) => {
  const auth = await resolveKwikPassRequestAuth();
  if (!auth) return { ok: false, unauthenticated: true, reason: 'missing_kp_token' };

  const remoteId = resolveRemoteAddressId(addr);

  if (action === 'delete') {
    if (!remoteId) return { ok: true, synced: false, reason: 'local_only' };
    try {
      const res = await fetch(
        `https://gkx.gokwik.co/kp/api/v1/customer/address?addressid=${encodeURIComponent(remoteId)}`,
        { method: 'DELETE', headers: auth.headers }
      );
      const json = await res.json().catch(() => null);
      const parsed = parseKwikPassApiResult(res, json);
      if (!parsed.ok) return parsed;
      return { ok: true, synced: true, provider: 'kwikpass' };
    } catch {
      return { ok: false, reason: 'network' };
    }
  }

  if (action === 'setDefault') {
    if (!remoteId) {
      return syncAddressViaKwikPass('create', { ...addr, isDefault: true }, beforeList);
    }
    try {
      const res = await fetch(
        `https://gkx.gokwik.co/kp/api/v1/customer/default-address?addressid=${encodeURIComponent(remoteId)}`,
        { method: 'PATCH', headers: auth.headers }
      );
      const json = await res.json().catch(() => null);
      const parsed = parseKwikPassApiResult(res, json);
      if (!parsed.ok) return parsed;
      const numericId = extractShopifyAddressNumericId(remoteId);
      return {
        ok: true,
        synced: true,
        provider: 'kwikpass',
        kwikAddressId: remoteId,
        ...(String(remoteId).startsWith('gid://shopify/MailingAddress/') ? { shopifyGid: remoteId } : {}),
        ...(numericId ? { shopifyAddressId: numericId } : {}),
      };
    } catch {
      return { ok: false, reason: 'network' };
    }
  }

  const fields = toShopifyMailingAddressInput(addr);
  const phone10 = decodeKwikPhone(addr?.phone || fields.phone || '');
  const kpBody = {
    address1: fields.address1,
    address2: fields.address2 || '',
    city: fields.city,
    country: 'India',
    firstName: fields.firstName,
    lastName: fields.lastName,
    phone: phone10 || '',
    province: fields.province || '',
    zip: fields.zip,
    isDefault: Boolean(addr?.isDefault),
  };

  const useUpdate = action === 'update' && Boolean(remoteId);
  const endpoint = useUpdate
    ? `https://gkx.gokwik.co/kp/api/v1/customer/address?addressid=${encodeURIComponent(remoteId)}`
    : 'https://gkx.gokwik.co/kp/api/v1/customer/address';

  try {
    const res = await fetch(endpoint, {
      method: useUpdate ? 'PATCH' : 'POST',
      headers: auth.headers,
      body: JSON.stringify(useUpdate ? { ...kpBody, id: remoteId } : kpBody),
    });
    const json = await res.json().catch(() => null);
    const parsed = parseKwikPassApiResult(res, json);
    if (!parsed.ok) return parsed;

    const returnedNode = parsed.data?.address || parsed.data?.customerAddress || parsed.data;
    let nextRemoteId = cleanFieldValue(returnedNode?.id || returnedNode?.addressId || '');
    let shopifyGid = String(nextRemoteId).startsWith('gid://shopify/MailingAddress/') ? nextRemoteId : '';
    let numericId = extractShopifyAddressNumericId(nextRemoteId || remoteId);

    if (!nextRemoteId) {
      const beforeIds = new Set(beforeList.map(resolveRemoteAddressId).filter(Boolean));
      const latestList = await fetchKwikPassCustomerAddresses(auth).catch(() => null);
      if (Array.isArray(latestList) && latestList.length > 0) {
        const targetPin = normalizePincode(fields.zip);
        const targetStreet = String(fields.address1 || '').toLowerCase();
        const createdMatch =
          latestList.find(
            (item) =>
              !beforeIds.has(resolveRemoteAddressId(item)) &&
              item.pincode === targetPin &&
              item.address.toLowerCase() === targetStreet
          ) ||
          latestList.find(
            (item) => item.pincode === targetPin && item.address.toLowerCase() === targetStreet
          ) ||
          latestList.find((item) => !beforeIds.has(resolveRemoteAddressId(item)));
        if (createdMatch) {
          nextRemoteId = resolveRemoteAddressId(createdMatch);
          shopifyGid = createdMatch.shopifyGid || shopifyGid;
          numericId = createdMatch.shopifyAddressId || extractShopifyAddressNumericId(nextRemoteId) || numericId;
        }
      }
    }

    const finalRemoteId = nextRemoteId || (useUpdate ? remoteId : '');
    if (kpBody.isDefault && finalRemoteId) {
      await fetch(
        `https://gkx.gokwik.co/kp/api/v1/customer/default-address?addressid=${encodeURIComponent(finalRemoteId)}`,
        { method: 'PATCH', headers: auth.headers }
      ).catch(() => null);
    }

    return {
      ok: true,
      synced: true,
      provider: 'kwikpass',
      ...(finalRemoteId ? { kwikAddressId: finalRemoteId } : {}),
      ...(shopifyGid ? { shopifyGid } : {}),
      ...(numericId ? { shopifyAddressId: numericId } : {}),
    };
  } catch {
    return { ok: false, reason: 'network' };
  }
};

const hasAnyRemoteAddressAuth = () =>
  Boolean(
    getStorefrontEndpointContext() ||
    readKwikValue('ELRTOKEN') ||
    readKwikValue('KWIKUSERTOKEN') ||
    readKwikValue('KWIKSESSIONTOKEN') ||
    readKwikValue('SANDBOXKWIKSESSIONTOKEN') ||
    window.__NAZAR_SHOPIFY_CUSTOMER__?.id
  );

const syncAddressWithShopifyDB = async (action, addr, beforeList = []) => {
  if (getStorefrontEndpointContext()) {
    const sfRes = await syncAddressViaStorefront(action, addr).catch(() => ({ ok: false, reason: 'network' }));
    if (sfRes.ok && sfRes.synced) return sfRes;
    if (sfRes.validation) return sfRes;
    if (sfRes.reason === 'local_only' && action === 'delete' && !resolveRemoteAddressId(addr)) return sfRes;
  }

  const kpRes = await syncAddressViaKwikPass(action, addr, beforeList).catch(() => ({ ok: false, reason: 'network' }));
  if (kpRes.ok && kpRes.synced) return kpRes;
  if (kpRes.validation) return kpRes;
  if (kpRes.reason === 'local_only' && action === 'delete' && !resolveRemoteAddressId(addr)) return kpRes;

  const classicRes = await syncAddressViaClassic(action, addr, beforeList);
  if (classicRes.ok || classicRes.validation || classicRes.blocked) return classicRes;
  return kpRes.unauthenticated ? classicRes : kpRes;
};

const updateInMemoryShopifyCustomerAddresses = (action, record) => {
  const sc = window.__NAZAR_SHOPIFY_CUSTOMER__;
  if (!sc || typeof sc !== 'object') return;
  const list = Array.isArray(sc.addresses) ? [...sc.addresses] : [];
  const targetNum = extractShopifyAddressNumericId(record);

  if (action === 'delete') {
    sc.addresses = list.filter((a) => extractShopifyAddressNumericId(a) !== targetNum && a.id !== record?.id);
    if (sc.defaultAddress && extractShopifyAddressNumericId(sc.defaultAddress) === targetNum) {
      sc.defaultAddress = sc.addresses[0] || null;
    }
    return;
  }

  const nextEntry = {
    ...(record || {}),
    id: targetNum ? `sp-${targetNum}` : record?.id,
    shopifyAddressId: targetNum || record?.shopifyAddressId || '',
    fromShopify: true,
  };
  const idx = list.findIndex((a) => (targetNum && extractShopifyAddressNumericId(a) === targetNum) || a.id === nextEntry.id);
  const updated = list.map((a) => (nextEntry.isDefault ? { ...a, isDefault: false } : a));
  if (idx !== -1) {
    updated[idx] = { ...updated[idx], ...nextEntry };
  } else {
    updated.unshift(nextEntry);
  }
  sc.addresses = updated;
  if (nextEntry.isDefault || !sc.defaultAddress) {
    sc.defaultAddress = { ...nextEntry, isDefault: true };
  }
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

  async findProductHandleByTitle(title) {
    const rawTitle = String(title || '').trim();
    const target = normalizeTitle(rawTitle);
    const shortTarget = normalizeTitle(rawTitle.split(/\s+[-–|]\s+/)[0]);
    if (!target) return '';

    const pickMatch = (products) => {
      if (!Array.isArray(products) || products.length === 0) return '';
      const exact = products.find((p) => {
        const cand = normalizeTitle(p?.title);
        return cand === target || (shortTarget && cand === shortTarget);
      });
      if (exact) return cleanFieldValue(exact.handle) || extractSlugFromUrl(exact.url);
      const partial = products.find((p) => {
        const cand = normalizeTitle(p?.title);
        return cand && (cand.includes(target) || target.includes(cand) || (shortTarget && (cand.includes(shortTarget) || shortTarget.includes(cand))));
      });
      return partial ? cleanFieldValue(partial.handle) || extractSlugFromUrl(partial.url) : '';
    };

    const queryCandidates = [
      rawTitle.replace(/[&,/|()]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120),
      rawTitle.replace(/[&,/|()]+/g, ' ').trim().split(/\s+/).slice(0, 5).join(' '),
    ].filter((q, idx, arr) => q && arr.indexOf(q) === idx);

    for (const q of queryCandidates) {
      try {
        const suggestUrl = new URL('/search/suggest.json', window.location.origin);
        suggestUrl.searchParams.set('q', q);
        suggestUrl.searchParams.set('resources[type]', 'product');
        suggestUrl.searchParams.set('resources[limit]', '8');
        suggestUrl.searchParams.set('resources[options][unavailable_products]', 'last');
        suggestUrl.searchParams.set('resources[options][fields]', 'title,variants.title');
        const res = await fetch(suggestUrl.toString(), { headers: { Accept: 'application/json' } });
        if (res.ok) {
          const data = await res.json().catch(() => null);
          const match = pickMatch(data?.resources?.results?.products || []);
          if (match) return match;
        }
      } catch { }
    }

    try {
      if (!catalogProductsCachePromise) {
        catalogProductsCachePromise = (async () => {
          const all = [];
          for (let page = 1; page <= 4; page += 1) {
            const res = await fetch(`/products.json?limit=250&page=${page}`, { headers: { Accept: 'application/json' } });
            if (!res.ok) break;
            const d = await res.json().catch(() => null);
            const batch = Array.isArray(d?.products) ? d.products : [];
            all.push(...batch);
            if (batch.length < 250) break;
          }
          return all;
        })().catch(() => []);
      }
      const catalog = await catalogProductsCachePromise;
      return pickMatch(catalog);
    } catch {
      return '';
    }
  },

  async resolveProductDetails(item) {
    if (!item || typeof item !== 'object') return { variantId: null, slug: '', url: '' };
    const directVid = extractNumericId(item.variantId);
    const rawSlug = cleanFieldValue(item.slug) || extractSlugFromUrl(item.url);
    const cleanOpt = cleanFieldValue(item.option);
    const optionKey = cleanOpt && !/^default title$/i.test(cleanOpt) ? cleanOpt.toLowerCase() : '';
    const cacheKey = `${directVid}|${rawSlug}|${optionKey}|${normalizeTitle(item.title)}`;

    if (resolvedProductCache.has(cacheKey)) {
      return resolvedProductCache.get(cacheKey);
    }

    if (directVid) {
      const result = {
        variantId: Number(directVid),
        slug: rawSlug,
        url: rawSlug ? `/products/${rawSlug}` : cleanFieldValue(item.url) || '/collections/all',
      };
      resolvedProductCache.set(cacheKey, result);
      return result;
    }

    let slug = rawSlug;
    if (!slug && item.title) {
      slug = await this.findProductHandleByTitle(item.title);
    }
    if (!slug) return { variantId: null, slug: '', url: cleanFieldValue(item.url) || '/collections/all' };

    try {
      const res = await fetch(`/products/${encodeURIComponent(slug)}.js`, { headers: { Accept: 'application/json' } });
      if (!res.ok) {
        return { variantId: null, slug, url: `/products/${slug}` };
      }
      const product = await res.json();
      const variants = Array.isArray(product?.variants) ? product.variants : [];
      let variant = null;
      if (optionKey) {
        variant =
          variants.find((v) => String(v?.title || '').trim().toLowerCase() === optionKey && v.available) ||
          variants.find((v) => String(v?.title || '').trim().toLowerCase() === optionKey) ||
          null;
      }
      if (!variant) {
        variant = variants.find((v) => v?.available) || variants[0] || null;
      }
      const finalSlug = cleanFieldValue(product?.handle) || slug;
      const result = {
        variantId: variant ? Number(variant.id) : null,
        slug: finalSlug,
        url: `/products/${finalSlug}`,
      };
      if (result.variantId) resolvedProductCache.set(cacheKey, result);
      return result;
    } catch {
      return { variantId: null, slug, url: `/products/${slug}` };
    }
  },

  /** Variant id for an item: from the card, slug, or title lookup. */
  async resolveVariantId(item) {
    const resolved = await this.resolveProductDetails(item);
    return resolved.variantId;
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
      .catch(() => { });
  },

  /**
   * Add an item to the Shopify cart. Resolves true on success.
   * @param {object} item - { variantId?, slug?, url?, title?, image?, qty?, option? }
   */
  async addToBag(item, { openToast = true, silent = false } = {}) {
    if (!item || (!item.slug && !item.variantId && !item.title && !extractSlugFromUrl(item.url))) return false;
    let variantId = await this.resolveVariantId(item);
    if (!variantId) {
      if (!silent) showToast('Sorry, this saree could not be added. Please open it and try again.');
      return false;
    }
    const quantity = Math.max(1, Number(item.qty || 1));
    const postAdd = async (vid) => {
      const res = await fetch('/cart/add.js', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ items: [{ id: vid, quantity }] }),
      });
      const data = await res.json().catch(() => ({}));
      return { res, data };
    };
    try {
      let { res, data } = await postAdd(variantId);
      if (res.status === 404 && extractNumericId(item.variantId) && (item.slug || item.title || extractSlugFromUrl(item.url))) {
        const fallbackVid = await this.resolveVariantId({ ...item, variantId: '' });
        if (fallbackVid && fallbackVid !== variantId) {
          variantId = fallbackVid;
          ({ res, data } = await postAdd(variantId));
        }
      }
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

  async reorderOrder(ord) {
    const items = Array.isArray(ord?.items) ? ord.items : [];
    if (items.length === 0) return { addedCount: 0, failedItems: [], totalCount: 0 };

    const resolved = await Promise.all(
      items.map(async (it) => ({
        item: it,
        details: await this.resolveProductDetails(it),
        quantity: Math.max(1, Number(it?.qty || 1)),
      }))
    );

    const payloadItems = resolved.filter((r) => r.details.variantId);
    const failedItems = resolved.filter((r) => !r.details.variantId).map((r) => r.item?.title || 'Saree');
    let addedEntries = [];

    if (payloadItems.length > 0 && failedItems.length === 0) {
      try {
        const batchRes = await fetch('/cart/add.js', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            items: payloadItems.map((r) => ({ id: r.details.variantId, quantity: r.quantity })),
          }),
        });
        const batchData = await batchRes.json().catch(() => ({}));
        if (batchRes.ok && !batchData.status) {
          addedEntries = payloadItems;
        }
      } catch { }
    }

    if (addedEntries.length === 0 && payloadItems.length > 0) {
      for (const entry of payloadItems) {
        const ok = await this.addToBag(
          { ...entry.item, variantId: entry.details.variantId, slug: entry.details.slug || entry.item.slug },
          { openToast: false, silent: true }
        );
        if (ok) addedEntries.push(entry);
        else failedItems.push(entry.item?.title || 'Saree');
      }
    } else if (addedEntries.length > 0) {
      const cart = await this.refreshCart();
      if (cart) {
        const last = addedEntries[addedEntries.length - 1];
        this.announceCartChange(last.details.variantId, last.quantity, cart);
      }
      window.dispatchEvent(new CustomEvent('nazar:bag-updated', { detail: cart }));
    }

    return {
      addedCount: addedEntries.length,
      failedItems,
      totalCount: items.length,
    };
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
        ? Promise.race([kpIdbHydrationPromise, new Promise((resolve) => setTimeout(resolve, 150))]).catch(() => { })
        : Promise.resolve();
    const waitForLegacyBag = this.getBag().length > 0 ? this.migrateLegacyBag().catch(() => { }) : Promise.resolve();
    const noteEl = saveNoteFirst ? document.querySelector('#cart-note, textarea[name="note"]') : null;
    const waitForNote =
      noteEl && noteEl.value !== noteEl.defaultValue
        ? fetch('/cart/update.js', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ note: noteEl.value }),
        }).catch(() => { })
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
        .catch(() => { });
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
      } catch { }
      if (!kpIdbHydrated) return false;
      return current?.source === 'shopify' || (current?.source === 'kwikpass' && !current?.manualFallback);
    })();

    if (current && canClearSession && (current.source === 'shopify' || current.source === 'kwikpass')) {
      writeStore(USER_KEY, null);
      window.dispatchEvent(new CustomEvent('nazar:user-updated', { detail: null }));
    }
  },

  normalizeOrderId,

  isOrderBeforeShipping(ord) {
    if (!ord || ord.cancelled) return false;
    const statusStr = String(ord.status || '').toLowerCase();
    const fulfillStr = String(ord.fulfillmentStatus || '').toUpperCase().replace(/\s+/g, '_');
    const hasTracking =
      (Array.isArray(ord.fulfillments) && ord.fulfillments.some((f) => f && (f.number || f.url || f.company))) ||
      (Array.isArray(ord.items) && ord.items.some((it) => it?.tracking && (it.tracking.number || it.tracking.url || it.tracking.company)));
    if (hasTracking) return false;
    if (
      statusStr.includes('cancel') ||
      statusStr.includes('ship') ||
      statusStr.includes('partial') ||
      statusStr.includes('deliver') ||
      statusStr === 'fulfilled' ||
      fulfillStr === 'FULFILLED' ||
      fulfillStr === 'IN_PROGRESS' ||
      fulfillStr.startsWith('PARTIAL') ||
      fulfillStr === 'DELIVERED' ||
      fulfillStr === 'SHIPPED'
    ) {
      return false;
    }
    return true;
  },

  isOrdersSyncing() {
    return Boolean(kpOrdersSyncActive || kpOrdersSyncPromise);
  },

  getOrderAddressOverrides() {
    const raw = readStore(ORDER_ADDRESSES_KEY, {});
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  },

  getOrderAddressOverride(orderId) {
    const key = normalizeOrderId(orderId);
    if (!key) return null;
    const record = this.getOrderAddressOverrides()[key];
    if (!record || !record.address) return null;
    const user = this.getUser();
    const currentKey = String(user?.phone || user?.customerId || user?.email || '').trim();
    if (record.customerKey && currentKey && record.customerKey !== currentKey) return null;
    return record;
  },

  getOrderEffectiveAddress(ord) {
    if (!ord) return null;
    const override = ord.addressOverride || this.getOrderAddressOverride(ord.id);
    return override?.address || ord.address || null;
  },

  formatOrderAddressLine(addr) {
    if (!addr || typeof addr !== 'object') return '';
    const name = cleanFieldValue(addr.name);
    const street = cleanFieldValue(addr.address || [addr.line, addr.address2].filter(Boolean).join(', '));
    const cityStr = cleanFieldValue(addr.city);
    const provStr = cleanFieldValue(addr.province);
    const location = [
      cityStr,
      provStr && !cityStr.toLowerCase().includes(provStr.toLowerCase()) ? provStr : '',
    ]
      .filter(Boolean)
      .join(', ');
    const pin = cleanFieldValue(addr.pincode);
    const locPin = [location, pin].filter(Boolean).join(' – ');
    return [name, street, locPin].filter(Boolean).join(', ');
  },

  saveOrderAddress(orderId, addr, { note = '', syncState = 'local', syncMessage = '', email = '' } = {}) {
    const key = normalizeOrderId(orderId);
    const normalized = normalizeOrderAddress(addr);
    if (!key || !normalized) return null;
    const user = this.getUser();
    const customerKey = String(user?.phone || user?.customerId || user?.email || '').trim();
    const map = this.getOrderAddressOverrides();
    const record = {
      orderId: String(orderId),
      customerKey,
      address: {
        ...normalized,
        ...(email ? { email: cleanFieldValue(email) } : {}),
      },
      note: cleanFieldValue(note),
      updatedAt: new Date().toISOString(),
      syncState,
      syncMessage,
    };
    map[key] = record;
    writeStore(ORDER_ADDRESSES_KEY, map);
    window.dispatchEvent(new CustomEvent('nazar:orders-updated', { detail: this.getShopifyOrders() }));
    return record;
  },

  clearOrderAddressOverride(orderId) {
    const key = normalizeOrderId(orderId);
    if (!key) return;
    const map = this.getOrderAddressOverrides();
    if (key in map) {
      delete map[key];
      writeStore(ORDER_ADDRESSES_KEY, map);
      window.dispatchEvent(new CustomEvent('nazar:orders-updated', { detail: this.getShopifyOrders() }));
    }
  },

  async submitOrderAddressChange(ord, rawAddr, { note = '', contactEmail = '', saveToAddressBook = false, webhookUrl = '' } = {}) {
    if (!ord || !ord.id) return { ok: false, error: 'Order not found.' };
    if (!this.isOrderBeforeShipping(ord)) {
      return { ok: false, error: 'This order has already shipped, so the delivery address can no longer be changed.' };
    }
    const normalized = normalizeOrderAddress(rawAddr);
    if (!normalized || !normalized.name || !normalized.line || !normalized.city || !normalizePincode(normalized.pincode)) {
      return { ok: false, error: 'Please complete all required address fields with a valid 6-digit pincode.' };
    }

    const user = this.getUser();
    const emailVal = [contactEmail, rawAddr?.email, ord?.email, user?.email]
      .map((v) => String(v || '').trim())
      .find((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) || '';

    if (saveToAddressBook) {
      const cityState = [
        normalized.city,
        normalized.province && !normalized.city.toLowerCase().includes(normalized.province.toLowerCase())
          ? normalized.province
          : '',
      ]
        .filter(Boolean)
        .join(', ');
      const existing = this.getAddresses();
      const dup = existing.find(
        (ea) =>
          ea.pincode === normalized.pincode &&
          ea.address.toLowerCase() === normalized.address.toLowerCase()
      );
      if (dup) {
        await this.saveAddressRemote({
          ...dup,
          name: normalized.name,
          phone: normalized.phone || dup.phone,
          city: cityState || dup.city,
          address: normalized.address,
        }).catch(() => null);
      } else {
        await this.saveAddressRemote({
          label: rawAddr?.label || 'Order Address',
          name: normalized.name,
          phone: normalized.phone,
          pincode: normalized.pincode,
          city: cityState,
          address: normalized.address,
          isDefault: existing.length === 0,
        }).catch(() => null);
      }
    }

    const prevLine = this.formatOrderAddressLine(ord.address) || 'Not available';
    const nextLine = this.formatOrderAddressLine(normalized);
    const cleanNote = cleanFieldValue(note);
    let syncState = 'local';
    let syncMessage = 'Saved for this order. Share with support if your order is already packed.';

    const cleanWebhook = String(webhookUrl || '').trim();
    if (cleanWebhook && (/^https:\/\//i.test(cleanWebhook) || cleanWebhook.startsWith('/'))) {
      try {
        const res = await fetch(cleanWebhook, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            orderId: ord.id,
            orderNumber: ord.orderNumber || normalizeOrderId(ord.id),
            rawOrderId: ord.rawId || '',
            previousAddress: ord.address || null,
            newAddress: normalized,
            note: cleanNote,
            customer: {
              name: normalized.name || user?.name || '',
              phone: normalized.phone || (user?.phone ? `+91 ${user.phone}` : ''),
              email: emailVal,
            },
            updatedAt: new Date().toISOString(),
          }),
        });
        if (res.ok) {
          syncState = 'webhook';
          syncMessage = 'Delivery address updated and synced with store dispatch.';
        }
      } catch { }
    }

    if (syncState === 'local' && emailVal) {
      try {
        const fd = new FormData();
        fd.set('form_type', 'contact');
        fd.set('utf8', '✓');
        fd.set('contact[name]', normalized.name || cleanFieldValue(user?.name) || 'NAZAR Customer');
        fd.set('contact[email]', emailVal);
        if (normalized.phone) fd.set('contact[phone]', normalized.phone);
        fd.set(
          'contact[body]',
          [
            `ORDER ADDRESS CHANGE REQUEST`,
            `Order: ${ord.id}`,
            `Customer Phone: ${normalized.phone || (user?.phone ? `+91 ${user.phone}` : 'N/A')}`,
            `Previous Address: ${prevLine}`,
            `New Delivery Address: ${nextLine}`,
            cleanNote ? `Customer Note: ${cleanNote}` : '',
          ]
            .filter(Boolean)
            .join('\n')
        );
        const res = await fetch('/contact', { method: 'POST', body: fd });
        if (res.ok && !String(res.url || '').includes('/challenge')) {
          const html = await res.text().catch(() => '');
          const hasChallengeOrErr = /shopify-challenge|g-recaptcha|h-captcha|form__message--error|contact-form__error/i.test(html);
          if (!hasChallengeOrErr) {
            syncState = 'notified';
            syncMessage = `Address updated on ${ord.id} and change request emailed to NAZAR support.`;
          }
        }
      } catch { }
    }

    const override = this.saveOrderAddress(ord.id, normalized, {
      note: cleanNote,
      syncState,
      syncMessage,
      email: emailVal,
    });
    return { ok: true, syncState, syncMessage, override };
  },

  getShopifyOrders() {
    const sc = window.__NAZAR_SHOPIFY_CUSTOMER__;
    const liquidOrders = Array.isArray(sc?.orders) ? sc.orders : [];
    const byNormId = new Map();

    const mergeOrder = (incoming) => {
      if (!incoming || !incoming.id) return;
      const key = normalizeOrderId(incoming.id);
      const prev = byNormId.get(key);
      if (!prev) {
        byNormId.set(key, { ...incoming });
        return;
      }
      const nextMerged = mergeCustomerOrderRecords(prev, incoming);
      byNormId.set(key, nextMerged);
    };

    liquidOrders.forEach(mergeOrder);
    kpCachedOrders.forEach(mergeOrder);

    const cancelledMap = readStore(ORDER_CANCELLED_KEY, {});
    const user = this.getUser();
    const currentKey = String(user?.phone || user?.customerId || user?.email || '').trim();

    return Array.from(byNormId.values()).map((ord) => {
      const normKey = normalizeOrderId(ord.id);
      const cancelRec = cancelledMap && typeof cancelledMap === 'object' ? cancelledMap[normKey] : null;
      const validCancel =
        cancelRec && (!cancelRec.customerKey || !currentKey || cancelRec.customerKey === currentKey)
          ? cancelRec
          : null;
      const override = this.getOrderAddressOverride(ord.id);
      let next = ord;
      if (validCancel && !next.cancelled) {
        next = {
          ...next,
          cancelled: true,
          status: 'Cancelled',
          cancelReason: next.cancelReason || validCancel.cancelReason || 'Cancelled by customer',
        };
      }
      if (override) {
        next = { ...next, addressOverride: override };
      }
      return next;
    });
  },

  async fetchOrderDetails(ordOrId, { force = false } = {}) {
    const idKey = normalizeOrderId(
      typeof ordOrId === 'string' ? ordOrId : ordOrId?.id || ordOrId?.orderNumber || ordOrId?.rawId || ''
    );
    const lookupList = this.getShopifyOrders();
    const target =
      (typeof ordOrId === 'object' && ordOrId) ||
      lookupList.find((o) => normalizeOrderId(o.id) === idKey || normalizeOrderId(o.orderNumber) === idKey) ||
      null;
    const rawId = cleanFieldValue(target?.rawId || target?.orderNumber || (typeof ordOrId === 'string' ? ordOrId : ''));
    if (!force && target?.detailLoaded && target?.address) return target;
    if (!rawId) {
      if (target) target.detailLoaded = true;
      return target;
    }

    const promiseKey = normalizeOrderId(target?.id || rawId) || rawId;
    if (!force && kpOrderDetailPromises.has(promiseKey)) {
      return kpOrderDetailPromises.get(promiseKey);
    }

    const run = (async () => {
      const auth = await resolveKwikPassRequestAuth();
      if (!auth?.headers) return target;

      const numericRaw = extractNumericId(rawId);
      const candidates = [rawId, numericRaw, target?.orderNumber, target?.id].filter(
        (v, idx, arr) => v && arr.indexOf(v) === idx
      );

      let detailNode = null;
      for (const candidateId of candidates) {
        try {
          const res = await fetch(
            `https://gkx.gokwik.co/kp/api/v1/customer/order?orderId=${encodeURIComponent(candidateId)}`,
            { method: 'GET', headers: auth.headers }
          );
          if (!res.ok) continue;
          const json = await res.json().catch(() => null);
          const node = json?.data?.order || json?.data;
          if (node && typeof node === 'object') {
            detailNode = node;
            break;
          }
        } catch { }
      }

      if (!detailNode) {
        if (target) target.detailLoaded = true;
        return target;
      }

      window.__NAZAR_RAW_ORDER_DETAILS__ = {
        ...(window.__NAZAR_RAW_ORDER_DETAILS__ || {}),
        [promiseKey]: detailNode,
      };
      const normalizedDetail = normalizeCustomerOrderNode(detailNode, this.getUser());
      if (!normalizedDetail) {
        if (target) target.detailLoaded = true;
        return target;
      }
      normalizedDetail.detailLoaded = true;

      let updatedOrder = null;
      const idx = kpCachedOrders.findIndex(
        (o) => normalizeOrderId(o.id) === normalizeOrderId(normalizedDetail.id) || (o.rawId && o.rawId === rawId)
      );
      if (idx !== -1) {
        // Detail payload fills richer fields over empty list fields while preserving list identity/items fallback.
        const merged = mergeCustomerOrderRecords(normalizedDetail, kpCachedOrders[idx]);
        merged.detailLoaded = true;
        kpCachedOrders[idx] = merged;
        updatedOrder = merged;
      } else {
        updatedOrder = target ? mergeCustomerOrderRecords(normalizedDetail, target) : normalizedDetail;
        updatedOrder.detailLoaded = true;
        kpCachedOrders.push(updatedOrder);
      }

      window.dispatchEvent(new CustomEvent('nazar:orders-updated', { detail: kpCachedOrders }));
      return this.getShopifyOrders().find((o) => normalizeOrderId(o.id) === normalizeOrderId(updatedOrder.id)) || updatedOrder;
    })().finally(() => {
      kpOrderDetailPromises.delete(promiseKey);
    });

    kpOrderDetailPromises.set(promiseKey, run);
    return run;
  },

  async syncKwikPassBackend({ force = false, includeOrders = false } = {}) {
    try {
      if (sessionStorage.getItem('isLogout') === 'true') return null;
    } catch { }

    if (kpIdbHydrationPromise && !kpIdbHydrated) {
      await Promise.race([kpIdbHydrationPromise, new Promise((resolve) => setTimeout(resolve, 600))]).catch(() => { });
    }

    const sessionToken =
      readKwikValue('KWIKSESSIONTOKEN') || readKwikValue('SANDBOXKWIKSESSIONTOKEN');
    let accessToken = readKwikValue('ELRTOKEN') || readKwikValue('KWIKUSERTOKEN');
    const acsTkn = readKwikValue('acs_tkn');
    if (!sessionToken && !accessToken) return null;

    const mid = window.merchantInfo?.mid || '19pjitjarap2';
    const reqId = readKwikValue('kp-request-id') || 'kwikPass_plugin';
    const tokenKey = `${sessionToken || accessToken}|${acsTkn || ''}`;
    const shouldSyncOrders = Boolean(includeOrders && (force || kpLastOrdersToken !== tokenKey));
    if (shouldSyncOrders) kpOrdersSyncActive = true;

    try {
      let kpAddrsLoaded = false;
      const fetchProfile = async () => {
        try {
          const auth = await resolveKwikPassRequestAuth();
          if (!auth) return null;
          accessToken = auth.accessToken;
          const baseHeaders = auth.headers;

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
            kpAddrsLoaded = true;
            const addrJson = await addrRes.json().catch(() => null);
            extractKwikPassAddressList(addrJson).forEach((item) => {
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

      const latestAcsTkn = readKwikValue('acs_tkn') || acsTkn;
      const latestAccessToken = readKwikValue('ELRTOKEN') || readKwikValue('KWIKUSERTOKEN') || accessToken;
      const ordersTokenKey = `${latestAccessToken || sessionToken}|${latestAcsTkn || ''}`;
      let remoteReadReady = kpAddrsLoaded;
      const sfCtx = getStorefrontEndpointContext();
      if (latestAcsTkn && sfCtx) {
        const sfAddrData = await fetchStorefrontCustomerAddresses().catch(() => null);
        if (sfAddrData?.items?.length) {
          this.mergeRemoteAddresses(sfAddrData.items);
        }
        if (sfAddrData) remoteReadReady = true;
      }
      // After a verified remote address read (so duplicates are already merged), push any local-only addresses to DB.
      if (remoteReadReady) {
        await this.pushLocalOnlyAddresses().catch(() => null);
      }
      if (includeOrders && (latestAccessToken || sfCtx) && (force || kpLastOrdersToken !== ordersTokenKey)) {
        if (!kpOrdersSyncPromise) {
          kpOrdersSyncPromise = (async () => {
            try {
              let rawList = null;
              const sfToken = sfCtx ? cleanFieldValue(sfCtx.sfToken || '') : '';
              if (sfToken) {
                try {
                  const root = (window.Shopify?.routes?.root || '/').replace(/\/+$/, '');
                  const sfRes = await fetch(`${root}/api/2025-01/graphql.json`, {
                    method: 'POST',
                    headers: {
                      Accept: 'application/json',
                      'Content-Type': 'application/json',
                      'X-Shopify-Storefront-Access-Token': sfToken,
                    },
                    body: JSON.stringify({
                      query: `query NazarOrders($token: String!) {
                        customer(customerAccessToken: $token) {
                          orders(first: 20, sortKey: PROCESSED_AT, reverse: true) {
                            edges {
                              node {
                                id name orderNumber processedAt canceledAt cancelReason
                                fulfillmentStatus financialStatus statusUrl email phone
                                subtotalPrice { amount currencyCode }
                                totalShippingPrice { amount currencyCode }
                                totalTax { amount currencyCode }
                                totalPrice { amount currencyCode }
                                totalRefunded { amount currencyCode }
                                shippingAddress { name firstName lastName address1 address2 city province provinceCode zip country phone }
                                billingAddress { name firstName lastName address1 address2 city province provinceCode zip country phone }
                                successfulFulfillments(first: 5) { trackingCompany trackingInfo(first: 5) { number url } }
                                deliveryStatus: metafield(namespace: "custom", key: "delivery_status") { value }
                                discountApplications(first: 5) { edges { node { ... on DiscountCodeApplication { code } } } }
                                lineItems(first: 25) {
                                  edges {
                                    node {
                                      title quantity
                                      originalTotalPrice { amount }
                                      discountedTotalPrice { amount }
                                      variant { id title sku price { amount } image { url } product { id handle title images(first: 1) { edges { node { url } } } } }
                                    }
                                  }
                                }
                              }
                            }
                          }
                        }
                      }`,
                      variables: { token: latestAcsTkn },
                    }),
                  });
                  const sfJson = await sfRes.json().catch(() => null);
                  const sfEdges = sfJson?.data?.customer?.orders?.edges;
                  if (sfRes.ok && Array.isArray(sfEdges)) {
                    rawList = sfEdges.map((e) => e?.node || e);
                  } else {
                    console.warn('[NAZAR] Shopify orders query failed; falling back to KwikPass orders.', sfRes.status, sfJson?.errors || sfJson);
                  }
                } catch { }
              }

              if (!Array.isArray(rawList) && latestAccessToken) {
                const res = await fetch('https://gkx.gokwik.co/kp/api/v1/customer/orders', {
                  method: 'GET',
                  headers: {
                    ...buildKwikPassHeaders({ accessToken: latestAccessToken, reqId, mid, acsTkn: latestAcsTkn }),
                    first: '20',
                  },
                });
                if (!res.ok) return [];
                const json = await res.json().catch(() => null);
                rawList = Array.isArray(json?.data?.orders?.edges)
                  ? json.data.orders.edges.map((e) => e?.node || e)
                  : Array.isArray(json?.data?.orders)
                    ? json.data.orders.map((e) => e?.node || e)
                    : Array.isArray(json?.data)
                      ? json.data.map((e) => e?.node || e)
                      : null;
              }
              if (!Array.isArray(rawList)) return [];
              // Raw payload, for diagnosing missing fields from DevTools: window.__NAZAR_RAW_ORDERS__
              window.__NAZAR_RAW_ORDERS__ = rawList;

              const currentUser = this.getUser();
              kpCachedOrders = rawList
                .map((node) => normalizeCustomerOrderNode(node, currentUser))
                .filter(Boolean);
              kpLastOrdersToken = ordersTokenKey;

              const missingAddressOrders = kpCachedOrders
                .filter((o) => !o.address && (o.rawId || o.orderNumber))
                .slice(0, 5);
              if (missingAddressOrders.length > 0) {
                void Promise.allSettled(missingAddressOrders.map((o) => this.fetchOrderDetails(o)));
              }
              return kpCachedOrders;
            } catch {
              return [];
            }
          })().finally(() => {
            kpOrdersSyncPromise = null;
            kpOrdersSyncActive = false;
            window.dispatchEvent(new CustomEvent('nazar:orders-updated', { detail: kpCachedOrders }));
          });
        }
        await kpOrdersSyncPromise;
      }
    } finally {
      kpOrdersSyncActive = false;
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
    } catch { }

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
        } catch { }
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
    kpOrdersSyncActive = false;
    writeStore(USER_KEY, null);
    if (!redirect) {
      try {
        sessionStorage.setItem('isLogout', 'true');
      } catch { }
    }
    this.syncUI();
    window.dispatchEvent(new CustomEvent('nazar:user-updated', { detail: null }));
    if (redirect && typeof window.handleLogout === 'function') {
      try {
        const hasShopifyLiquidSession = Boolean(window.__NAZAR_SHOPIFY_CUSTOMER__?.id);
        window.handleLogout(hasShopifyLiquidSession ? '/account/logout' : redirectTo, {}, !hasShopifyLiquidSession);
        return;
      } catch { }
    }
    showToast('Signed out');
  },

  getOrders() {
    try {
      localStorage.removeItem(ORDERS_KEY);
    } catch { }
    return [];
  },

  addOrder() {
    window.dispatchEvent(new CustomEvent('nazar:orders-updated', { detail: [] }));
  },

  async cancelOrder(ordOrId) {
    const idKey = normalizeOrderId(
      typeof ordOrId === 'string' ? ordOrId : ordOrId?.id || ordOrId?.orderNumber || ordOrId?.rawId || ''
    );
    const list = this.getShopifyOrders();
    const ord =
      (typeof ordOrId === 'object' && ordOrId) ||
      list.find((o) => normalizeOrderId(o.id) === idKey || normalizeOrderId(o.orderNumber) === idKey) ||
      null;
    if (!ord) return { ok: false, error: 'Order not found.' };
    if (ord.cancelled) return { ok: false, error: 'This order is already cancelled.' };
    if (!this.isOrderBeforeShipping(ord)) {
      return { ok: false, error: 'This order has already shipped and can no longer be cancelled.' };
    }

    const shopifyOrderId = extractNumericId(ord.rawId || ord.orderNumber || ord.id);
    if (!shopifyOrderId) {
      return { ok: false, error: 'Unable to verify order ID for cancellation. Please contact support.' };
    }

    const auth = await resolveKwikPassRequestAuth();
    if (!auth?.headers) {
      return { ok: false, unauthenticated: true, error: 'Please sign in again to cancel this order.' };
    }

    try {
      const res = await fetch('https://gkx.gokwik.co/kp/api/v1/customer/order/cancel', {
        method: 'POST',
        headers: auth.headers,
        body: JSON.stringify({ shopifyOrderId }),
      });
      const json = await res.json().catch(() => null);
      const innerCode = json?.data?.statusCode !== undefined ? Number(json.data.statusCode) : null;
      const innerMsg = cleanFieldValue(json?.data?.message || json?.error?.message || json?.message || '');
      const parsed = parseKwikPassApiResult(res, json);
      if (!parsed.ok || (innerCode !== null && innerCode !== 200)) {
        return {
          ok: false,
          synced: false,
          error:
            innerMsg ||
            parsed.error ||
            'Automatic cancellation is unavailable for this order. Please contact NAZAR support below before dispatch.',
        };
      }

      const user = this.getUser();
      const customerKey = String(user?.phone || user?.customerId || user?.email || '').trim();
      const cancelMap = readStore(ORDER_CANCELLED_KEY, {});
      const nextMap = cancelMap && typeof cancelMap === 'object' && !Array.isArray(cancelMap) ? { ...cancelMap } : {};
      nextMap[normalizeOrderId(ord.id)] = {
        orderId: String(ord.id),
        customerKey,
        cancelReason: 'Cancelled by customer',
        cancelledAt: new Date().toISOString(),
      };
      writeStore(ORDER_CANCELLED_KEY, nextMap);

      kpCachedOrders = kpCachedOrders.map((item) =>
        normalizeOrderId(item.id) === normalizeOrderId(ord.id)
          ? {
              ...item,
              cancelled: true,
              status: 'Cancelled',
              cancelReason: item.cancelReason || 'Cancelled by customer',
            }
          : item
      );
      window.dispatchEvent(new CustomEvent('nazar:orders-updated', { detail: this.getShopifyOrders() }));
      const updated = this.getShopifyOrders().find((o) => normalizeOrderId(o.id) === normalizeOrderId(ord.id)) || {
        ...ord,
        cancelled: true,
        status: 'Cancelled',
      };
      return { ok: true, synced: true, provider: 'kwikpass', order: updated };
    } catch {
      return {
        ok: false,
        synced: false,
        error: 'Network problem while cancelling the order. Please try again or contact support.',
      };
    }
  },

  cleanFieldValue,
  showToast,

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
      } catch { }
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
      const saNum = extractShopifyAddressNumericId(sa);
      const dupIdx = existing.findIndex((ea) => {
        if (ea.id === sa.id) return true;
        const eaNum = extractShopifyAddressNumericId(ea);
        if (saNum && eaNum && saNum === eaNum) return true;
        return ea.pincode === sa.pincode && ea.address.toLowerCase() === sa.address.toLowerCase();
      });
      if (dupIdx === -1) {
        existing.push({ ...sa, isDefault: existing.length === 0 ? Boolean(sa.isDefault) : false });
        changed = true;
      } else {
        const cur = existing[dupIdx];
        const nextId = sa.fromShopify && saNum ? `sp-${saNum}` : sa.kwikAddressId && !cur.kwikAddressId ? sa.id : cur.id;
        if (
          nextId !== cur.id ||
          (sa.kwikAddressId && sa.kwikAddressId !== cur.kwikAddressId) ||
          (saNum && !cur.shopifyAddressId) ||
          (sa.shopifyGid && sa.shopifyGid !== cur.shopifyGid) ||
          (sa.fromShopify && !cur.fromShopify)
        ) {
          existing[dupIdx] = {
            ...cur,
            id: nextId,
            ...(sa.kwikAddressId ? { kwikAddressId: sa.kwikAddressId } : {}),
            ...(saNum ? { shopifyAddressId: saNum } : {}),
            ...(sa.shopifyGid ? { shopifyGid: sa.shopifyGid } : {}),
            ...(sa.fromShopify ? { fromShopify: true } : {}),
          };
          changed = true;
        }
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

  saveAddress(addr, options = {}) {
    const record = sanitizeAddressRecord(addr);
    if (!record) return null;
    let list = this.getAddresses();
    const id = String(options.replaceId ? record.id : addr?.id || record.id || `addr-${Date.now()}`);
    const makeDefault = Boolean(addr?.isDefault) || list.length === 0;
    if (makeDefault) {
      list = list.map((a) => ({ ...a, isDefault: false }));
    }
    const replaceTargetId = options.replaceId || id;
    const existingIdx = list.findIndex((a) => a.id === replaceTargetId || a.id === id);
    const saved = { ...record, id, isDefault: makeDefault };
    if (existingIdx !== -1) {
      list[existingIdx] = saved;
    } else {
      list.unshift(saved);
    }
    const trimmed = list.slice(0, 8);
    writeStore(ADDRESSES_KEY, trimmed);
    window.dispatchEvent(new CustomEvent('nazar:addresses-updated', { detail: trimmed }));
    if (!options.skipRemote) {
      const action = addr?.id && resolveRemoteAddressId(addr) ? 'update' : 'create';
      void this.syncSavedAddressBackground(action, saved, list);
    }
    return saved;
  },

  async syncSavedAddressBackground(action, addr, beforeList = []) {
    try {
      const remote = await syncAddressWithShopifyDB(action, addr, beforeList);
      if (!remote?.ok || !remote?.synced) return remote;
      const numericId = remote.shopifyAddressId || extractShopifyAddressNumericId(addr);
      const kwikId = remote.kwikAddressId || addr?.kwikAddressId || '';
      const nextId = numericId ? `sp-${numericId}` : kwikId ? `kp-${kwikId}` : addr.id;
      const upgraded = {
        ...addr,
        id: nextId,
        ...(kwikId ? { kwikAddressId: kwikId } : {}),
        ...(numericId ? { shopifyAddressId: numericId } : {}),
        ...(remote.shopifyGid ? { shopifyGid: remote.shopifyGid } : {}),
        fromShopify: true,
      };
      if (action !== 'delete') {
        this.saveAddress(upgraded, { skipRemote: true, replaceId: addr.id });
      }
      updateInMemoryShopifyCustomerAddresses(action, upgraded);
      return remote;
    } catch {
      return null;
    }
  },

  async saveAddressRemote(addr) {
    const record = sanitizeAddressRecord(addr);
    if (!record) {
      return {
        ok: false,
        validation: true,
        error: 'Please enter your full name, street address, city/state, and a valid 6-digit pincode.',
      };
    }
    const beforeList = this.getAddresses();
    const isDefault = Boolean(addr?.isDefault) || beforeList.length === 0;
    const payload = { ...record, isDefault };
    const action = addr?.id && resolveRemoteAddressId(addr) ? 'update' : 'create';
    const remote = await syncAddressWithShopifyDB(action, payload, beforeList);

    if (remote?.validation) {
      return { ok: false, validation: true, synced: false, error: remote.error || 'Please check the address details.' };
    }

    if (remote?.ok && remote?.synced) {
      const numericId = remote.shopifyAddressId || extractShopifyAddressNumericId(payload);
      const kwikId = remote.kwikAddressId || payload?.kwikAddressId || '';
      const nextId = numericId ? `sp-${numericId}` : kwikId ? `kp-${kwikId}` : payload.id;
      const upgraded = {
        ...payload,
        id: nextId,
        ...(kwikId ? { kwikAddressId: kwikId } : {}),
        ...(numericId ? { shopifyAddressId: numericId } : {}),
        ...(remote.shopifyGid ? { shopifyGid: remote.shopifyGid } : {}),
        fromShopify: true,
      };
      const saved = this.saveAddress(upgraded, { skipRemote: true, replaceId: addr?.id || payload.id });
      updateInMemoryShopifyCustomerAddresses(action, saved);
      return { ok: true, synced: true, provider: remote.provider, saved };
    }

    const saved = this.saveAddress(payload, { skipRemote: true });
    return {
      ok: true,
      synced: false,
      provider: 'local',
      reason: remote?.reason || 'unauthenticated',
      saved,
    };
  },

  async pushLocalOnlyAddresses() {
    if (!hasAnyRemoteAddressAuth()) return 0;
    if (kpPushLocalAddressesPromise) return kpPushLocalAddressesPromise;
    kpPushLocalAddressesPromise = (async () => {
      const localOnly = this.getAddresses().filter((a) => !resolveRemoteAddressId(a) && !a.fromShopify);
      let pushed = 0;
      for (const addr of localOnly) {
        const beforeList = this.getAddresses();
        const remote = await syncAddressWithShopifyDB('create', addr, beforeList).catch(() => null);
        if (!remote?.ok || !remote?.synced) continue;
        const numericId = remote.shopifyAddressId;
        const kwikId = remote.kwikAddressId || '';
        const nextId = numericId ? `sp-${numericId}` : kwikId ? `kp-${kwikId}` : addr.id;
        const upgraded = {
          ...addr,
          id: nextId,
          ...(kwikId ? { kwikAddressId: kwikId } : {}),
          ...(numericId ? { shopifyAddressId: numericId } : {}),
          ...(remote.shopifyGid ? { shopifyGid: remote.shopifyGid } : {}),
          fromShopify: true,
        };
        if (beforeList.some((a) => a.id === addr.id)) {
          this.saveAddress(upgraded, { skipRemote: true, replaceId: addr.id });
        }
        pushed += 1;
      }
      return pushed;
    })().finally(() => {
      kpPushLocalAddressesPromise = null;
    });
    return kpPushLocalAddressesPromise;
  },

  setDefaultAddress(id, options = {}) {
    const beforeList = this.getAddresses();
    const target = beforeList.find((a) => a.id === id) || null;
    const list = beforeList.map((a) => ({ ...a, isDefault: a.id === id }));
    writeStore(ADDRESSES_KEY, list);
    window.dispatchEvent(new CustomEvent('nazar:addresses-updated', { detail: list }));
    if (!options.skipRemote && target) {
      void this.syncSavedAddressBackground('setDefault', { ...target, isDefault: true }, beforeList);
    }
  },

  async setDefaultAddressRemote(id) {
    const beforeList = this.getAddresses();
    const target = beforeList.find((a) => a.id === id);
    if (!target) return { ok: false, error: 'Address not found.' };
    const remote = await syncAddressWithShopifyDB('setDefault', { ...target, isDefault: true }, beforeList);
    if (remote?.validation) {
      return { ok: false, validation: true, synced: false, error: remote.error || 'Could not update default address.' };
    }
    if (remote?.ok && remote?.synced) {
      const numericId = remote.shopifyAddressId || extractShopifyAddressNumericId(target);
      const kwikId = remote.kwikAddressId || target?.kwikAddressId || '';
      const nextId = numericId ? `sp-${numericId}` : kwikId ? `kp-${kwikId}` : target.id;
      const upgraded = {
        ...target,
        id: nextId,
        ...(kwikId ? { kwikAddressId: kwikId } : {}),
        ...(numericId ? { shopifyAddressId: numericId } : {}),
        ...(remote.shopifyGid ? { shopifyGid: remote.shopifyGid } : {}),
        fromShopify: true,
        isDefault: true,
      };
      const saved = this.saveAddress(upgraded, { skipRemote: true, replaceId: target.id });
      updateInMemoryShopifyCustomerAddresses('setDefault', saved);
      return { ok: true, synced: true, provider: remote.provider, saved };
    }
    this.setDefaultAddress(id, { skipRemote: true });
    return {
      ok: true,
      synced: false,
      provider: 'local',
      reason: remote?.reason || 'unauthenticated',
    };
  },

  removeAddress(id, options = {}) {
    const beforeList = this.getAddresses();
    const target = beforeList.find((a) => a.id === id) || null;
    let list = beforeList.filter((a) => a.id !== id);
    if (list.length > 0 && !list.some((a) => a.isDefault)) {
      list[0].isDefault = true;
    }
    writeStore(ADDRESSES_KEY, list);
    window.dispatchEvent(new CustomEvent('nazar:addresses-updated', { detail: list }));
    if (!options.skipRemote && target && resolveRemoteAddressId(target)) {
      void this.syncSavedAddressBackground('delete', target, beforeList);
    }
  },

  async removeAddressRemote(id) {
    const beforeList = this.getAddresses();
    const target = beforeList.find((a) => a.id === id);
    if (!target) return { ok: false, error: 'Address not found.' };
    const remote = await syncAddressWithShopifyDB('delete', target, beforeList);
    if (remote?.validation) {
      return { ok: false, validation: true, synced: false, error: remote.error || 'Could not delete address.' };
    }
    if (remote?.ok && remote?.synced) {
      updateInMemoryShopifyCustomerAddresses('delete', target);
    }
    this.removeAddress(id, { skipRemote: true });
    return {
      ok: true,
      synced: Boolean(remote?.synced),
      provider: remote?.provider || 'local',
      reason: remote?.reason,
    };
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
    const kp = getKwikPassSession();
    const signedIn = Boolean(
      window.__NAZAR_SHOPIFY_CUSTOMER__?.id ||
      (kp && (kp.phone || kp.token || kp.customerId || kp.email)) ||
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

    const shopifyOrdersList = typeof this.getShopifyOrders === 'function' ? this.getShopifyOrders() : [];
    const localOrdersList = typeof this.getOrders === 'function' ? this.getOrders() : [];
    const seenOrderIds = new Set(shopifyOrdersList.map((o) => normalizeOrderId(o.id)));
    const totalOrdersCount =
      shopifyOrdersList.length + localOrdersList.filter((o) => !seenOrderIds.has(normalizeOrderId(o.id))).length;
    const addrsCount = addrs.length;
    const sc = window.__NAZAR_SHOPIFY_CUSTOMER__ || null;
    const cleanName =
      cleanFieldValue(user?.name) ||
      cleanFieldValue(kp?.name) ||
      cleanFieldValue(sc?.firstName || sc?.name);
    const firstName = cleanName ? cleanName.split(/\s+/)[0] : '';
    const identity =
      cleanName ||
      (user?.phone ? `+91 ${user.phone}` : '') ||
      (kp?.phone ? `+91 ${kp.phone}` : '') ||
      cleanFieldValue(user?.email || kp?.email || sc?.email) ||
      'Member';

    document.querySelectorAll('[data-nz-cart-empty]').forEach((box) => {
      const textEl = box.querySelector('[data-cart-empty-text]');
      const guestEl = box.querySelector('[data-cart-empty-guest]');
      const memberEl = box.querySelector('[data-cart-empty-member]');
      const wishlistUrl = box.dataset?.wishlistUrl || '/collections/all?view=wishlist';
      const ordersUrl = box.dataset?.ordersUrl || '/pages/account#orders';
      const loginUrl = box.dataset?.loginUrl || '/pages/account';
      const cartUrl = box.dataset?.cartUrl || '/cart';

      if (signedIn) {
        if (guestEl) guestEl.hidden = true;
        if (textEl) {
          if (wlCount > 0) {
            textEl.textContent = `You have ${wlCount} saved ${wlCount === 1 ? 'saree' : 'sarees'} waiting in your wishlist — add your favourites anytime.`;
          } else if (totalOrdersCount > 0) {
            textEl.textContent = `Your shopping bag is empty${firstName ? `, ${firstName}` : ''}. Explore our latest sarees or reorder from your past orders.`;
          } else {
            textEl.textContent = `Welcome back${firstName ? `, ${firstName}` : ''}! Your shopping bag is empty — explore our latest sarees and find something you love.`;
          }
        }
        if (memberEl) {
          const parts = [`Signed in as <strong>${escapeHtml(identity)}</strong>`];
          parts.push(
            wlCount > 0
              ? `<a href="${escapeHtml(wishlistUrl)}">Saved Wishlist (${wlCount})</a>`
              : `<a href="${escapeHtml(wishlistUrl)}">Saved Wishlist</a>`
          );
          if (totalOrdersCount > 0) {
            parts.push(`<a href="${escapeHtml(ordersUrl)}">My Orders (${totalOrdersCount})</a>`);
          } else if (addrsCount > 0) {
            parts.push(`<a href="${escapeHtml(`${loginUrl}#addresses`)}">Saved Addresses (${addrsCount})</a>`);
          } else {
            parts.push(`<a href="${escapeHtml(loginUrl)}">My Account</a>`);
          }
          memberEl.innerHTML = parts.join(' · ');
          memberEl.hidden = false;
        }
      } else {
        if (memberEl) memberEl.hidden = true;
        if (textEl) {
          textEl.textContent =
            wlCount > 0
              ? `You have ${wlCount} saved ${wlCount === 1 ? 'saree' : 'sarees'} in your wishlist. Sign in anytime to sync them with your account.`
              : 'Looks like you haven’t added anything yet. Explore our latest sarees and find something you love.';
        }
        if (guestEl) {
          guestEl.innerHTML =
            wlCount > 0
              ? `<a href="${escapeHtml(wishlistUrl)}">View Saved Wishlist (${wlCount})</a> · Have an account? <a href="${escapeHtml(loginUrl)}" data-nazar-login-link data-nazar-login-target="${escapeHtml(cartUrl)}">Log in</a>`
              : `Have an account? <a href="${escapeHtml(loginUrl)}" data-nazar-login-link data-nazar-login-target="${escapeHtml(cartUrl)}">Log in</a> to see your saved items.`;
          guestEl.hidden = false;
        }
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
    const includeOrders = Boolean(document.querySelector('[data-nazar-account-page]'));
    NazarStore.syncShopifySession();
    NazarStore.syncUI();
    NazarStore.syncKwikPassBackend({ includeOrders });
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
    const includeOrders = Boolean(document.querySelector('[data-nazar-account-page]'));
    cacheKwikEventDetail(e?.detail);
    NazarStore.syncShopifySession();
    NazarStore.syncUI();
    NazarStore.syncKwikPassBackend({ force: true, includeOrders });
  });
  window.addEventListener('user-loggedin', (e) => {
    const includeOrders = Boolean(document.querySelector('[data-nazar-account-page]'));
    try {
      sessionStorage.removeItem('isLogout');
    } catch { }
    cacheKwikEventDetail(e?.detail);
    NazarStore.syncShopifySession();
    NazarStore.syncUI();
    NazarStore.syncKwikPassBackend({ force: true, includeOrders });
    // KwikPass populates customerId/email/acs_tkn asynchronously after user-loggedin.
    setTimeout(() => {
      NazarStore.syncShopifySession();
      NazarStore.syncUI();
      NazarStore.syncKwikPassBackend({ force: true, includeOrders });
    }, 400);
    setTimeout(() => {
      NazarStore.syncShopifySession();
      NazarStore.syncUI();
      NazarStore.syncKwikPassBackend({ force: true, includeOrders });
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
                            } catch { }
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
        .catch(() => { })
        .finally(() => {
          kpIdbHydrated = true;
          NazarStore.syncUI();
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
            .catch(() => { });
        });
      }
    })
    .catch(() => { });

  window.addEventListener('nazar:user-updated', () => NazarStore.syncUI());
  window.addEventListener('nazar:addresses-updated', () => NazarStore.syncUI());
  window.addEventListener('nazar:wishlist-updated', () => NazarStore.syncUI());
  window.addEventListener('nazar:orders-updated', () => NazarStore.syncUI());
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
