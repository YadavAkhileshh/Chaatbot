"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ShieldCheck, Users, MessageCircle, User, LogIn, LogOut, Activity } from "lucide-react";
import { clearToken, getToken, isDemoSession } from "@/lib/api";

const NAV_ITEMS = [
  { href: "/", label: "Chaatbot", icon: MessageCircle },
  { href: "/attacks", label: "Try to break me", icon: ShieldCheck },
  { href: "/group", label: "Group Table", icon: Users },
  { href: "/metrics", label: "Metrics", icon: Activity },
  { href: "/profile", label: "Profile", icon: User },
];

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const [signedIn, setSignedIn] = useState(false);
  const [demo, setDemo] = useState(false);

  useEffect(() => {
    const sync = () => {
      setSignedIn(Boolean(getToken()));
      setDemo(isDemoSession());
    };
    sync();
    window.addEventListener("storage", sync);
    window.addEventListener("twiggy-auth", sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("twiggy-auth", sync);
    };
  }, [pathname]);

  function handleLogout() {
    clearToken();
    window.dispatchEvent(new Event("twiggy-auth"));
    setSignedIn(false);
    router.push("/login");
  }

  return (
    <header className="sticky top-0 z-30 border-b border-[#E8DEC9] bg-[#FAF5EC]/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 md:px-6">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#C43E22] font-heading text-lg font-bold text-[#FFFCF7] shadow-xs">
            C
          </span>
          <div className="leading-tight">
            <span className="block font-heading text-lg font-bold tracking-tight text-[#231F1C]">
              Chaatbot
            </span>
            <span className="hidden text-[10px] font-semibold uppercase tracking-[0.12em] text-[#216142] sm:block">
              Safe ordering over MCP
            </span>
          </div>
        </Link>

        <nav className="flex items-center gap-1 overflow-x-auto">
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active =
              href === "/" ? pathname === "/" : pathname?.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                className={`flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
                  active
                    ? "bg-[#231F1C] text-[#FFFCF7] shadow-xs"
                    : "text-[#231F1C]/75 hover:bg-[#EFE6D6]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="hidden md:inline">{label}</span>
              </Link>
            );
          })}

          {signedIn && !demo ? (
            <button
              onClick={handleLogout}
              className="ml-1 flex items-center gap-1.5 whitespace-nowrap rounded-full border border-[#E8DEC9] bg-[#FFFCF7] px-3 py-1.5 text-xs font-semibold text-[#231F1C] hover:bg-[#FCECE7] hover:text-[#C43E22] sm:text-sm"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          ) : (
            <Link
              href="/login"
              className="ml-1 flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[#C43E22] px-3.5 py-1.5 text-xs font-semibold text-[#FFFCF7] shadow-xs hover:bg-[#A63219] sm:text-sm"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{demo ? "Sign up" : "Log in"}</span>
            </Link>
          )}
        </nav>
      </div>
    </header>
  );
}
