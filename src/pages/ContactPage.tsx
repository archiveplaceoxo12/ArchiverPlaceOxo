import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy, ExternalLink, MessageCircle } from 'lucide-react';
import { FACEBOOK_PAGE_URL } from '../components/AppShell';

export default function ContactPage() {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);

  async function handleCopyLink() {
    setCopyError(false);
    try {
      await navigator.clipboard.writeText(FACEBOOK_PAGE_URL);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopyError(true);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header className="space-y-2 border-b border-zinc-200 pb-5 dark:border-zinc-800">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 sm:text-3xl dark:text-white">
          Contact Us
        </h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">You can message us anytime.</p>
      </header>

      <section
        aria-label="Facebook contact card"
        className="rounded-xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="mb-4 inline-flex h-11 w-11 items-center justify-center rounded-lg bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
          <MessageCircle size={20} aria-hidden="true" />
        </div>

        <h2 className="text-lg font-semibold text-zinc-950 dark:text-white">Facebook</h2>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Send us a message directly through our official Facebook page.
        </p>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <a
            href={FACEBOOK_PAGE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600 whitespace-nowrap"
          >
            <span>Contact us on Facebook</span>
            <ExternalLink size={15} aria-hidden="true" />
          </a>

          <button
            type="button"
            onClick={handleCopyLink}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-zinc-200 bg-white px-4 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-blue-600 whitespace-nowrap dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
            <span>{copied ? 'Link Copied' : 'Copy Link'}</span>
          </button>
        </div>

        <p className="mt-4 break-all font-mono text-xs text-zinc-500 dark:text-zinc-400">
          {FACEBOOK_PAGE_URL}
        </p>

        {copyError && (
          <p role="status" className="mt-2 text-xs text-amber-700 dark:text-amber-400">
            Could not access clipboard automatically. Please select and copy the URL shown above.
          </p>
        )}
      </section>

      <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
        Our contact page is available 24/7. Human response time depends on availability.
      </p>

      <section
        aria-label="Helpful navigation links"
        className="flex flex-wrap items-center gap-3 border-t border-zinc-200 pt-5 text-sm dark:border-zinc-800"
      >
        <span className="text-xs text-zinc-500 dark:text-zinc-400">
          Need help choosing a tool or package?
        </span>
        <Link
          to="/services"
          className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
        >
          View Our Services
        </Link>
        <span aria-hidden="true" className="text-zinc-400">
          ·
        </span>
        <Link
          to="/store"
          className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
        >
          Browse External Store
        </Link>
      </section>
    </div>
  );
}
