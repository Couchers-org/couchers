declare namespace NodeJS {
  interface ProcessEnv {
    NODE_ENV: "development" | "production" | "test";
    NEXT_PUBLIC_COUCHERS_ENV: "prod" | "preview" | "dev";
    NEXT_PUBLIC_BASE_URL: string;
    NEXT_PUBLIC_API_BASE_URL: string;
    NEXT_PUBLIC_MEDIA_BASE_URL: string;
    NEXT_PUBLIC_CONSOLE_BASE_URL: string;
    // Our proxy for Geocode.earth, and for Nominatim when the nominatim_proxy_enabled flag is on.
    NEXT_PUBLIC_GEOCODE_PROXY_URL?: string;
    // Fallback provider, used when Geocode.earth is unavailable or our plan's
    // limits are reached too quickly.
    NEXT_PUBLIC_NOMINATIM_URL?: string;
    NEXT_PUBLIC_GEOCODE_DEFAULT_PROVIDER?: "auto" | "pelias" | "nominatim";
    NEXT_PUBLIC_IS_POST_BETA_ENABLED?: "true";
    NEXT_PUBLIC_VERSION: string;
    NEXT_PUBLIC_DISPLAY_VERSION?: string;
    NEXT_PUBLIC_COMMIT_SHA?: string;
    NEXT_PUBLIC_COMMIT_TIMESTAMP?: string;
    NEXT_PUBLIC_IS_VERIFICATION_ENABLED?: "true";
    NEXT_PUBLIC_IS_COMMUNITIES_PART2_ENABLED?: "true";
    NEXT_PUBLIC_STRIPE_KEY: string;
    // set by app/mobile/scripts/store-screenshots to hide dev-only UI and the report button
    NEXT_PUBLIC_STORE_SCREENSHOTS?: "1";
    // JSON object of feature flag values to force in store screenshots
    NEXT_PUBLIC_STORE_SCREENSHOTS_FORCED_FLAGS?: string;
    SENTRY_RELEASE: string;
  }
}
