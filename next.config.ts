import type { NextConfig } from "next";

// 'unsafe-inline' is required: Next.js emits inline bootstrap scripts and
// Anime.js animates via inline style attributes.
const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'"
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" }
];

// The keychain page previews photos and videos straight from the phone, which
// needs blob: URLs, and scans a code with the camera. Only that page gets them.
const keychainSecurityPolicy = contentSecurityPolicy
  .replace("img-src 'self' data:", "img-src 'self' data: blob:")
  .concat("; media-src 'self' blob:");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async rewrites() {
    return [{ source: "/esp32", destination: "/esp32/index.html" }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders
      },
      {
        source: "/esp32/:path*",
        headers: [
          { key: "Content-Security-Policy", value: keychainSecurityPolicy },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" }
        ]
      }
    ];
  }
};

export default nextConfig;
