import type { Breadcrumb, ErrorEvent } from "@sentry/nextjs";

// DSN público do projeto Sentry crm-agencia-rm.
export const SENTRY_DSN =
  "https://b9db75f324897dd1b694d2e02c203805@o4512636189081600.ingest.us.sentry.io/4512636311437312";

/** Remove query string/hash (o ?share= e qualquer dado de cliente nunca sai). */
function stripUrl(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch {
    return value.split(/[?#]/)[0];
  }
}

export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  if (breadcrumb.data) {
    const data = { ...breadcrumb.data };
    for (const key of Object.keys(data)) {
      if (/url|href|to|from/i.test(key)) data[key] = stripUrl(data[key]);
    }
    breadcrumb = { ...breadcrumb, data };
  }
  return breadcrumb;
}

export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    event.request = {
      ...event.request,
      url: stripUrl(event.request.url) as string | undefined,
      query_string: undefined,
      data: undefined,
      cookies: undefined,
      headers: undefined,
    };
  }
  if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb);
  delete event.user;
  return event;
}
