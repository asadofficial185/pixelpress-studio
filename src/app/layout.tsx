import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PixelPress Studio — Precision Image Compressor & Resizer",
  description:
    "Professional client-side image compression and resizing with custom quality, exact dimensions, and target KB/MB optimization.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-theme="dark">
      <body>{children}</body>
    </html>
  );
}
