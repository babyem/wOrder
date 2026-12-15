import type { Config } from 'tailwindcss'

export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', 'Inter', 'Segoe UI', 'sans-serif'],
      },
      // Samma kurva som SMOOTH i src/lib/motion.ts
      transitionTimingFunction: { smooth: 'cubic-bezier(0.3, 0.4, 0.2, 1)' },
      keyframes: {
        'fade-in': { from: { opacity: '0' } },
        'pop-in': { from: { opacity: '0', transform: 'translateY(-4px) scale(0.97)' } },
      },
      animation: {
        'fade-in': 'fade-in 0.3s cubic-bezier(0.3, 0.4, 0.2, 1)',
        'pop-in': 'pop-in 0.22s cubic-bezier(0.3, 0.4, 0.2, 1)',
      },
    },
  },
  plugins: [],
} satisfies Config
