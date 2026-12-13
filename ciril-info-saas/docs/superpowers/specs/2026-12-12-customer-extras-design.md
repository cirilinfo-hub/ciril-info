# Customer extras: design (approved 2026-12-12)

Built in this order, each tested on its own; nothing is deployed without asking.

## 1. Announcements

Service notices from staff to every customer (maintenance, price or policy changes). Not for marketing.

- Staff with `content:write` write a title and plain text (same format as help articles), save it as a draft, and publish.
  `content:read` can look. No new permission: deploys run migrations, not the seed, so a new one would not reach live roles.
- On publishing, staff choose **bell** and/or **email**. The bell notice goes to every active member of every active
  organisation; the email goes to their owners and admins, once per address. Notices are sent once per announcement:
  editing or publishing again never sends again.
- Customers see published, unexpired announcements in the client area (menu item, and the newest few on the overview).
- An optional last day hides it automatically. Archiving hides it at once.
- Every change is audited.

## 2. Customer reports

Spending by month and by service, GST totals by financial year, and CSV download, per organisation, in the client area.
Built from invoices, payments, refunds and credit notes; needs `billing:read`.

## 3. Affiliate / referral

Each organisation has a referral link. A new customer who signs up through it is recorded as referred. 10% of their
first paid invoice (before tax) becomes account credit for the referrer 30 days after payment, if not refunded. Credit
reduces the amount due on the referrer's later invoices like a payment: the invoice and its GST are unchanged (the
accountant to confirm). No self-referral. Staff can see and cancel referrals and credit.

## 4. Guided server move

An admin picks a target server; the app creates the account there; staff copy files, databases and mail; on confirm the
app points at the new account and suspends the old one. It can be cancelled before confirming.

## 5. Gaps that can be tested only against pretend services

Customer DNS editing for Plesk; saved cards and automatic renewals through Stripe, including saving a card without paying.

## Left out

Saving a card without paying through Razorpay and uploading Razorpay chargeback evidence: both depend on how the live
Razorpay service behaves, which has not been confirmed.
