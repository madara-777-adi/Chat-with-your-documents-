import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Chat With Your Documents",
  description: "Ask questions about your own documents.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
