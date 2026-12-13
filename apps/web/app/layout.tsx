import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'SignalFlow GTM — Intelligent Lead Discovery & Intent Scoring',
  description: 'AI-Native GTM Search & Lead Enrichment Engine with zero-cost technographics, live signals, and explainable buying intent.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="bg-[#FAFCFF] text-slate-900 antialiased selection:bg-sky-500/15 selection:text-sky-700 min-h-screen">
        {children}
      </body>
    </html>
  );
}
