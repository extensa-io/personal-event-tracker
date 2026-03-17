import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['react-markdown', 'remark-gfm', 'unified'],
};

export default nextConfig;
