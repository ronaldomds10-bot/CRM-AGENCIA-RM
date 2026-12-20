import * as Sentry from "@sentry/nextjs";
import { SENTRY_DSN, scrubBreadcrumb, scrubEvent } from "@/lib/sentry-scrub";

Sentry.init({
  dsn: SENTRY_DSN,
  environment: "production",
  tracesSampleRate: 0.1,
  dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
  // Sem session replay (replayIntegration não é adicionada).
  beforeSend: scrubEvent,
  beforeBreadcrumb: scrubBreadcrumb,
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
