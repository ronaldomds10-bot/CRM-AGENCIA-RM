"use client";

import posthog from "posthog-js";

// Chave pública write-only do PostHog (projeto único RM, super property site='crm').
const POSTHOG_TOKEN = "phc_yz6dATR2PhkkRPQ4Paep7P8CUtikgyXDDqVDyLAT2X4a";
const POSTHOG_HOST = "https://us.i.posthog.com";

let initialized = false;

/** Remove query string/hash de qualquer URL (o ?share= nunca sai daqui). */
function stripUrl(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch {
    return value.split(/[?#]/)[0];
  }
}

export function initAnalytics() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  const isPublicQuote = new URLSearchParams(window.location.search).has("share");
  posthog.init(POSTHOG_TOKEN, {
    api_host: POSTHOG_HOST,
    // Pageview manual abaixo, já com as super properties registradas.
    capture_pageview: false,
    autocapture: true,
    // Sem session replay.
    disable_session_recording: true,
    // Autocapture sem texto/atributos dos elementos: nenhum nome, valor ou
    // dado de cliente sai em evento.
    mask_all_text: true,
    mask_all_element_attributes: true,
    person_profiles: "identified_only",
    sanitize_properties: (properties) => {
      const clean = { ...properties };
      for (const key of Object.keys(clean)) {
        if (/url|referrer|href/i.test(key)) clean[key] = stripUrl(clean[key]);
      }
      delete clean.$referrer;
      return clean;
    },
    loaded: (ph) => {
      ph.register({ site: "crm", interno: !isPublicQuote });
      ph.capture("$pageview", {
        $current_url: `${window.location.origin}${window.location.pathname}`,
      });
    },
  });
}

export function captureEvent(event: string, properties?: Record<string, unknown>) {
  if (typeof window === "undefined") return;
  initAnalytics();
  posthog.capture(event, properties);
}
