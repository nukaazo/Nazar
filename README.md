# NAZAR — Shopify Storefront Theme

Editorial Shopify Online Store 2.0 theme customized for **NAZAR** (`85twy0-mk.myshopify.com`), featuring a three-bar drawer navbar with a centered brand mark, an editorial saree catalogue, dedicated product detail pages, wishlist, bag, and express checkout.

---

## Prerequisites

- **Node.js** (v18 or later recommended)
- **Shopify CLI** (`@shopify/cli`) installed globally:
  ```bash
  npm install -g @shopify/cli @shopify/theme
  ```
- Staff/collaborator access to the Shopify store: `85twy0-mk.myshopify.com`

Verify your CLI installation:

```bash
shopify version
```

---

## Start the Local Development Server

Run this command from the project root (`/path/to/mehr`):

```bash
shopify theme dev --store=85twy0-mk.myshopify.com
```

The first time you run the command, Shopify CLI will prompt you to log in via your browser.

Once started, open the local preview server:

- **Storefront Preview:** http://127.0.0.1:9292
- **Catalogue (The Saree Edit):** http://127.0.0.1:9292/collections/all
- **Dedicated Saree Detail (Preview Mode):** http://127.0.0.1:9292/collections/all?view=saree-detail&saree=crimson-zari-banarasi-silk-saree
- **Saved Wishlist:** http://127.0.0.1:9292/collections/all?view=wishlist
- **Shopping Bag:** http://127.0.0.1:9292/cart
- **Express Checkout:** http://127.0.0.1:9292/cart?view=checkout

> **Tip:** Press `Ctrl + C` in the terminal to stop the local dev server cleanly.

---

## Deploy to the Main Shopify Website

Follow these steps to deploy theme changes safely to `85twy0-mk.myshopify.com`.

### 1. Pull latest live config & templates (recommended first)
If content or settings were edited in the Shopify Admin Theme Editor, pull them first so they are not overwritten:

```bash
shopify theme pull --store=85twy0-mk.myshopify.com
```

### 2. Run Shopify Theme Check
Validate Liquid, JSON templates, and section schemas before uploading:

```bash
shopify theme check
```

### 3. Test as an unpublished staging theme (safe preview)
Upload to an unpublished theme slot and verify in Shopify Admin → **Online Store → Themes**:

```bash
shopify theme push --store=85twy0-mk.myshopify.com --unpublished
```

### 4. Deploy to the main (live) theme
Once verified on staging, push directly to the live theme (or publish the staging theme):

```bash
shopify theme push --store=85twy0-mk.myshopify.com --live
```

Alternatively, publish an uploaded theme interactively:

```bash
shopify theme publish --store=85twy0-mk.myshopify.com
```

---

## Key Customizations Included

- **Navbar & Drawer (`sections/header-group.json`, `assets/icon-menu.svg`, `snippets/header-drawer.liquid`, `snippets/header-actions.liquid`):** Three-bar drawer trigger on the left, centered **NAZAR** wordmark, Search / Account / Wishlist / Bag actions on the right, and quick saree category links inside the slide-out drawer.
- **Phone Number Login (`snippets/nazar-account-modal.liquid`, `assets/nazar-store.js`):** Mobile-number login modal from the navbar Account button with COD order history and checkout auto-fill.
- **Editorial Catalogue (`sections/collection-editorial-header.liquid`, `sections/main-collection.liquid`, `snippets/saree-preview-cards.liquid`, `templates/collection.json`):** Portrait `4:5` cards, inset swatch rings, category filter pills, 1-click wishlist & quick-bag actions, and preview saree cards.
- **Product & Saree Detail Pages (`sections/saree-detail-page.liquid`, `templates/collection.saree-detail.json`, `sections/product-information.liquid`, `templates/product.json`):** Breadcrumbs, savings pills, variant swatches with size guide modal, 6-digit Indian pincode delivery checker, trust strip, fabric specifications, and mobile sticky Add to Bag bar.
- **Wishlist, Cart & COD Checkout (`assets/nazar-store.js`, `sections/wishlist-page.liquid`, `templates/collection.wishlist.json`, `sections/main-cart.liquid`, `snippets/preview-cart-bag.liquid`, `templates/cart.json`, `sections/express-checkout-page.liquid`, `templates/cart.checkout.json`):** Client-side wishlist & preview bag synced with Shopify Cart and a single-screen Cash on Delivery checkout flow.

---

## Customer Login & Phone Number OTP Setup

1. **Enable Shopify Native Accounts:** In Shopify Admin go to **Settings → Customer accounts** and toggle **Show login links** ON (`shop.customer_accounts_enabled` becomes `true`). Native Shopify customer login redirects through Shopify's hosted account URL (which uses **email 6-digit codes** or **email + password**).
2. **Phone Number Login (Built-in + Production SMS OTP):** Shopify does not support standalone SMS phone-number OTP natively without an app or backend. This theme includes a **Storefront Phone Login Modal** (`snippets/nazar-account-modal.liquid`, preview OTP `1234`) that persists the shopper's `+91` phone number, auto-fills Express COD Checkout, and tracks browser COD orders. To verify real SMS OTPs on live Shopify (`85twy0-mk.myshopify.com`), install a Shopify OTP login app (e.g., *Simply OTP*, *KwikPass / GoKwik*, or *SMS Alert*) or connect a custom App Proxy with an SMS provider (MSG91 / Twilio).

