# FioreMatch · Notes for the Meta reviewer

Paste into the "Notes for reviewer" field. Fill in the bracketed values before submitting. Do not put test account passwords in the repository.

---

FioreMatch is a dating app for adults (18+). The Android app runs as a 2D panel. It checks the Meta entitlement and the Meta account age category. Discovery and purchases stay closed unless the account category is adult. The virtual date spaces (Fiore Café, Sunset Beach) open in Quest Browser using WebXR.

**Test accounts.** Two accounts are needed to test matching and the virtual date. They already like each other, so they are matched.

- Account A: [email] / [password]
- Account B: [email] / [password]

**Steps**

1. Open FioreMatch and sign in with Account A. Allow the Meta account check.
2. Browse Discover. Open Matches, choose Account B and send a message. Translation is shown under the original text.
3. Choose **VR salonunu aç** (Open VR lounge), sign in to the same account in Quest Browser, and choose **VR salonuna gir** (Enter VR lounge). The panel and VR page labels are in Turkish in this build. On a second headset, sign in as Account B and accept the Fiore Café invitation. The microphone starts muted.
4. Subscriptions: Profile → Membership. Products: `fiore_plus_monthly`, `fiore_vip_monthly` (monthly auto-renewing, USD 1.00 base price).
5. Safety: block and report are on every profile and chat. Account deletion: Settings → Delete account.

**Privacy and data:** voice and pose data pass through our server only during a live session and are not recorded. Reports go to our moderation team. Privacy policy: https://fiorematch.com/en/legal/privacy

**Known limits of this build:** if the connection drops, the user rejoins from the invitation. Avatars and scenes are simple, code-generated models.

Contact: support@fiorematch.com
