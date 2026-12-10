import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Chat With Your Documents",
  description: "A private way to find answers in your documents.",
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
