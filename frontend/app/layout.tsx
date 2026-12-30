import type { ReactNode } from 'react';
import { AppShell } from '../components/app-shell';
import { FeedbackProvider } from '../components/feedback';
import './globals.css';

export const metadata = {
  title: 'Amazon Intelligence & Listing Optimization',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="flex bg-neutral-50 text-neutral-900">
        <FeedbackProvider>
          <AppShell>{children}</AppShell>
        </FeedbackProvider>
      </body>
    </html>
  );
}