import type { Metadata } from "next";
import { Suspense } from "react";
import { Inter, JetBrains_Mono } from "next/font/google";
import { Navbar } from "@/components/Navbar";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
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
      className={`${inter.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-[#FAF5EC] font-sans text-[#231F1C]">
        <Suspense fallback={<div className="h-[60px] border-b border-[#E8DEC9] bg-[#FAF5EC]" />}>
          <Navbar />
        </Suspense>
        <div className="flex-1">{children}</div>
      </body>
    </html>
  );
}
