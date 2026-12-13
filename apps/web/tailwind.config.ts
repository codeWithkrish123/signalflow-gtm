import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './pages/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        background: '#FAFCFF',
        canvas: '#F0F7FF',
        surface: '#FFFFFF',
        surfaceHover: '#F8FAFC',
        surfaceSubtle: '#F0F9FF',
        border: '#E2E8F0',
        borderLight: '#EDF2F7',
        borderSky: '#BAE6FD',
        brand: {
          50: '#F0F9FF',
          100: '#E0F2FE',
          200: '#BAE6FD',
          300: '#7DD3FC',
          400: '#38BDF8',
          500: '#0EA5E9',
          600: '#0284C7',
          700: '#0369A1',
          800: '#075985',
          900: '#0C4A6E',
          primary: '#2563EB',
          primaryHover: '#1D4ED8',
        },
        accent: {
          cyan: '#0284C7',
          emerald: '#10B981',
          amber: '#F59E0B',
          rose: '#F43F5E',
        },
        slateText: {
          primary: '#0F172A',
          secondary: '#334155',
          muted: '#64748B',
          subtle: '#94A3B8',
        },
      },
      boxShadow: {
        'card': '0 2px 12px -2px rgba(15, 23, 42, 0.04), 0 1px 3px 0 rgba(15, 23, 42, 0.02)',
        'card-hover': '0 8px 24px -4px rgba(14, 165, 233, 0.12), 0 2px 8px -2px rgba(15, 23, 42, 0.04)',
        'hero': '0 12px 40px -8px rgba(37, 99, 235, 0.12), 0 4px 16px -2px rgba(15, 23, 42, 0.04)',
        'glow-sky': '0 0 35px -5px rgba(14, 165, 233, 0.25)',
        'glow-primary': '0 0 40px -5px rgba(37, 99, 235, 0.22)',
      },
      backgroundImage: {
        'gradient-radial': 'radial-gradient(var(--tw-gradient-stops))',
      },
    },
  },
  plugins: [],
};

export default config;
