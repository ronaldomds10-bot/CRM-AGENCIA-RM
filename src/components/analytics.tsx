"use client";

import { useEffect } from "react";
import * as Sentry from "@sentry/nextjs";
import { captureEvent, initAnalytics } from "@/lib/analytics";

export function Analytics() {
  useEffect(() => {
    initAnalytics();
    // Erro/evento de teste da instrumentação: /?teste-instrumentacao=1
    if (new URLSearchParams(window.location.search).has("teste-instrumentacao")) {
      captureEvent("teste_instrumentacao", { site: "crm" });
      Sentry.captureException(new Error("teste-instrumentacao"));
    }
  }, []);
  return null;
}
