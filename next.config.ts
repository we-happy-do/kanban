import type { NextConfig } from 'next';
import { deriveAllowedDevOrigins } from './src/lib/dev-config';

const allowedDevOrigins =
  process.env.NODE_ENV === 'production'
    ? []
    : deriveAllowedDevOrigins(process.env.APP_BASE_URL, process.env.ALLOWED_DEV_ORIGINS);

const config: NextConfig = {
  output: 'standalone',
  agentRules: false,
  ...(allowedDevOrigins.length > 0 ? { allowedDevOrigins } : {}),
};
export default config;
