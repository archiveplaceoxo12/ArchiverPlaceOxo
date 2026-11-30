import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  CircleUserRound,
  Flame,
  MessageSquare,
  ShoppingBag,
} from 'lucide-react';

const SERVICES = [
  {
    number: '01',
    title: 'Groq AI Chat',
    subtitle: 'Task-aware auto & manual Groq chat',
    description:
      'Connects directly to Groq’s live model catalogue with ArchiverPlaceOxo’s task-aware automatic selector (coding, reasoning, general) and manual model selection, while keeping chat history in your browser storage.',
    to: '/chat',
    actionLabel: 'Open AI Chat',
    icon: MessageSquare,
  },
  {
    number: '02',
    title: 'Internet Speed Test',
    subtitle: 'Browser measurements via Cloudflare',
    description:
      'Uses the official @cloudflare/speedtest library to measure download speed, upload speed, unloaded latency, jitter, and loaded latency against Cloudflare’s edge directly in your browser. No Cloudflare API key is needed.',
    to: '/speed-test',
    actionLabel: 'Launch Speed Test',
    icon: Activity,
  },
  {
    number: '03',
    title: 'Free Fire Player Lookup',
    subtitle: 'Public profile data via Games Kinbo',
    description:
      'Queries Games Kinbo by numeric player UID and region to show public account, profile, guild, and equipped item details. This lookup is informational only — it is not a Guild Glory Bot ordering system or game automation tool.',
    to: '/free-fire',
    actionLabel: 'Open Free Fire Lookup',
    icon: CircleUserRound,
  },
  {
    number: '04',
    title: 'Free Fire Services',
    subtitle: 'Instant Likes & Guild Glory Bot via FF GLORY (ff-glory.xyz)',
    description:
      'Unified FF GLORY reseller integration supporting Free Fire Instant Likes (৳130) and Guild Glory Bot (৳160) with manual bKash/Nagad/Upay transfer submission, private owner verification, and login-free Customer ID order tracking.',
    to: '/free-fire-services',
    actionLabel: 'Open Free Fire Services',
    icon: Flame,
  },
  {
    number: '05',
    title: 'FFGlory — Guild Glory Store',
    subtitle: 'Live provider credit pricing & enabled regions',
    description:
      'Displays live FFGlory reseller credit pricing and currently enabled regions via www.ffglory.pro. Automated customer checkout and fulfilment are paused until FFGlory documents a customer checkout and signed payment callback.',
    to: '/store',
    actionLabel: 'Open Store',
    icon: ShoppingBag,
  },
];

export default function ServicesPage() {
  return (
    <div className="space-y-6">
      <header className="space-y-2 border-b border-zinc-200 pb-5 dark:border-zinc-800">
        <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Service Directory</p>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 sm:text-3xl dark:text-white">
          Our Services
        </h1>
        <p className="max-w-2xl text-sm text-zinc-600 dark:text-zinc-400">
          Every tool on ArchiverPlaceOxo opens on its own page with clear capabilities, privacy
          notes, and transparent provider status.
        </p>
      </header>

      <div className="space-y-4">
        {SERVICES.map((service) => {
          const Icon = service.icon;
          return (
            <article
              key={service.to}
              className="flex flex-col justify-between gap-4 rounded-xl border border-zinc-200 bg-white p-5 sm:flex-row sm:items-center dark:border-zinc-800 dark:bg-zinc-900"
            >
              <div className="flex items-start gap-4">
                <div className="mt-0.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
                  <Icon size={20} aria-hidden="true" />
                </div>
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                    <span className="font-mono tabular-nums">{service.number}</span>
                    <span aria-hidden="true">·</span>
                    <span>{service.subtitle}</span>
                  </div>
                  <h2 className="text-lg font-semibold text-zinc-950 dark:text-white">
                    {service.title}
                  </h2>
                  <p className="max-w-2xl text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                    {service.description}
                  </p>
                </div>
              </div>

              <Link
                to={service.to}
                className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
              >
                <span>{service.actionLabel}</span>
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
            </article>
          );
        })}
      </div>
    </div>
  );
}
