"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import type { Roommate } from "@/lib/types";
import { HouseArt } from "./house-art";
import { MemberMenu } from "./member-menu";
import { SnipeCountBadge, useSnipeCount } from "@/app/snipes/snipe-badge";
import styles from "./house-shell.module.css";

const SECTIONS = {
  home: "the house",
  dishes: "dish duty",
  garbage: "the bins",
  snipes: "the snipes",
  fridge: "the fridge",
} as const;

export type HouseSection = keyof typeof SECTIONS;

const NAV_ITEMS: {
  id: HouseSection;
  href: string;
  label: string;
  shortLabel: string;
  description: string;
  icon: { kind: "art"; name: "house" | "dishes" | "fridge" } | { kind: "emoji"; value: string };
}[] = [
  { id: "home", href: "/", label: "Home", shortLabel: "Home", description: "House overview & alerts", icon: { kind: "art", name: "house" } },
  { id: "dishes", href: "/dishes", label: "Dish duty", shortLabel: "Dishes", description: "Points, rotation & check-in", icon: { kind: "art", name: "dishes" } },
  { id: "garbage", href: "/garbage", label: "Bin runs", shortLabel: "Bins", description: "Garbage & compost tally", icon: { kind: "emoji", value: "🗑️" } },
  { id: "snipes", href: "/snipes", label: "Snipes", shortLabel: "Snipes", description: "Sink snipes & court votes", icon: { kind: "emoji", value: "📸" } },
  { id: "fridge", href: "/fridge", label: "The fridge", shortLabel: "Fridge", description: "Groceries & expiry tracker", icon: { kind: "art", name: "fridge" } },
];

export function HouseNav({ member, section }: { member: Roommate; section: HouseSection }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const snipeCount = useSnipeCount();
  const menuId = useId();
  const navRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenuOpen(false);
        toggleRef.current?.focus();
      }
    }
    function onResize() {
      if (window.matchMedia("(min-width: 761px)").matches) setMenuOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
    };
  }, [menuOpen]);

  return (
    <>
      {menuOpen && (
        <div
          className={styles.menuBackdrop}
          aria-hidden="true"
          onClick={() => setMenuOpen(false)}
        />
      )}
      <nav ref={navRef} className={`${styles.nav} ${menuOpen ? styles.navOpen : ""}`} aria-label="House navigation">
        <div className={styles.navBar}>
          <Link href="/" className={styles.brand} onClick={() => setMenuOpen(false)}>
            <HouseArt name="house" size={38} className={styles.brandArt} />
            <span>albion</span>
            <span className={styles.brandDivider}>/</span>
            <span className={styles.brandSection}>{SECTIONS[section]}</span>
          </Link>

          <div className={styles.navActions}>
            {NAV_ITEMS.filter((item) => item.id !== "home" && item.id !== section).map((item) => (
              <Link
                key={item.id}
                href={item.href}
                className={styles.navLink}
                aria-label={item.id === "snipes" ? "Snipes" : undefined}
              >
                {item.icon.kind === "art" ? (
                  <HouseArt name={item.icon.name} size={25} />
                ) : (
                  <span aria-hidden="true">{item.icon.value}</span>
                )}
                <span>{item.shortLabel}</span>
                {item.id === "snipes" && <SnipeCountBadge count={snipeCount} />}
              </Link>
            ))}
            <MemberMenu member={member} />
          </div>

          <button
            ref={toggleRef}
            type="button"
            className={styles.menuToggle}
            aria-expanded={menuOpen}
            aria-controls={menuId}
            aria-label={menuOpen ? "Close navigation menu" : "Open navigation menu"}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span className={styles.hamburger} aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            {!menuOpen && snipeCount > 0 && (
              <span className={styles.menuToggleBadge} aria-label={`${snipeCount} ${snipeCount === 1 ? "snipe needs" : "snipes need"} you`}>
                {snipeCount}
              </span>
            )}
          </button>
        </div>

        <div id={menuId} className={styles.mobileMenu} hidden={!menuOpen}>
          <div className={styles.mobileLinks}>
            {NAV_ITEMS.map((item) => {
              const active = item.id === section;
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  className={`${styles.mobileLink} ${active ? styles.mobileLinkActive : ""}`}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMenuOpen(false)}
                >
                  <span className={styles.mobileLinkIcon} aria-hidden="true">
                    {item.icon.kind === "art" ? (
                      <HouseArt name={item.icon.name} size={28} />
                    ) : (
                      <span>{item.icon.value}</span>
                    )}
                  </span>
                  <span className={styles.mobileLinkText}>
                    <strong>{item.label}</strong>
                    <small>{item.description}</small>
                  </span>
                  <span className={styles.mobileLinkEnd}>
                    {item.id === "snipes" && <SnipeCountBadge count={snipeCount} className={styles.mobileSnipeBadge} />}
                    {active && <span className={styles.herePill}>Here</span>}
                  </span>
                </Link>
              );
            })}
          </div>
          <div className={styles.mobileMember}>
            <MemberMenu member={member} layout="mobile" />
          </div>
        </div>
      </nav>
    </>
  );
}
