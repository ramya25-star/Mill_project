# App Store listing: Mill Mate 1.4 (iPhone)

Copy each box into App Store Connect → Apps → Mill Mate. Sections follow the order of the pages there.
Character limits are Apple's; every text below is already within them.

---

## 1. Distribution tab → iOS App Version (change **1.0** to **1.4**)

Click the version name **1.0** at the top and change it to **1.4**, so it matches the uploaded build.

### Promotional Text (max 170)
```
Raise material requests, approve them, send purchase orders to suppliers and track every order until it is received, from your phone.
```

### Description (max 4000)
```
Mill Mate is a purchase and order-tracking app for mills and factories. Staff raise material requests, managers approve them and turn them into purchase orders, and everyone can see where each order stands until the goods arrive.

REQUEST
• Raise a request in seconds: item, quantity, unit, importance and a photo or document.
• Suggest a supplier, or let the purchase team choose one.

APPROVE AND ORDER
• Managers see all new requests in one place.
• Choose a supplier from a searchable list and generate a purchase order with your company's billing and delivery addresses.
• Share the purchase order as a PDF straight from the app.

TRACK
• Live Orders shows every order by stage: No Response, Acknowledged, Booked, Received and Delayed.
• Record expected dispatch dates, lorry receipts and proof of receipt.
• Every change is kept in the order's history and in the audit trail, so you always know who did what and when.

FOR THE WHOLE TEAM
• Roles for Main Admin, Sub Admin and Employee, so each person sees what they need.
• Departments, a supplier database and user management in Settings.
• The same data on the phone and on the web.

Mill Mate is provided by Apronics to companies for their staff. Your company's administrator creates your account; there is no public sign-up. To use Mill Mate in your company, contact hello@apranex.tech.
```

### Keywords (max 100, commas, no spaces after commas)
```
purchase order,PO,procurement,supplier,mill,factory,paper mill,dispatch,material request,tracking
```

### Support URL
```
https://alagiri-mill.vercel.app/privacy.html
```
(The page ends with the Apronics contact details. Move both URLs to apranex.tech when that website exists.)

### Marketing URL
Leave empty.

### Version: Screenshots → iPhone 6.9" Display
The files are in `C:\Users\sivas\MillMate_store\ios-screenshots-6.3` (1206 × 2622, for "iPhone with Dynamic Island (medium display)"). A 1320 × 2868 set is in `ios-screenshots-6.9` if Apple asks for 6.9". Drag the 6 PNG files in, in this order:
1. `01-home.png`
2. `02-live-orders.png`
3. `03-requested.png`
4. `04-order-details.png`
5. `05-create-request.png`
6. `06-suppliers.png`

Apple scales them for the smaller iPhone sizes. No iPad screenshots are needed (the app is iPhone-only).

### Build
Click **Add Build** (or **+** next to Build) and choose **1.4 (5.x)**, the one Codemagic uploaded.

### App Review Information
- **Sign-in required:** ticked
- **User name:** `appreview`
- **Password:** the DEMO password (from `MillMate_secrets`)
- **Contact:** Ramya's first name, last name, phone (+91…) and email
- **Notes:**
```
Mill Mate is a business app that Apronics provides directly to companies (mills and factories) for their staff (App Store Review Guideline 3.1.3(c)). Accounts are created by each company's administrator; there is no public sign-up and no in-app purchase.

HOW TO SIGN IN
On the login screen enter:
Company code: DEMO
Username: appreview
Password: (above)

The DEMO company contains sample data only. Messages to suppliers are switched off for this company, so nothing is sent to anyone.

WHAT TO TRY
- Home: order counts by stage.
- Requested Orders: open a request, choose a supplier, Generate PO, then share the PO as a PDF.
- Live Orders: open an order, change its status or expected dispatch date.
- Create Request (+): attach a photo with the camera or from the library (permission is asked first).

ACCOUNT DELETION
Settings > Delete My Account (password + typing DELETE). The DEMO company has a second Main Admin, so deleting this account does not lock the company.
```

### Version Release
Choose **Manually release this version**. After approval, you press **Release** once the TestFlight checks have passed.

---

## 2. App Information (left menu, under General)

| Field | Value |
|---|---|
| Name | `Mill Mate` (as created) |
| Subtitle (max 30) | `Purchase orders for mills` |
| Category | Primary **Business**, secondary **Productivity** |
| Content Rights | **No**, it does not contain, show or access third-party content |
| Age Rating | Answer **None / No** to every question → **4+** |

## 3. Pricing and Availability

- **Price:** Free (₹0)
- **Availability:** all countries **except China mainland** (untick it). This removes the China banners about the Security Assessment and AIGC declaration.

## 4. App Privacy

- **Privacy Policy URL:** `https://alagiri-mill.vercel.app/privacy.html`
- Click **Get Started** / **Edit** → "Do you or your third-party partners collect data from this app?" → **Yes**.
- Tick these data types, and for **each** answer: used for **App Functionality** only, **Linked to the user's identity: Yes**, **Used for tracking: No**.

| Category | Data type |
|---|---|
| Contact Info | Name |
| Contact Info | Email Address |
| Contact Info | Phone Number |
| User Content | Photos or Videos |
| User Content | Other User Content (orders, remarks, documents) |
| Identifiers | User ID |

Do **not** tick location, contacts, browsing history, purchases, diagnostics, usage data or advertising data: the app collects none of them.
Then click **Publish** on the App Privacy page.

---

## 5. Submit

1. Back on **Distribution → iOS App Version 1.4**, click **Save**.
2. Click **Add for Review** → **Submit for Review** (answer the export question **No** if asked; the build already declares no special encryption).
3. Status becomes **Waiting for Review**, then **In Review**, then **Pending Developer Release** (approved) or **Rejected** (send me the full message from the Resolution Center).
