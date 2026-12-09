import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@tazko/shared'],
  reactStrictMode: true,
};

export default nextConfig;
