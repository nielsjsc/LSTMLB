export type AnalyticsPayload = Record<string, string | number | boolean>;

declare global {
  interface Window {
    umami?: {
      track: (eventName: string, data?: AnalyticsPayload) => void;
    };
  }
}

const isLocalhost = (): boolean => {
  if (typeof window === 'undefined') return true;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
};

/**
 * Safely fire a custom Umami analytics event.
 * No-ops cleanly during local development or if the Umami script has not loaded.
 */
export function trackEvent(name: string, data?: AnalyticsPayload): void {
  if (typeof window === 'undefined' || isLocalhost()) return;
  try {
    if (window.umami && typeof window.umami.track === 'function') {
      if (data && Object.keys(data).length > 0) {
        window.umami.track(name, data);
      } else {
        window.umami.track(name);
      }
    }
  } catch {
    // Analytics must never interrupt user interactions
  }
}
