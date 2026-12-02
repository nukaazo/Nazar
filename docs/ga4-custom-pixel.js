/**
 * Google Analytics 4 — Shopify Custom Pixel
 *
 * Paste this into: Shopify Admin → Settings → Customer events → Add custom pixel
 * (Customer privacy: "Analytics" permission; Data sale: "Data collected does not qualify as data sale")
 *
 * Replace G-XXXXXXXXXX with your GA4 Measurement ID.
 *
 * Tracks every page visit (storefront + checkout) and the full GA4 ecommerce funnel:
 *   page_view, view_item_list, view_item, search, add_to_cart, remove_from_cart,
 *   view_cart, begin_checkout, add_shipping_info, add_payment_info, purchase
 */

const GA_MEASUREMENT_ID = 'G-XXXXXXXXXX';

// ---- Load gtag.js ---------------------------------------------------------
const gtagScript = document.createElement('script');
gtagScript.async = true;
gtagScript.src = `https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`;
document.head.appendChild(gtagScript);

window.dataLayer = window.dataLayer || [];
function gtag() {
  window.dataLayer.push(arguments);
}
gtag('js', new Date());
// Page views are sent manually below so they carry the real store URL
// (pixels run in a sandboxed iframe, so the automatic page_view would be wrong).
gtag('config', GA_MEASUREMENT_ID, { send_page_view: false });

// ---- Helpers --------------------------------------------------------------
function pageContext(event) {
  const doc = event.context?.document;
  return {
    page_location: doc?.location?.href,
    page_title: doc?.title,
    page_referrer: doc?.referrer,
  };
}

function send(name, event, params = {}) {
  gtag('event', name, { ...pageContext(event), ...params });
}

function variantToItem(variant, quantity = 1, extra = {}) {
  if (!variant) return null;
  const product = variant.product || {};
  return {
    item_id: variant.sku || product.id || variant.id,
    item_name: product.title || variant.title,
    item_variant: variant.title,
    item_brand: product.vendor,
    item_category: product.type,
    price: Number(variant.price?.amount ?? 0),
    quantity,
    ...extra,
  };
}

function cartLinesToItems(lines = []) {
  return lines.map((line) => variantToItem(line.merchandise, line.quantity)).filter(Boolean);
}

function checkoutToItems(checkout) {
  return (checkout?.lineItems || [])
    .map((li) => {
      const discount = (li.discountAllocations || []).reduce(
        (sum, d) => sum + Number(d.amount?.amount ?? 0),
        0
      );
      return variantToItem(li.variant, li.quantity, discount ? { discount } : {});
    })
    .filter(Boolean);
}

function checkoutParams(checkout) {
  const coupon = (checkout?.discountApplications || [])
    .map((d) => d.title)
    .filter(Boolean)
    .join(',');
  return {
    currency: checkout?.currencyCode,
    value: Number(checkout?.totalPrice?.amount ?? 0),
    items: checkoutToItems(checkout),
    ...(coupon ? { coupon } : {}),
  };
}

// ---- Page views (every page, incl. checkout) ------------------------------
analytics.subscribe('page_viewed', (event) => {
  send('page_view', event);
});

// ---- Browsing --------------------------------------------------------------
analytics.subscribe('collection_viewed', (event) => {
  const collection = event.data?.collection;
  send('view_item_list', event, {
    item_list_id: collection?.id,
    item_list_name: collection?.title,
    items: (collection?.productVariants || [])
      .slice(0, 50)
      .map((v, index) => variantToItem(v, 1, { index }))
      .filter(Boolean),
  });
});

analytics.subscribe('product_viewed', (event) => {
  const variant = event.data?.productVariant;
  send('view_item', event, {
    currency: variant?.price?.currencyCode,
    value: Number(variant?.price?.amount ?? 0),
    items: [variantToItem(variant)].filter(Boolean),
  });
});

analytics.subscribe('search_submitted', (event) => {
  send('search', event, { search_term: event.data?.searchResult?.query });
});

// ---- Cart ------------------------------------------------------------------
analytics.subscribe('product_added_to_cart', (event) => {
  const line = event.data?.cartLine;
  send('add_to_cart', event, {
    currency: line?.cost?.totalAmount?.currencyCode,
    value: Number(line?.cost?.totalAmount?.amount ?? 0),
    items: [variantToItem(line?.merchandise, line?.quantity)].filter(Boolean),
  });
});

analytics.subscribe('product_removed_from_cart', (event) => {
  const line = event.data?.cartLine;
  send('remove_from_cart', event, {
    currency: line?.cost?.totalAmount?.currencyCode,
    value: Number(line?.cost?.totalAmount?.amount ?? 0),
    items: [variantToItem(line?.merchandise, line?.quantity)].filter(Boolean),
  });
});

analytics.subscribe('cart_viewed', (event) => {
  const cart = event.data?.cart;
  send('view_cart', event, {
    currency: cart?.cost?.totalAmount?.currencyCode,
    value: Number(cart?.cost?.totalAmount?.amount ?? 0),
    items: cartLinesToItems(cart?.lines),
  });
});

// ---- Checkout funnel ------------------------------------------------------
analytics.subscribe('checkout_started', (event) => {
  send('begin_checkout', event, checkoutParams(event.data?.checkout));
});

analytics.subscribe('checkout_shipping_info_submitted', (event) => {
  const checkout = event.data?.checkout;
  send('add_shipping_info', event, {
    ...checkoutParams(checkout),
    shipping_tier: checkout?.delivery?.selectedDeliveryOptions?.[0]?.title,
  });
});

analytics.subscribe('payment_info_submitted', (event) => {
  send('add_payment_info', event, checkoutParams(event.data?.checkout));
});

analytics.subscribe('checkout_completed', (event) => {
  const checkout = event.data?.checkout;
  send('purchase', event, {
    ...checkoutParams(checkout),
    transaction_id: checkout?.order?.id || checkout?.token,
    tax: Number(checkout?.totalTax?.amount ?? 0),
    shipping: Number(checkout?.shippingLine?.price?.amount ?? 0),
  });
});
