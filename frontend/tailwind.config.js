/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', '"SF Pro Text"', '"Inter Variable"', 'Inter', '"Segoe UI"', 'system-ui', 'sans-serif'],
        mono: ['ui-monospace', '"SF Mono"', 'Menlo', 'Consolas', 'monospace'],
      },
      colors: {
        canvas: '#f5f5f7',
        ink: '#1d1d1f',
        secondary: '#6e6e73',
        tertiary: '#86868b',
        separator: 'rgba(60, 60, 67, 0.12)',
        fill: 'rgba(118, 118, 128, 0.12)',
        accent: { DEFAULT: '#0071e3', hover: '#0077ed', soft: 'rgba(0, 113, 227, 0.1)' },
      },
      borderRadius: {
        card: '20px',
        control: '10px',
      },
      boxShadow: {
        card: '0 1px 1px rgba(0,0,0,0.02), 0 2px 12px rgba(0,0,0,0.04)',
        float: '0 1px 2px rgba(0,0,0,0.04), 0 12px 40px rgba(0,0,0,0.10)',
        thumb: '0 1px 1px rgba(0,0,0,0.04), 0 2px 6px rgba(0,0,0,0.12)',
      },
      letterSpacing: {
        title: '-0.022em',
      },
      keyframes: {
        rise: { from: { opacity: 0, transform: 'translateY(6px)' }, to: { opacity: 1, transform: 'none' } },
        fade: { from: { opacity: 0 }, to: { opacity: 1 } },
      },
      animation: {
        rise: 'rise 0.45s cubic-bezier(0.2, 0.8, 0.2, 1) both',
        fade: 'fade 0.3s ease both',
      },
    },
  },
  plugins: [],
}
