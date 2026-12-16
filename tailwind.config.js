/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', '"IBM Plex Sans Arabic"', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
        arabic: ['"IBM Plex Sans Arabic"', 'Inter', 'sans-serif'],
        serif: ['Newsreader', '"IBM Plex Sans Arabic"', 'Georgia', 'serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      spacing: {
        '4.5': '1.125rem',
      },
      colors: {
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: 'hsl(var(--primary))',
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        border: 'hsl(var(--border))',
        canvas: {
          base: '#080a0f',
          surface: '#0d1017',
          raised: '#121622',
          border: 'rgba(255, 255, 255, 0.05)',
          borderHover: 'rgba(255, 255, 255, 0.12)',
        },
        deep: {
          950: '#07090E',
          900: '#0B0F17',
          850: '#0F1420',
          800: '#141B2B',
          700: '#1E293B',
          600: '#334155',
        },
        accent: {
          cyan: '#38BDF8',
          emerald: '#10B981',
          indigo: '#6366F1',
          primary: '#60a5fa',
          pearl: '#f1f5f9',
          glow: 'rgba(56, 189, 248, 0.15)',
        }
      },
      boxShadow: {
        'glow-subtle': '0 0 25px -5px rgba(56, 189, 248, 0.12)',
        'inner-soft': 'inset 0 1px 1px 0 rgba(255, 255, 255, 0.05)',
        'modal': '0 20px 45px -10px rgba(0, 0, 0, 0.65)',
      }
    },
  },
  plugins: [require("tailwindcss-animate")],
}
