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
        display: ['"Source Serif 4"', 'Georgia', 'Cambria', 'serif'],
        mono: ['"IBM Plex Mono"', 'Menlo', 'Consolas', 'monospace'],
      },
      colors: {
        paper: '#F7F7F5',
        hairline: '#E2E4E8',
        ink: '#111315',
        gain: '#15653A',
        loss: '#B4232C',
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
          indigo: '#1D4170',
          sky: '#1D4170',
        },
        mlb: {
          blue: '#0C2340',
          red: '#B4232C',
          navy: '#0C2340',
        },
      },
      boxShadow: {
        'glow': 'none',
        'glow-lg': '0 2px 8px rgba(15, 23, 42, 0.06)',
        'inner-glow': 'none',
        'card': 'none',
        'card-hover': 'none',
      },
      backgroundImage: {
        'gradient-brand': 'linear-gradient(135deg, #9E1B24, #85161E)',
        'gradient-navy': 'linear-gradient(135deg, #0C2340, #133056)',
      }
    },
  },
  plugins: [],
}
