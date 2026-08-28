import type { Config } from 'tailwindcss';
import typography from '@tailwindcss/typography';

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        mongodb: {
          green: '#00ED64',
          forest: '#00684A',
          evergreen: '#001E2B',
          mint: '#E3FCF7',
          mist: '#F9FBFA',
          slate: '#889397',
        },
      },
    },
  },
  plugins: [typography],
};

export default config;
