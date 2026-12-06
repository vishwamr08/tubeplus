/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        yt: {
          bg: '#ffffff',
          bgDark: '#0f0f0f',
          surface: '#f2f2f2',
          surfaceDark: '#272727',
          hover: '#e5e5e5',
          hoverDark: '#3f3f3f',
          red: '#ff0000',
          redHover: '#cc0000',
          text: '#0f0f0f',
          textDark: '#f1f1f1',
          muted: '#606060',
          mutedDark: '#aaaaaa',
          border: '#e5e5e5',
          borderDark: '#303030',
        },
      },
      fontFamily: {
        sans: ['"Roboto"', '"Inter"', 'system-ui', '-apple-system', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
