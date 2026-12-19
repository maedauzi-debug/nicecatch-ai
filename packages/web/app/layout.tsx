import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "NiceCatch AI",
  description: "Teams上の感謝・貢献シグナルを可視化し、1on1を支援するツール",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ja" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-slate-50 text-slate-900">{children}</body>
    </html>
  );
}
