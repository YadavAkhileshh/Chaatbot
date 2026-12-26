import type { Metadata } from "next";
import { Suspense } from "react";
import { Bricolage_Grotesque, Geist_Mono } from "next/font/google";
import { Navbar } from "@/components/Navbar";
import "./globals.css";

const bricolage = Bricolage_Grotesque({
  variable: "--font-bricolage",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Chaatbot — Safe AI Food Ordering over MCP",
  description:
    "Order food from any AI assistant over MCP with code-enforced allergy, diet, budget, and confirmation guardrails.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${bricolage.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-[#F3F7F2] font-sans text-[#1F2A24]">
        <Suspense fallback={<div className="h-[57px] border-b border-[#DCE5DC] bg-[#F3F7F2]" />}>
          <Navbar />
        </Suspense>
        <div className="flex-1">{children}</div>
      </body>
    </html>
  );
}
