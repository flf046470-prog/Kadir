"use client";
import { useEffect } from "react";

// Also runs for Next.js client-side navigation to the pricing page.
export function QuestPricingEntry() {
  useEffect(() => {
    if (navigator.userAgent.includes("FioreMatchQuest/")) {
      window.location.assign("fiorematch-quest://memberships");
    }
  }, []);
  return null;
}
