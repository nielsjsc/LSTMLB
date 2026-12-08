/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
        display: ['Barlow', 'Inter', 'sans-serif'],
        mono: ['JetBrains Mono', 'Consolas', 'Menlo', 'monospace'],
      },
      colors: {
        navy: {
          700: '#0C2340',
          800: '#091B30',
          900: '#060F1C',
          950: '#040A14',
        },
        crimson: {
          500: '#C41E3A',
          600: '#A3162E',
        },
      },
    },
  },
  plugins: [],
};
