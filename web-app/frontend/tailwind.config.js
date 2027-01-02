/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"IBM Plex Sans"', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
        display: ['"Newsreader"', 'Georgia', 'Cambria', 'serif'],
        // Map legacy font-mono stat classes to IBM Plex Sans (with tabular-nums in index.css) so stats never look like a terminal.
        mono: ['"IBM Plex Sans"', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
      },
      colors: {
        paper: '#F8FAFC',
        hairline: '#E2E8F0',
        ink: '#0F172A',
        gain: '#047857',
        loss: '#DC2626',
        brand: {
          50: '#fef2f3',
          100: '#fde6e8',
          200: '#f9c0c6',
          300: '#f28b97',
          400: '#B4232C',
          500: '#9E1B24',
          600: '#85161E',
          700: '#6E1218',
          800: '#580E13',
          900: '#3B0D12',
        },
        navy: {
          50: '#EDF1F6',
          100: '#D2DCE8',
          200: '#9FB3CC',
          300: '#6C8AB0',
          400: '#3A6194',
          500: '#1D4170',
          600: '#133056',
          700: '#0C2340',
          800: '#091B30',
          900: '#060F1C',
        },
        accent: {
          blue: '#0C2340',
        },
      },
      boxShadow: {
        'card': 'none',
      },
    },
  },
  plugins: [],
}
