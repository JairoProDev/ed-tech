import type { Config } from 'tailwindcss';

export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Deliberately restrained. This product shows learners numbers that
        // affect real decisions; a palette that shouts undermines the claim
        // that the numbers are careful.
        ink: {
          DEFAULT: '#0b1220',
          muted: '#4a5568',
          faint: '#8a94a6',
        },
        paper: {
          DEFAULT: '#ffffff',
          raised: '#f7f8fa',
          sunken: '#eef1f5',
        },
        signal: {
          // Used only for measured quantities, never decoration.
          strong: '#0f766e',
          medium: '#b45309',
          weak: '#b91c1c',
          info: '#1d4ed8',
        },
      },
      fontFamily: {
        sans: ['ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      fontSize: {
        // A dedicated scale for the numbers that matter most.
        figure: ['3.5rem', { lineHeight: '1', letterSpacing: '-0.03em', fontWeight: '700' }],
        'figure-sm': ['2rem', { lineHeight: '1.1', letterSpacing: '-0.02em', fontWeight: '650' }],
      },
    },
  },
  plugins: [],
} satisfies Config;
