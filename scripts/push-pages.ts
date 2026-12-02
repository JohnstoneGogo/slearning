/**
 * Pushes legal pages to the live site via the admin API.
 * Usage: npx tsx scripts/push-pages.ts
 */

const BASE = process.env.APP_URL?.replace(/\/$/, '') ?? 'http://localhost:3000';
const USERNAME = process.env.ADMIN_USERNAME ?? 'admin';
const PASSWORD = process.env.ADMIN_PASSWORD ?? '';

const pages: { slug: string; title: string; body: string }[] = [
  {
    slug: 'terms',
    title: 'Terms and Conditions',
    body: `# Terms and Conditions

**Last updated: July 2025**

These Terms and Conditions govern your use of S Learning ("we", "us", "our"). By creating an account you agree to these terms. If you do not agree, do not use the platform.

## 1. Eligibility
You must be at least 18 years old and resident in Ghana or Nigeria to register. By registering you confirm this is true.

## 2. Accounts
You are responsible for keeping your login credentials secure. You must not share your account or allow others to use it. We may suspend or terminate accounts that violate these terms.

## 3. Account Activation
Access to course content requires a one-time activation fee. Activation fees are **non-refundable** once payment is verified and your account is activated. See our Refund Policy for full details.

## 4. Rewards and Earnings
Referral and course completion rewards are credited in minor units to your in-platform wallet. Rewards are subject to validation and may be withheld if fraudulent activity is detected. We reserve the right to adjust reward amounts at any time with notice via the platform.

## 5. Withdrawals
Withdrawals are processed to mobile money or bank accounts registered in your name. We are not responsible for delays caused by payment providers. Withdrawals above a review threshold require manual approval.

## 6. Acceptable Use
You must not:
- Use the platform for any unlawful purpose
- Attempt to reverse-engineer, scrape, or copy platform content
- Create multiple accounts to abuse the referral or reward system
- Upload or share content that is harmful, offensive, or infringes third-party rights

## 7. Course Content
All course content is provided for educational purposes only. We do not guarantee any specific outcome, employment, or income as a result of completing courses.

## 8. Intellectual Property
All content on S Learning, including course materials, text, images, and software, is owned by or licensed to S Learning. You may not reproduce or distribute it without written permission.

## 9. Limitation of Liability
To the fullest extent permitted by law, S Learning is not liable for any indirect, incidental, or consequential loss arising from your use of the platform.

## 10. Changes to These Terms
We may update these terms at any time. Continued use of the platform after changes are posted means you accept the updated terms.

## 11. Contact
For questions about these terms, contact us at **support@slearning.com**.`,
  },
  {
    slug: 'privacy',
    title: 'Privacy Policy',
    body: `# Privacy Policy

**Last updated: July 2025**

S Learning ("we", "us", "our") is committed to protecting your personal data. This policy explains what we collect, why, and how we use it.

## 1. Data We Collect
- **Account data**: full name, email address, username, WhatsApp number, country
- **Payment data**: transaction references and amounts (we do not store card numbers)
- **Usage data**: courses enrolled, lessons completed, quiz attempts, login activity
- **Device data**: IP address, browser type, and approximate location

## 2. How We Use Your Data
- To create and manage your account
- To process activation payments and payouts
- To calculate and credit referral and course rewards
- To send transactional emails (verification, password reset, notifications)
- To detect fraud and enforce our Terms and Conditions
- To improve the platform

## 3. Data Sharing
We do not sell your personal data. We share it only with:
- **Paystack** — to process payments (subject to Paystack's privacy policy)
- **Supabase** — for database and file storage
- Law enforcement or regulators where required by law

## 4. Data Retention
We retain your account data for as long as your account is active. If you request deletion, we will remove your personal data within 30 days, except where we are required to retain it for legal or financial compliance.

## 5. Your Rights
You have the right to access, correct, or request deletion of your personal data. Contact us at **privacy@slearning.com** to make a request.

## 6. Cookies
We use essential cookies to keep you logged in. We do not use advertising or tracking cookies.

## 7. Security
We use industry-standard security measures including encrypted connections (HTTPS), hashed passwords, and access controls. No system is completely secure; please keep your password safe.

## 8. Changes to This Policy
We may update this policy from time to time. We will notify you of significant changes via email or a notice on the platform.

## 9. Contact
For privacy questions, contact us at **privacy@slearning.com**.`,
  },
  {
    slug: 'refund',
    title: 'Refund Policy',
    body: `# Refund Policy

**Last updated: July 2025**

## Activation Fee
The one-time account activation fee is **strictly non-refundable** once your payment has been verified and your account has been activated. This applies regardless of whether you have accessed any course content after activation.

## Failed or Duplicate Payments
If your payment was charged but your account was not activated due to a technical error, contact us at **support@slearning.com** within 7 days with your payment reference. We will investigate and either activate your account or issue a refund where the charge is confirmed.

## Chargebacks
Initiating a chargeback for a verified activation payment may result in immediate suspension of your account and forfeiture of any earned rewards.

## Contact
For payment queries, email **support@slearning.com** with your registered email address and payment reference.`,
  },
  {
    slug: 'help',
    title: 'Help Centre',
    body: `# Help Centre

## Getting Started

**How do I create an account?**
Click **Sign up**, fill in your details, and verify your email address. Once verified, pay the one-time activation fee to unlock full access to all courses.

**How do I activate my account?**
Go to **Activate** in your dashboard and follow the payment steps. We accept mobile money (Ghana) and bank transfer (Nigeria) via Paystack.

**I verified my email but my account is still inactive.**
Email verification and account activation are separate steps. You still need to complete the activation payment.

## Payments

**What payment methods are accepted?**
Ghana: MTN Mobile Money, Telecel Cash, AirtelTigo Money, bank transfer.
Nigeria: bank transfer.

**My payment went through but my account is not activated.**
Wait a few minutes for the webhook to process. If it still shows inactive after 10 minutes, contact us at **support@slearning.com** with your payment reference.

**Can I get a refund on my activation fee?**
No. The activation fee is non-refundable once your account is activated. See our Refund Policy for details.

## Courses and Learning

**How do I access courses?**
Once your account is activated, go to **Courses** and enrol in any course. All course content is included in your activation — there are no extra fees per course.

**How do I earn a certificate?**
Complete all lessons in a course. Your certificate is generated automatically and available from your dashboard.

## Earnings and Withdrawals

**How do referral rewards work?**
Share your unique referral link. When someone you referred activates their account, a reward is credited to your wallet (pending validation).

**How do I withdraw my earnings?**
Go to **Earnings > Withdraw**, enter your mobile money or bank details, and submit. Withdrawals are processed within 1–3 business days.

**Why is my withdrawal pending review?**
Withdrawals above a certain amount are reviewed manually before processing. This is a security measure.

## Account

**How do I reset my password?**
Click **Forgot password** on the login page and follow the instructions sent to your email.

**How do I update my profile?**
Go to **Profile** in your dashboard to update your name, phone number, or profile photo.

## Still need help?

Contact us at **support@slearning.com** or use the **Contact** page. We aim to respond within 1 business day.`,
  },
  {
    slug: 'faq',
    title: 'Frequently Asked Questions',
    body: `# Frequently Asked Questions

## About S Learning

**What is S Learning?**
S Learning is an online learning platform for Ghana and Nigeria. You pay a one-time activation fee to access all courses, earn certificates, and qualify for referral and completion rewards.

**Which countries are supported?**
Ghana and Nigeria. Payments are processed in GHS and NGN respectively.

## Accounts

**Is registration free?**
Yes. Creating an account is free. You pay a one-time activation fee to unlock course access and rewards.

**Can I have more than one account?**
No. Each person may only have one account. Multiple accounts are a violation of our Terms and Conditions and may result in suspension.

**What happens if my account is suspended?**
Suspended accounts cannot log in, access courses, or withdraw earnings. Contact **support@slearning.com** if you believe your account was suspended in error.

## Activation

**How much is the activation fee?**
The fee depends on your country. You will see the exact amount on the activation page before you pay.

**Is the activation fee refundable?**
No. The activation fee is non-refundable once your account is activated.

**Do I need to pay again after activating?**
No. Activation is a one-time fee. All current and future courses are included.

## Courses

**How many courses can I access?**
All published courses are available to activated members at no extra cost.

**Do courses expire?**
No. Once you are activated, you can learn at your own pace.

**Are certificates recognised?**
Our certificates confirm course completion on S Learning. Check with specific employers or institutions regarding their recognition policies.

## Rewards

**How do I earn rewards?**
- **Referral reward**: when someone you referred activates their account
- **Course reward**: when you complete an eligible course

**When are rewards paid out?**
Rewards are first credited as pending and validated before becoming available for withdrawal. This usually takes a few days.

**Can rewards be forfeited?**
Yes. Rewards earned through fraudulent activity, fake referrals, or Terms violations may be withheld or reversed.

## Technical

**What devices can I use?**
S Learning works on any modern browser on desktop, tablet, or mobile.

**I found a bug or have a suggestion.**
Contact us at **support@slearning.com** — we appreciate the feedback.`,
  },
];

async function main() {
  // 1. Log in to get a token
  const loginRes = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: USERNAME, password: PASSWORD }),
  });
  if (!loginRes.ok) {
    const err = await loginRes.json().catch(() => ({}));
    throw new Error(`Login failed: ${(err as any).error ?? loginRes.status}`);
  }
  const { token } = await loginRes.json() as { token: string };

  // 2. Push each page
  for (const page of pages) {
    const res = await fetch(`${BASE}/api/v1/admin/pages/${page.slug}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ title: page.title, body: page.body }),
    });
    const result = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error(`✗ ${page.slug}: ${(result as any).error ?? res.status}`);
    } else {
      console.log(`✓ ${page.slug}`);
    }
  }
}

main().catch(e => { console.error(e); process.exit(1); });
