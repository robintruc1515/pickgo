import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'TournamentOS – Quản lý Giải Pickleball',
  description: 'Nền tảng PWA chuyên biệt tổ chức và điều hành giải đấu Pickleball trực tiếp tại sân.',
  manifest: '/manifest.json',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  themeColor: '#16a34a',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="vi">
      <body className="min-h-screen bg-background antialiased">
        {children}
      </body>
    </html>
  );
}
