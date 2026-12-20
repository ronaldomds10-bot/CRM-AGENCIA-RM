import * as Sentry from "@sentry/nextjs";
import { SENTRY_DSN, scrubBreadcrumb, scrubEvent } from "./src/lib/sentry-scrub";

Sentry.init({
  dsn: SENTRY_DSN,
  environment: "production",
  tracesSampleRate: 0.1,
  dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
  beforeSend: scrubEvent,
  beforeBreadcrumb: scrubBreadcrumb,
});
