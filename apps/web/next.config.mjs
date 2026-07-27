/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,

  // Domain, contracts and db are TypeScript source in the workspace; Next
  // compiles them rather than consuming a build artefact, which keeps the
  // edit-refresh loop fast and avoids a build ordering dependency.
  transpilePackages: ['@diveredu/domain', '@diveredu/contracts', '@diveredu/db'],

  // Workspace packages are authored as ESM TypeScript and import each other with
  // explicit `.js` specifiers, which is what the TypeScript spec requires for
  // ESM output. Webpack resolves those literally and cannot find them, so it
  // needs to be told that a `.js` specifier may resolve to a `.ts` source file.
  webpack: (config) => {
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      '.js': ['.ts', '.tsx', '.js'],
      '.mjs': ['.mts', '.mjs'],
    };
    return config;
  },

  turbopack: {
    resolveAlias: {},
    resolveExtensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.json'],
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
