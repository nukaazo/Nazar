# NAZAR Storefront — Product Upload & Categorization Guide (Shopify Dashboard)

This guide explains how anyone on the team can add new sarees manually in **Shopify Admin (`admin.shopify.com`)** so they appear automatically in the right **Navbar categories**, **Homepage tabs**, **Filter chips**, and **Under ₹2,999 / Offer** sections.

---

## 1. Quick Cheat Sheet: Exact Tags to Add per Category

When creating or editing a saree in Shopify Admin (**Products → Add product** or click an existing product), scroll to **Product organization → Tags** on the right sidebar and add one or more of these **exact lowercase tags**:

| Storefront Section / Navbar Link | Exact Tag to Add | Recommended `Type` Field | Notes |
| --- | --- | --- | --- |
| **All Sarees** | *(automatic)* | `Designer Saree` | Any active product on the Online Store sales channel |
| **Silk & Banarasi** | `banarasi`, `silk` | `Banarasi Silk` | Shows in Navbar *Silk & Banarasi*, Homepage *Silk*, and PLP *Banarasi* / *Silk* |
| **Bridal Edit** | `bridal` | `Bridal Silk` | Shows in Navbar *Bridal Edit*, Homepage *Bridal*, and *Bridal* occasion strips |
| **Organza & Tissue** | `organza` | `Organza & Tissue` | Shows in Navbar *Organza & Tissue*, Homepage *Organza*, and PLP *Organza* |
| **Handloom & Linen** | `handloom`, `daily-wear` | `Handloom Saree` | Shows in Navbar *Handloom & Linen*, Homepage *Daily Wear*, and PLP *Everyday* |
| **Party Wear** | `party-wear`, `georgette` | `Party Wear` | Shows in Homepage *Party Wear*, Occasion *Party Wear*, and PLP *Party Wear* |
| **Ready to Wear** | `ready-to-wear` | `Ready to Wear` | Shows in Homepage *Ready to Wear* tab |
| **Festive** | `festive` | `Festive Saree` | Shows in Collection *Festive* tab & filter |
| **Kanjeevaram Silk** | `kanjeevaram`, `silk` | `Kanjeevaram Silk` | Shows in Homepage *Kanjeevaram Silk* look & Collection *Kanjeevaram* tab |
| **Buy 2 Get 1 Offer** | `buy-2-get-1` | *(any)* | Shows in Navbar *Buy 2 Get 1* and PLP *Buy 2 Get 1* offer tab |
| **Under ₹2,999** | *(automatic by Price)* | *(any)* | Any saree with **Price `<= 2999`** appears here automatically — no tag needed |
| **Trending Now** | *(automatic by Sales)* | *(any)* | Sorted by Shopify *Best selling* |
| **New Arrivals** | *(automatic by Date)* | *(any)* | Newly published products appear first automatically |

> **Tip:** A single saree **can and should have multiple tags** if it fits more than one edit (for example: `silk, banarasi, bridal, festive`).

---

## 2. Step-by-Step: Adding a New Saree Manually in Shopify Dashboard

1. Log in to **Shopify Admin** (`admin.shopify.com`) → go to **Products** → click **Add product**.
2. **Title**: Use descriptive, editorial titles (e.g., `Crimson Banarasi Katan Silk Saree with Zari Border`).
3. **Description**: Add weave, fabric, length (`5.5m`), blouse detail (`0.9m unstitched`), and wash care (`Dry Clean Only`).
4. **Media (Photos)**:
   - Upload **portrait 4:5 photos** (recommended `1200 × 1500 px` or similar ratio).
   - **Image 1** = main front pose on product cards.
   - **Image 2** = alternate angle / close-up zari detail (cards automatically reveal Image 2 on mouse hover!).
   - Upload 3–4 images total so the mobile PDP swipe slider and desktop 2-column gallery feel rich.
5. **Pricing**:
   - **Price**: Selling price in ₹ (e.g. `3400`).
   - **Compare-at price**: Original MRP in ₹ (e.g. `4500`). Setting Compare-at price automatically displays the **`Save ₹X · XX% OFF` badge** on product cards and PDP.
   - Check **Charge tax on this product** if applicable.
6. **Inventory**:
   - Check **Track quantity** and set available stock (e.g. `15`).
7. **Product Organization (Right Sidebar)**:
   - **Vendor**: `NAZAR`
   - **Type**: Pick the weave/style (e.g. `Banarasi Silk`, `Organza & Tissue`, `Party Wear`, `Handloom Saree`).
   - **Tags**: Add the exact tags from Section 1 (`banarasi, silk, festive`, etc.).
8. **Publishing & Status (Top-Right)**:
   - Set **Status** to **Active**.
   - Ensure **Online Store** is checked under **Publishing / Sales channels**.
9. Click **Save**.

---

## 3. One-Time Setup: Create Automated Collections in Shopify Admin

Currently only the default `frontpage` collection exists, so the theme temporarily filters products client-side using our curated category map until Shopify collections are created. Creating these **Automated Collections** once takes ~3 minutes and ensures **100% native Shopify collection URLs, counts, filters, and SEO** work automatically for every future product:

Go to **Products → Collections → Create collection**, set **Collection type: Automated**, and create each collection below with **Exact Handle** (`Edit website SEO → URL handle`):

| Collection Title | URL Handle *(exact)* | Automated Condition (`Products must match: any condition`) |
| --- | --- | --- |
| **Buy 2 Get 1** | `buy-2-get-1` | `Tag` `is equal to` `buy-2-get-1` |
| **Under ₹2,999** | `under-2999` | `Price` `is less than` `3000` |
| **Silk & Banarasi** | `banarasi` | `Tag` `is equal to` `banarasi` OR `Tag` `is equal to` `silk` |
| **Bridal Edit** | `bridal` | `Tag` `is equal to` `bridal` |
| **Organza & Tissue** | `organza` | `Tag` `is equal to` `organza` |
| **Handloom & Linen** | `handloom` | `Tag` `is equal to` `handloom` |
| **Festive** | `festive` | `Tag` `is equal to` `festive` |
| **Party Wear** | `party-wear` | `Tag` `is equal to` `party-wear` |
| **Everyday** | `daily-wear` | `Tag` `is equal to` `daily-wear` |
| **Kanjeevaram** | `kanjeevaram` | `Tag` `is equal to` `kanjeevaram` |
| **Georgette** | `georgette` | `Tag` `is equal to` `georgette` |
| **Silk** | `silk` | `Tag` `is equal to` `silk` |

As soon as any collection above exists and has products, the navbar drawer and collection tabs will automatically point directly to its Shopify collection URL (`/collections/<handle>`).

---

## 4. Fast Bulk Import for the 22 Existing Products

A ready-to-import CSV file has been generated at **`docs/shopify-existing-products-categorized.csv`** with all **22 current store products** cleanly categorized across all navbar pages.

To push these tags & types onto the live Shopify database in one step:
1. Open **Shopify Admin → Products → Import**.
2. Upload `docs/shopify-existing-products-categorized.csv`.
3. Check **"Overwrite products with matching handles"** *(all images, descriptions, and prices are preserved inside the CSV)*.
4. Click **Upload and preview → Import products**.

### Current 22-Product Category Assignment Summary

| Product Handle | Assigned Categories (Tags) |
| --- | --- |
| `mustard-yellow-designer-saree-with-golden-floral-embroidery-scalloped-border` | `silk`, `banarasi`, `bridal`, `festive` |
| `ivory-cream-designer-saree-with-intricate-golden-zari-embroidered-border` | `silk`, `banarasi`, `bridal`, `festive`, `kanjeevaram` |
| `ivory-floral-print-designer-saree-with-intricate-gold-embroidery-matching-blouse` | `organza`, `handloom`, `daily-wear` |
| `wine-art-silk-buti-gold-stonework-saree-with-matching-blouse-piece` | `silk`, `banarasi`, `bridal`, `festive`, `kanjeevaram` |
| `multi-satin-abstract-geometric-sequins-saree-with-matching-blouse-piece` | `party-wear`, `georgette` |
| `dusty-rose-mauve-banarasi-style-saree-with-intricate-gold-floral-weaving` | `silk`, `banarasi`, `handloom`, `kanjeevaram`, `buy-2-get-1` |
| `dusty-lavender-net-saree-with-heavy-golden-floral-embroidery-embellished-border` | `organza`, `festive` |
| `onion-pink-net-saree-with-cording-embroidery-matching-blouse-piece` | `bridal`, `festive`, `kanjeevaram` |
| `champagne-beige-satin-saree-with-intricate-embroidered-border-designer-blouse` | `silk`, `banarasi`, `organza`, `handloom`, `daily-wear`, `buy-2-get-1` |
| `pastel-multicolour-saree-with-golden-embroidered-border-scalloped-detailing` | `organza`, `handloom`, `daily-wear`, `kanjeevaram` |
| `soft-lavender-saree-with-ruffle-border-matching-sleeveless-blouse` | `organza`, `party-wear`, `buy-2-get-1` |
| `deep-red-designer-saree-with-golden-zari-embroidery-traditional-border` | `silk`, `banarasi`, `bridal`, `festive`, `kanjeevaram` |
| `copper-grey-metallic-satin-saree-with-beadwork-matching-blouse-fabric` | `silk`, `party-wear`, `georgette`, `buy-2-get-1` |
| `deep-wine-red-net-saree-with-golden-sequin-embellishment` | `bridal`, `party-wear`, `georgette` |
| `lavender-art-silk-banarasi-saree-with-jaal-weave-mirrorwork` | `silk`, `banarasi`, `handloom`, `kanjeevaram`, `buy-2-get-1` |
| `navy-blue-net-saree-with-intricate-floral-embroidery-beadwork` | `party-wear`, `georgette`, `buy-2-get-1` |
| `taupe-grey-pearl-embellished-designer-saree-for-women` | `handloom`, `daily-wear` |
| `black-georgette-designer-saree-with-sequin-cutdana-work` | `party-wear`, `georgette`, `buy-2-get-1` |
| `blush-rose-pastel-blue-pink-heavy-floral-embroidered-designer-saree` | `bridal`, `organza` |
| `sampada-off-white-georgette-designer-saree-with-sleeveless-readymade-net-blouse` | `handloom`, `daily-wear`, `party-wear`, `georgette` |
| `peach-pink-organza-designer-saree-with-elbow-sleeves-readymade-blouse` | `organza`, `festive` |
| `luxury-party-wear-designer-net-ready-to-wear-saree` | `party-wear`, `georgette`, `buy-2-get-1` |
