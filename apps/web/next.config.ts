import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@tazko/shared'],
  reactStrictMode: true,
  async headers() {
    const privatePortalHeaders = [
      { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
    ];
    return [
      { source: '/passbook/:path*', headers: privatePortalHeaders },
      { source: '/rider/:path*', headers: privatePortalHeaders },
      { source: '/shop/:path*', headers: privatePortalHeaders },
    ];
  },
};

export default nextConfig;
