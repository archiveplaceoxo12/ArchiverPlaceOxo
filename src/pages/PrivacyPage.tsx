export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-2 border-b border-zinc-200 pb-5 dark:border-zinc-800">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 sm:text-3xl dark:text-white">
          Privacy
        </h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          How ArchiverPlaceOxo handles your messages, lookups, speed measurements, and external
          links.
        </p>
      </header>

      <div className="space-y-5 text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
        <section className="space-y-1.5">
          <h2 className="text-base font-semibold text-zinc-950 dark:text-white">
            1. Browser-Local Storage
          </h2>
          <p>
            By default, your AI chat conversations and theme preferences are stored only in your
            browser&apos;s local storage on your device. ArchiverPlaceOxo does not store your chat
            history in an account database and does not log raw prompt text on the server.
          </p>
        </section>

        <section className="space-y-1.5">
          <h2 className="text-base font-semibold text-zinc-950 dark:text-white">
            2. AI Provider (Groq)
          </h2>
          <p>
            When you send a message in AI Chat, your prompt and selected conversation messages are
            sent through our server to Groq to generate replies. Review{' '}
            <a
              href="https://groq.com/privacy-policy/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-600 underline dark:text-blue-400"
            >
              Groq&apos;s Privacy Policy
            </a>{' '}
            and{' '}
            <a
              href="https://groq.com/terms-of-use/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-600 underline dark:text-blue-400"
            >
              Terms of Use
            </a>{' '}
            for details on how Groq processes requests.
          </p>
        </section>

        <section className="space-y-1.5">
          <h2 className="text-base font-semibold text-zinc-950 dark:text-white">
            3. Free Fire Lookup (Games Kinbo)
          </h2>
          <p>
            When you search a Free Fire UID, the numeric UID and selected region are forwarded to
            Games Kinbo to retrieve public profile information. Never submit game passwords, email
            logins, or OTP codes.
          </p>
        </section>

        <section className="space-y-1.5">
          <h2 className="text-base font-semibold text-zinc-950 dark:text-white">
            4. Cloudflare Speed Test
          </h2>
          <p>
            The Speed Test runs in your browser using Cloudflare&apos;s{' '}
            <code className="font-mono text-xs">@cloudflare/speedtest</code> package against
            Cloudflare&apos;s edge network without any Cloudflare account key or login. According to
            Cloudflare&apos;s package documentation, measurement results are collected by Cloudflare
            on completion to compute aggregated Internet connection quality insights. Review{' '}
            <a
              href="https://www.cloudflare.com/privacypolicy/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-600 underline dark:text-blue-400"
            >
              Cloudflare&apos;s Privacy Policy
            </a>{' '}
            for details.
          </p>
        </section>

        <section className="space-y-1.5">
          <h2 className="text-base font-semibold text-zinc-950 dark:text-white">
            5. Store &amp; FFGlory External Link
          </h2>
          <p>
            ArchiverPlaceOxo does not collect payment cards, wallet credentials, or customer billing
            records. Public FFGlory pricing and enabled region lists are fetched server-side from{' '}
            <code className="font-mono text-xs">www.ffglory.pro</code> without exposing private account
            balances or owner keys. A non-sensitive region reference may be stored temporarily in
            your browser session when you open the external FFGlory panel.
          </p>
        </section>

        <section className="space-y-1.5">
          <h2 className="text-base font-semibold text-zinc-950 dark:text-white">
            6. Free Fire Services, Manual Wallet Transfers &amp; Customer ID Tracking
          </h2>
          <p>
            When you create a Free Fire Instant Likes or Guild Glory Bot order and submit manual
            bKash, Nagad, or Upay transfer proof, ArchiverPlaceOxo stores only your order details
            (UID or Guild ID, region, chosen wallet, sender number, Transaction ID, and optional
            note) in PostgreSQL so the owner can verify payment and dispatch your order through{' '}
            <code className="font-mono text-xs">ff-glory.xyz</code>. Private Customer Access Codes
            are stored only as cryptographic salted scrypt hashes. We never ask for Free Fire
            passwords, wallet PINs, OTPs, or NID details.
          </p>
        </section>

        <p className="border-t border-zinc-200 pt-4 text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
          This summary is provided for transparency and does not constitute legal certification.
          Please review the policies of every external provider and seller you choose to use.
        </p>
      </div>
    </div>
  );
}
