import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  CircleUserRound,
  Flame,
  MessageCircle,
  MessageSquare,
  ShoppingBag,
} from 'lucide-react';
import { fetchHealth, type HealthStatus } from '../lib/api';

type ReadinessLabel = 'Checking' | 'Configured' | 'Not configured' | 'Unavailable';

export default function HomePage() {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthFailed, setHealthFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchHealth(controller.signal)
      .then((data) => {
        setHealth(data);
        setHealthFailed(false);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setHealthFailed(true);
      });
    return () => controller.abort();
  }, []);

  function getStatusLabel(flag: boolean | undefined, alwaysAvailable = false): ReadinessLabel {
    if (alwaysAvailable) return 'Configured';
    if (healthFailed) return 'Unavailable';
    if (!health) return 'Checking';
    return flag ? 'Configured' : 'Not configured';
  }

  const cards = [
    {
      title: 'AI Chat',
      category: 'Groq · Task-Aware Auto & Manual',
      description:
        'Chat with Groq live models using task-aware automatic selection or manual model picking.',
      to: '/chat',
      cta: 'Open AI Chat',
      icon: MessageSquare,
      readiness: getStatusLabel(health?.groqConfigured),
    },
    {
      title: 'Speed Test',
      category: 'Cloudflare Edge · Browser Engine',
      description:
        'Measure real download bandwidth, upload bandwidth, latency, and jitter directly from your browser.',
      to: '/speed-test',
      cta: 'Run Speed Test',
      icon: Activity,
      readiness: 'No API key required' as const,
    },
    {
      title: 'Free Fire Lookup',
      category: 'Games Kinbo · Public Profile Info',
      description:
        'Look up public Free Fire player profile, rank, guild, and equipped item data by numeric UID and region.',
      to: '/free-fire',
      cta: 'Open Lookup',
      icon: CircleUserRound,
      readiness: getStatusLabel(health?.gamesKinboConfigured),
    },
    {
      title: 'Free Fire Services',
      category: 'FF GLORY · Instant Likes & Guild Glory',
      description:
        'Validate Free Fire Instant Likes (UID) and Guild Glory Bot (Guild ID) packages via ff-glory.xyz.',
      to: '/free-fire-services',
      cta: 'Open Services',
      icon: Flame,
      readiness: getStatusLabel(health?.ffGloryV1Configured),
    },
    {
      title: 'Store',
      category: 'FFGlory · Live Pricing & Enabled Regions',
      description:
        'View live FFGlory Guild Glory provider credit prices, enabled Free Fire regions, and external panel status.',
      to: '/store',
      cta: 'Open Store',
      icon: ShoppingBag,
      readiness: getStatusLabel(health?.ffgloryConfigured),
    },
  ];

  return (
    <div className="space-y-8">
      <header className="space-y-2 border-b border-zinc-200 pb-6 dark:border-zinc-800">
        <h1 className="text-3xl font-semibold tracking-tight text-zinc-950 sm:text-4xl dark:text-white">
          ArchiverPlaceOxo
        </h1>
        <p className="max-w-2xl text-base text-zinc-600 dark:text-zinc-400">
          Access AI assistants, browser speed diagnostics, Free Fire player lookups, and external
          service packages from one clean workspace.
        </p>
      </header>

      <section aria-label="Available services" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <Link
              key={card.to}
              to={card.to}
              className="group flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-5 transition-colors hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-700"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
                    <Icon size={20} aria-hidden="true" />
                  </div>
                  <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                    {card.readiness}
                  </span>
                </div>

                <div className="space-y-1">
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">{card.category}</p>
                  <h2 className="text-lg font-semibold text-zinc-950 dark:text-white">
                    {card.title}
                  </h2>
                  <p className="text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                    {card.description}
                  </p>
                </div>
              </div>

              <div className="mt-5 flex items-center gap-1.5 text-sm font-medium text-blue-600 group-hover:underline dark:text-blue-400">
                <span>{card.cta}</span>
                <ArrowRight size={15} aria-hidden="true" />
              </div>
            </Link>
          );
        })}
      </section>

      <section
        aria-label="Help and readiness notes"
        className="flex flex-col gap-4 rounded-xl border border-zinc-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Need help or looking to configure secrets?
          </h2>
          <p className="text-xs text-zinc-600 dark:text-zinc-400">
            Readiness labels reflect server secret presence only and do not spend API credits on load.
            Visit Settings to verify configuration or Contact Us to reach our Facebook page.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <Link
            to="/settings"
            className="inline-flex h-9 items-center rounded-lg border border-zinc-200 px-3.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 whitespace-nowrap dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            Settings
          </Link>
          <Link
            to="/contact"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-sm font-medium text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <MessageCircle size={15} aria-hidden="true" />
            <span>Need help?</span>
          </Link>
        </div>
      </section>
    </div>
  );
}
