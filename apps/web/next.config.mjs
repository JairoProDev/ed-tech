/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,

  // Domain, contracts and db are TypeScript source in the workspace; Next
  // compiles them rather than consuming a build artefact, which keeps the
  // edit-refresh loop fast and avoids a build ordering dependency.
  transpilePackages: ['@diveredu/domain', '@diveredu/contracts', '@diveredu/db'],

  experimental: {
    typedRoutes: true,
  },

  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(self), microphone=(self), geolocation=()',
          },
        ],
      },
      {
        // Public credential verification must be embeddable and cacheable:
        // an employer checking a credential should not be rate-limited by us,
        // and the page is deliberately public with no auth.
        source: '/c/:slug',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Cache-Control', value: 'public, max-age=60, stale-while-revalidate=300' },
        ],
      },
    ];
  },
};

export default nextConfig;
